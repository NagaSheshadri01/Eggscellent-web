import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPgPool, withServiceRoleCommit } from "./helpers";

const POOL_SIZE = 20;
const PARENT_PRODUCT_ID = "30000000-0000-4000-8000-000000000001";
const PARENT_PRODUCT_ID_B = "30000000-0000-4000-8000-000000000002";
const ONE_TIME_SLOT_ID = "10000000-0000-4000-8000-000000000002";

// Test user ids sort above any gen_random_uuid() row, so passing CURSOR to the
// global morning cutoff batch keeps it away from non-test customers.
const ID_PREFIX = "ffffffff-ffff-4fff-bfff-";
const CURSOR = `${ID_PREFIX}000000000000`;

const userIds: string[] = [];
const variantIds: string[] = [];
let pool: Pool;

interface RpcJson {
  ok: boolean;
  action?: string;
  error_code?: string;
  order_id?: string;
  orders_created?: number;
  attempts_used?: number;
  pin_encrypted?: string;
  locked_until?: string | null;
  idempotent_replay?: boolean;
  invoice_number?: string;
}

type Settled = { ok: true; data: RpcJson } | { ok: false; error: string };

async function rows<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(sql, params)).rows;
}

async function one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await rows<T>(sql, params);
  expect(result).toHaveLength(1);
  return result[0] as T;
}

/** Runs one RPC in its own committed service_role transaction. */
async function rpc(expression: string, params: unknown[]): Promise<RpcJson> {
  return withServiceRoleCommit(pool, async (client: PoolClient) => {
    const res = await client.query<{ r: RpcJson }>(`SELECT ${expression} AS r`, params);
    return (res.rows[0] as { r: RpcJson }).r;
  });
}

async function settle(call: Promise<RpcJson>): Promise<Settled> {
  try {
    return { ok: true, data: await call };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function istDate(offsetDays: number): Promise<string> {
  const row = await one<{ d: string }>(
    "SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS d",
    [offsetDays],
  );
  return row.d;
}

async function createUser(role: "CUSTOMER" | "DELIVERY_PARTNER" | "SUPER_ADMIN"): Promise<string> {
  const id = `${ID_PREFIX}${randomBytes(6).toString("hex")}`;
  const phone = `+916${randomInt(0, 1_000_000_000).toString().padStart(9, "0")}`;
  await pool.query(
    `INSERT INTO public.users (id, phone, full_name, role, pin_encrypted)
     VALUES ($1, $2, 'Suite2 Test', $3::public.user_role_enum, $4)`,
    [id, phone, role, role === "CUSTOMER" ? null : "v1:test-iv:test-ciphertext"],
  );
  userIds.push(id);
  return id;
}

async function createCustomer(balancePaise: number): Promise<{ userId: string; addressId: string }> {
  const userId = await createUser("CUSTOMER");
  const address = await one<{ id: string }>(
    `INSERT INTO public.addresses
       (user_id, recipient_name, flat_floor, building_street, pincode, lat, lng, distance_km)
     VALUES ($1, 'Suite2 Test', 'Flat 101', 'Test Street', '500010', 17.516, 78.495, 2.0)
     RETURNING id`,
    [userId],
  );
  await pool.query("UPDATE public.users SET subscription_address_id = $2 WHERE id = $1", [
    userId,
    address.id,
  ]);
  await pool.query(
    "INSERT INTO public.wallets (user_id, available_balance_paise) VALUES ($1, $2)",
    [userId, balancePaise],
  );
  return { userId, addressId: address.id };
}

async function createAddress(userId: string): Promise<string> {
  const address = await one<{ id: string }>(
    `INSERT INTO public.addresses
       (user_id, recipient_name, flat_floor, building_street, pincode, lat, lng, distance_km)
     VALUES ($1, 'Suite2 Test', $2, 'Test Street', '500010', 17.516, 78.495, 2.0)
     RETURNING id`,
    [userId, `Flat ${randomInt(100, 999)}`],
  );
  return address.id;
}

async function createVariant(stock: number | null, parentId: string = PARENT_PRODUCT_ID): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO public.product_variants
       (id, parent_product_id, label, net_quantity, mrp_paise, one_time_price_paise,
        subscription_price_paise, one_time_stock_count)
     VALUES ($1, $2, 'Suite2 Test Pack', '6 Units', 12000, 10000, 9000, $3)`,
    [id, parentId, stock],
  );
  variantIds.push(id);
  return id;
}

async function createSubscription(userId: string, variantId: string, startDate: string): Promise<string> {
  const sub = await one<{ id: string }>(
    `INSERT INTO public.subscriptions
       (user_id, parent_product_id, variant_id, frequency, quantity, start_date)
     VALUES ($1, $2, $3, 'DAILY', 1, $4::date) RETURNING id`,
    [userId, PARENT_PRODUCT_ID, variantId, startDate],
  );
  return sub.id;
}

function checkout(
  customer: { userId: string; addressId: string },
  variantId: string,
  date: string,
  paymentMode: "WALLET" | "ONLINE_PG",
): Promise<RpcJson> {
  return rpc(
    `public.rpc_checkout_one_time($1::uuid, 'WEB', $2::jsonb, $3::uuid, $4::uuid, $5::date,
       'DOORSTEP_DROP', $6::public.payment_mode_enum, NULL, $7)`,
    [
      customer.userId,
      JSON.stringify([{ variant_id: variantId, quantity: 1 }]),
      customer.addressId,
      ONE_TIME_SLOT_ID,
      date,
      paymentMode,
      `suite2-${randomUUID()}`,
    ],
  );
}

const runCutoff = (date: string) =>
  rpc("public.rpc_run_morning_cutoff_batch($1::date, $2::uuid, 50)", [date, CURSOR]);

const wallet = (userId: string) =>
  one<{ available: number; locked: number }>(
    `SELECT available_balance_paise::int AS available, locked_balance_paise::int AS locked
       FROM public.wallets WHERE user_id = $1`,
    [userId],
  );

const stockOf = async (variantId: string) =>
  (
    await one<{ stock: number }>(
      "SELECT one_time_stock_count AS stock FROM public.product_variants WHERE id = $1",
      [variantId],
    )
  ).stock;

const morningOrders = (userId: string) =>
  rows<{ total: number; quantity: number }>(
    `SELECT o.total_amount_paise::int AS total, oi.quantity::int AS quantity
       FROM public.orders o JOIN public.order_items oi ON oi.order_id = o.id
      WHERE o.user_id = $1 AND o.order_type = 'MORNING_SUBSCRIPTION'`,
    [userId],
  );

const txnCount = async (userId: string, type: string) =>
  (
    await one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM public.wallet_transactions
        WHERE user_id = $1 AND txn_type = $2::public.wallet_txn_enum`,
      [userId, type],
    )
  ).n;

beforeAll(async () => {
  pool = createPgPool(POOL_SIZE);
  // Pre-open every connection so parallel calls are not staggered by connection setup.
  const clients = await Promise.all(Array.from({ length: POOL_SIZE }, () => pool.connect()));
  clients.forEach((c) => c.release());
}, 60_000);

afterAll(async () => {
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const users = [userIds];
    const ownOrders = "SELECT id FROM public.orders WHERE user_id = ANY($1::uuid[])";
    for (const sql of [
      "DELETE FROM public.wallet_transactions WHERE user_id = ANY($1::uuid[])",
      `DELETE FROM public.security_audit_logs
        WHERE actor_user_id = ANY($1::uuid[])
           OR target_id = ANY($1::uuid[]::text[])
           OR target_id IN (SELECT id::text FROM public.orders WHERE user_id = ANY($1::uuid[]))`,
      `DELETE FROM public.order_items WHERE order_id IN (${ownOrders})`,
      "DELETE FROM public.orders WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.subscription_ledger_overrides WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.subscriptions WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.user_notifications WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.notification_outbox WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.pin_gate_challenges WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.user_sessions WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.wallet_topups WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.wallets WHERE user_id = ANY($1::uuid[])",
      "UPDATE public.users SET subscription_address_id = NULL WHERE id = ANY($1::uuid[])",
      "DELETE FROM public.addresses WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.users WHERE id = ANY($1::uuid[])",
    ]) {
      await client.query(sql, users);
    }
    await client.query("DELETE FROM public.product_variants WHERE id = ANY($1::uuid[])", [
      variantIds,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}, 60_000);

describe("DB Suite 2: concurrency & race conditions (PRD-181)", { timeout: 60_000 }, () => {
  it("1. sells the last pack to exactly one of 10 parallel checkouts", async () => {
    const variantId = await createVariant(1);
    const date = await istDate(1);
    const customers = [];
    for (let i = 0; i < 10; i++) customers.push(await createCustomer(100_000));

    const results = await Promise.all(
      customers.map((c) => settle(checkout(c, variantId, date, "WALLET"))),
    );

    expect(results.filter((r) => r.ok && r.data.ok)).toHaveLength(1);
    const failures = results.flatMap((r) => (r.ok ? [] : [r.error]));
    expect(failures).toHaveLength(9);
    for (const message of failures) expect(message).toMatch(/^OUT_OF_STOCK/);

    for (const [i, customer] of customers.entries()) {
      const orders = await rows<{ total: number }>(
        "SELECT total_amount_paise::int AS total FROM public.orders WHERE user_id = $1",
        [customer.userId],
      );
      const balance = await wallet(customer.userId);
      if (results[i]?.ok) {
        expect(orders).toHaveLength(1);
        const total = orders[0]?.total ?? 0;
        expect(total).toBeGreaterThan(0);
        expect(balance).toEqual({ available: 100_000 - total, locked: total });
      } else {
        expect(orders).toHaveLength(0);
        expect(balance).toEqual({ available: 100_000, locked: 0 });
      }
    }
    expect(await stockOf(variantId)).toBe(0);
  });

  it("2. serializes a calendar edit against the morning cutoff", async () => {
    const date = await istDate(2);
    const variantId = await createVariant(null);
    const { userId } = await createCustomer(100_000);
    const subId = await createSubscription(userId, variantId, date);

    const [override, cutoff] = await Promise.all([
      settle(
        rpc(
          "public.rpc_upsert_ledger_override($1::uuid, $2::date, 'QTY_CHANGE', $3::uuid, NULL, 3::smallint)",
          [userId, date, subId],
        ),
      ),
      settle(runCutoff(date)),
    ]);

    expect(cutoff.ok).toBe(true);
    const orders = await morningOrders(userId);
    expect(orders).toHaveLength(1);
    const order = orders[0] as { total: number; quantity: number };
    if (override.ok) {
      expect(order.quantity).toBe(3);
    } else {
      expect(override.error).toMatch(/^CUTOFF_PASSED/);
      expect(order.quantity).toBe(1);
    }
    const balance = await wallet(userId);
    expect(balance).toEqual({ available: 100_000 - order.total, locked: order.total });
    expect(balance.available).toBeGreaterThanOrEqual(0);
  });

  it("3. stays idempotent across 5 parallel cutoff batch runs", async () => {
    const date = await istDate(2);
    const variantId = await createVariant(null);
    const poor = await createCustomer(0);
    const funded = await createCustomer(100_000);
    const poorSubId = await createSubscription(poor.userId, variantId, date);
    await createSubscription(funded.userId, variantId, date);

    const results = await Promise.all(Array.from({ length: 5 }, () => runCutoff(date)));

    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.reduce((sum, r) => sum + (r.orders_created ?? 0), 0)).toBe(1);

    expect(await morningOrders(poor.userId)).toHaveLength(0);
    const sub = await one<{ skips: number; last_skip: string; status: string }>(
      `SELECT consecutive_skips AS skips, last_skip_date::text AS last_skip, status::text AS status
         FROM public.subscriptions WHERE id = $1`,
      [poorSubId],
    );
    expect(sub).toEqual({ skips: 1, last_skip: date, status: "ACTIVE" });
    expect(await wallet(poor.userId)).toEqual({ available: 0, locked: 0 });

    const orders = await morningOrders(funded.userId);
    expect(orders).toHaveLength(1);
    const total = orders[0]?.total ?? 0;
    expect(await wallet(funded.userId)).toEqual({ available: 100_000 - total, locked: total });
    expect(await txnCount(funded.userId, "LOCK")).toBe(1);
  });

  it("4. serializes 15-min PG expiry against a late PG webhook", async () => {
    const variantId = await createVariant(1);
    const customer = await createCustomer(0);
    const created = await checkout(customer, variantId, await istDate(1), "ONLINE_PG");
    const orderId = created.order_id as string;
    expect(await stockOf(variantId)).toBe(0);
    const { total } = await one<{ total: number }>(
      `UPDATE public.orders SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1
       RETURNING total_amount_paise::int AS total`,
      [orderId],
    );

    const expire = () => rpc("public.rpc_expire_pending_pg_orders(100)", []);
    const [expired, confirmed] = await Promise.all([
      settle(expire()),
      settle(
        rpc(
          "public.rpc_confirm_pg_order('ORDER', $1::uuid, $2, $3, $4::bigint, 'INR')",
          [orderId, `order_${randomUUID()}`, `pay_${randomUUID()}`, total],
        ),
      ),
    ]);
    expect(expired.ok).toBe(true);
    expect(confirmed.ok).toBe(true);
    const action = confirmed.ok ? confirmed.data.action : undefined;

    const readOrder = () =>
      one<{ status: string; payment: string; restored_at: string | null }>(
        `SELECT status::text AS status, payment_status::text AS payment,
                stock_restored_at::text AS restored_at
           FROM public.orders WHERE id = $1`,
        [orderId],
      );
    const order = await readOrder();
    const confirmWon = action === "ORDER_CONFIRMED";
    if (confirmWon) {
      expect(order).toEqual({ status: "CONFIRMED", payment: "PAID", restored_at: null });
    } else {
      expect(action).toBe("LATE_OR_DUPLICATE_WALLET_CREDITED");
      expect(order).toMatchObject({ status: "EXPIRED", payment: "FAILED" });
      expect(order.restored_at).not.toBeNull();
    }
    const expectedStock = confirmWon ? 0 : 1;
    const expectedWallet = { available: confirmWon ? 0 : total, locked: 0 };
    expect(await stockOf(variantId)).toBe(expectedStock);
    expect(await wallet(customer.userId)).toEqual(expectedWallet);

    await expire();
    expect(await stockOf(variantId)).toBe(expectedStock);
    expect(await readOrder()).toEqual(order);
    expect(await wallet(customer.userId)).toEqual(expectedWallet);
  });

  it("5. serializes Force Reassign against the old rider's DELIVERED", async () => {
    const variantId = await createVariant(null);
    const customer = await createCustomer(100_000);
    const admin = await createUser("SUPER_ADMIN");
    const riderA = await createUser("DELIVERY_PARTNER");
    const riderB = await createUser("DELIVERY_PARTNER");
    const created = await checkout(customer, variantId, await istDate(1), "WALLET");
    const orderId = created.order_id as string;

    const assign = (riderId: string, force: boolean, expectedVersion: number | null) =>
      rpc("public.rpc_assign_or_reassign_orders($1::uuid, $2::uuid, $3::jsonb, $4::boolean)", [
        admin,
        riderId,
        JSON.stringify([{ order_id: orderId, expected_version: expectedVersion }]),
        force,
      ]);
    await assign(riderA, false, null);
    const { version, total } = await one<{ version: number; total: number }>(
      `UPDATE public.orders
          SET status = 'OUT_FOR_DELIVERY', pod_storage_path = $2, pod_uploaded_at = NOW(),
              version = version + 1
        WHERE id = $1
        RETURNING version, total_amount_paise::int AS total`,
      [orderId, `suite2/${orderId}`],
    );

    const complete = () =>
      rpc("public.rpc_complete_order_delivery($1::uuid, $2::uuid)", [riderA, orderId]);
    const [reassigned, completed] = await Promise.all([
      settle(assign(riderB, true, version)),
      settle(complete()),
    ]);

    const order = await one<{
      status: string;
      partner: string;
      invoice: string | null;
    }>(
      `SELECT status::text AS status, assigned_partner_id AS partner, invoice_number AS invoice
         FROM public.orders WHERE id = $1`,
      [orderId],
    );
    expect([reassigned.ok, completed.ok].filter(Boolean)).toHaveLength(1);

    if (!completed.ok) {
      expect(completed.error).toMatch(/^ASSIGNMENT_REVOKED/);
      expect(order).toEqual({ status: "ASSIGNED", partner: riderB, invoice: null });
      expect(await wallet(customer.userId)).toEqual({ available: 100_000 - total, locked: total });
      expect(await txnCount(customer.userId, "SETTLE_DEBIT")).toBe(0);
    } else {
      expect(reassigned.ok ? "" : reassigned.error).toMatch(/^ALREADY_DELIVERED/);
      expect(order).toMatchObject({ status: "DELIVERED", partner: riderA });
      expect(order.invoice).toMatch(/^EG\/\d{4}\/\d{5}$/);
      expect(completed.data.invoice_number).toBe(order.invoice);
      const replay = await complete();
      expect(replay).toMatchObject({ idempotent_replay: true, invoice_number: order.invoice });
      expect(await wallet(customer.userId)).toEqual({ available: 100_000 - total, locked: 0 });
      expect(await txnCount(customer.userId, "SETTLE_DEBIT")).toBe(1);
    }
  });

  it("6. caps parallel PIN attempts at 5 and resets an expired lockout", async () => {
    const riderId = await createUser("DELIVERY_PARTNER");
    const nonceHash = randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO public.pin_gate_challenges (user_id, nonce_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [riderId, nonceHash],
    );
    const claim = () => rpc("public.rpc_claim_pin_attempt($1)", [nonceHash]);

    const results = await Promise.all(Array.from({ length: 10 }, claim));

    const allowed = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(allowed.map((r) => r.attempts_used).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(rejected).toHaveLength(5);
    expect(rejected.every((r) => r.error_code === "PIN_LOCKED")).toBe(true);
    const fifth = allowed.find((r) => r.attempts_used === 5);
    expect(fifth?.pin_encrypted).toBe("v1:test-iv:test-ciphertext");
    expect(new Date(fifth?.locked_until ?? 0).getTime()).toBeGreaterThan(Date.now());

    const state = await one<{ attempts: number; locked: boolean }>(
      `SELECT pin_failed_attempts AS attempts, COALESCE(pin_locked_until > NOW(), false) AS locked
         FROM public.users WHERE id = $1`,
      [riderId],
    );
    expect(state).toEqual({ attempts: 5, locked: true });

    await pool.query(
      "UPDATE public.users SET pin_locked_until = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [riderId],
    );
    const afterExpiry = await claim();
    expect(afterExpiry).toMatchObject({ ok: true, attempts_used: 1, locked_until: null });
  });

  it("7. keeps honoring a materialized SKIP when the cutoff is re-run", async () => {
    const date = await istDate(2);
    const variantId = await createVariant(null);
    const { userId } = await createCustomer(100_000);
    const subId = await createSubscription(userId, variantId, date);
    await rpc("public.rpc_upsert_ledger_override($1::uuid, $2::date, 'SKIP', $3::uuid)", [
      userId,
      date,
      subId,
    ]);

    for (let run = 0; run < 2; run++) {
      expect((await runCutoff(date)).ok).toBe(true);
      expect(await morningOrders(userId)).toHaveLength(0);
      expect(await wallet(userId)).toEqual({ available: 100_000, locked: 0 });
    }
    expect(await txnCount(userId, "LOCK")).toBe(0);
  });

  it("8. honors materialized QTY_CHANGE and add-on overrides on a re-run after top-up", async () => {
    const date = await istDate(2);
    const subVariantId = await createVariant(null);
    const addonVariantId = await createVariant(null);
    const { userId } = await createCustomer(0);
    const subId = await createSubscription(userId, subVariantId, date);
    await rpc(
      "public.rpc_upsert_ledger_override($1::uuid, $2::date, 'QTY_CHANGE', $3::uuid, NULL, 3::smallint)",
      [userId, date, subId],
    );
    await rpc(
      "public.rpc_upsert_ledger_override($1::uuid, $2::date, 'ONE_TIME_ADDON', NULL, $3::uuid, 1::smallint)",
      [userId, date, addonVariantId],
    );

    expect((await runCutoff(date)).ok).toBe(true);
    expect(await morningOrders(userId)).toHaveLength(0);
    const { skips } = await one<{ skips: number }>(
      "SELECT consecutive_skips AS skips FROM public.subscriptions WHERE id = $1",
      [subId],
    );
    expect(skips).toBe(1);

    await pool.query("UPDATE public.wallets SET available_balance_paise = $2 WHERE user_id = $1", [
      userId,
      100_000,
    ]);
    expect((await runCutoff(date)).ok).toBe(true);

    const items = await rows<{ variant_id: string; quantity: number; total: number }>(
      `SELECT oi.variant_id, oi.quantity::int AS quantity, o.total_amount_paise::int AS total
         FROM public.orders o JOIN public.order_items oi ON oi.order_id = o.id
        WHERE o.user_id = $1 AND o.order_type = 'MORNING_SUBSCRIPTION'`,
      [userId],
    );
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.variant_id === subVariantId)?.quantity).toBe(3);
    expect(items.find((i) => i.variant_id === addonVariantId)?.quantity).toBe(1);
    const total = items[0]?.total ?? 0;
    expect(await wallet(userId)).toEqual({ available: 100_000 - total, locked: total });
  });

  it("9. caps 5 parallel wallet top-ups so committed balance never exceeds the 500000 cap", async () => {
    const { userId } = await createCustomer(300_000);
    const topup = (key: string) =>
      rpc("public.rpc_initiate_wallet_topup($1::uuid, $2::bigint, $3, 15)", [userId, 150_000, key]);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => settle(topup(`suite2-topup-${randomUUID()}`))),
    );

    expect(results.filter((r) => r.ok && r.data.ok)).toHaveLength(1);
    const failures = results.flatMap((r) => (r.ok ? [] : [r.error]));
    expect(failures).toHaveLength(4);
    for (const message of failures) expect(message).toMatch(/^CAP_EXCEEDED/);

    const pending = await one<{ n: number; total: number }>(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount_paise), 0)::int AS total
         FROM public.wallet_topups WHERE user_id = $1 AND status = 'PENDING'`,
      [userId],
    );
    expect(pending).toEqual({ n: 1, total: 150_000 });
    expect(300_000 + pending.total).toBeLessThanOrEqual(500_000);
    expect(await wallet(userId)).toEqual({ available: 300_000, locked: 0 });
  });

  it("10a. creates exactly one subscription per parent product across 5 parallel calls", async () => {
    const { userId, addressId } = await createCustomer(0);
    const variantId = await createVariant(null);
    const date = await istDate(3);
    const create = () =>
      rpc(
        `public.rpc_create_subscription($1::uuid, $2::uuid, 'DAILY'::public.sub_freq_enum, 2::smallint,
           'DOORSTEP_DROP'::public.handover_enum, $3::date, $4::uuid)`,
        [userId, variantId, date, addressId],
      );

    const results = await Promise.all(Array.from({ length: 5 }, () => settle(create())));

    expect(results.filter((r) => r.ok && r.data.ok)).toHaveLength(1);
    const failures = results.flatMap((r) => (r.ok ? [] : [r.error]));
    expect(failures).toHaveLength(4);
    for (const message of failures) expect(message).toMatch(/^DUPLICATE_SUBSCRIPTION/);

    const subs = await rows<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM public.subscriptions
        WHERE user_id = $1 AND status IN ('ACTIVE', 'PAUSED')`,
      [userId],
    );
    expect(subs[0]?.n).toBe(1);
    const user = await one<{ addr: string | null }>(
      "SELECT subscription_address_id AS addr FROM public.users WHERE id = $1",
      [userId],
    );
    expect(user.addr).toBe(addressId);
  });

  it("10b. lets exactly one of two parallel creates claim the canonical subscription flat", async () => {
    const { userId, addressId: addressA } = await createCustomer(0);
    const addressB = await createAddress(userId);
    await pool.query("UPDATE public.users SET subscription_address_id = NULL WHERE id = $1", [userId]);
    const variantA = await createVariant(null, PARENT_PRODUCT_ID);
    const variantB = await createVariant(null, PARENT_PRODUCT_ID_B);
    const date = await istDate(3);
    const create = (variantId: string, addressId: string) =>
      rpc(
        `public.rpc_create_subscription($1::uuid, $2::uuid, 'DAILY'::public.sub_freq_enum, 1::smallint,
           'DOORSTEP_DROP'::public.handover_enum, $3::date, $4::uuid)`,
        [userId, variantId, date, addressId],
      );

    const results = await Promise.all([
      settle(create(variantA, addressA)),
      settle(create(variantB, addressB)),
    ]);

    expect(results.filter((r) => r.ok && r.data.ok)).toHaveLength(1);
    const failures = results.flatMap((r) => (r.ok ? [] : [r.error]));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/^SUBSCRIPTION_ADDRESS_MISMATCH/);

    const winnerAddress = results[0]?.ok ? addressA : addressB;
    const user = await one<{ addr: string | null }>(
      "SELECT subscription_address_id AS addr FROM public.users WHERE id = $1",
      [userId],
    );
    expect(user.addr).toBe(winnerAddress);
    const subs = await rows<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM public.subscriptions WHERE user_id = $1 AND status = 'ACTIVE'",
      [userId],
    );
    expect(subs[0]?.n).toBe(1);
  });

  describe("11. rpc_admin_update_staff (0008, Findings A1/A2)", () => {
    const VALID_PIN_CIPHERTEXT = "v1:suite2-iv-0000:suite2-rotated-ciphertext";
    const updateStaff = (actor: string, target: string, role: string | null, pinEncrypted: string | null = null) =>
      rpc(
        `public.rpc_admin_update_staff($1::uuid, $2::uuid, NULL, $3::public.user_role_enum, $4, NULL, NULL)`,
        [actor, target, role, pinEncrypted],
      );
    const activeSuperAdmins = async () =>
      (
        await one<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM public.users
            WHERE role = 'SUPER_ADMIN' AND is_active AND anonymized_at IS NULL`,
        )
      ).n;

    it("11a. concurrent mutual demotion of two SUPER_ADMINs lets exactly one win", async () => {
      const adminA = await createUser("SUPER_ADMIN");
      const adminB = await createUser("SUPER_ADMIN");
      expect(await activeSuperAdmins()).toBeGreaterThanOrEqual(2);

      const results = await Promise.all([
        settle(updateStaff(adminA, adminB, "OPERATIONS_STAFF")),
        settle(updateStaff(adminB, adminA, "OPERATIONS_STAFF")),
      ]);

      // The global advisory lock serializes both calls; the second re-reads its actor after the
      // first commit, so it is no longer an active SUPER_ADMIN and is rejected by the actor guard
      // (or, if it were still counted, by the sole-SUPER_ADMIN guard).
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const failures = results.flatMap((r) => (r.ok ? [] : [r.error]));
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatch(/^(FORBIDDEN|SOLE_SUPER_ADMIN_REQUIRED):/);

      const roles = await rows<{ id: string; role: string }>(
        "SELECT id, role::text AS role FROM public.users WHERE id = ANY($1::uuid[])",
        [[adminA, adminB]],
      );
      expect(roles.filter((r) => r.role === "SUPER_ADMIN")).toHaveLength(1);
      expect(roles.filter((r) => r.role === "OPERATIONS_STAFF")).toHaveLength(1);
      expect(await activeSuperAdmins()).toBeGreaterThanOrEqual(1);

      const audits = await rows<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM public.security_audit_logs
          WHERE action = 'STAFF_ACCOUNT_UPDATED' AND target_id = ANY($1::text[])`,
        [[adminA, adminB]],
      );
      expect(audits[0]?.n).toBe(1);
    });

    it("11b. a PIN rotation resets lockout and revokes sessions + challenges atomically with an audit row", async () => {
      const admin = await createUser("SUPER_ADMIN");
      const riderId = await createUser("DELIVERY_PARTNER");
      await pool.query(
        `UPDATE public.users SET pin_failed_attempts = 5, pin_locked_until = NOW() + INTERVAL '15 minutes'
          WHERE id = $1`,
        [riderId],
      );
      await pool.query(
        `INSERT INTO public.user_sessions (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '4 hours'), ($1, $3, NOW() + INTERVAL '4 hours')`,
        [riderId, randomBytes(32).toString("hex"), randomBytes(32).toString("hex")],
      );
      await pool.query(
        `INSERT INTO public.pin_gate_challenges (user_id, nonce_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
        [riderId, randomBytes(32).toString("hex")],
      );

      const result = (await updateStaff(admin, riderId, null, VALID_PIN_CIPHERTEXT)) as unknown as {
        staff: Record<string, unknown>;
        sessions_revoked: boolean;
        revoked_sessions_count: number;
        revoked_challenges_count: number;
      };
      expect(result.sessions_revoked).toBe(true);
      expect(result.revoked_sessions_count).toBe(2);
      expect(result.revoked_challenges_count).toBe(1);
      expect(result.staff).not.toHaveProperty("pin_encrypted");
      expect(JSON.stringify(result)).not.toContain(VALID_PIN_CIPHERTEXT);

      const user = await one<{ pin: string; attempts: number; locked: string | null }>(
        `SELECT pin_encrypted AS pin, pin_failed_attempts AS attempts, pin_locked_until::text AS locked
           FROM public.users WHERE id = $1`,
        [riderId],
      );
      expect(user).toEqual({ pin: VALID_PIN_CIPHERTEXT, attempts: 0, locked: null });

      const openSessions = await one<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM public.user_sessions WHERE user_id = $1 AND revoked_at IS NULL",
        [riderId],
      );
      expect(openSessions.n).toBe(0);
      const openChallenges = await one<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM public.pin_gate_challenges WHERE user_id = $1 AND consumed_at IS NULL",
        [riderId],
      );
      expect(openChallenges.n).toBe(0);

      const audit = await one<{ actor: string; role: string; meta: Record<string, unknown> }>(
        `SELECT actor_user_id::text AS actor, actor_role AS role, metadata_json AS meta
           FROM public.security_audit_logs
          WHERE action = 'STAFF_ACCOUNT_UPDATED' AND target_id = $1`,
        [riderId],
      );
      expect(audit.actor).toBe(admin);
      expect(audit.role).toBe("SUPER_ADMIN");
      expect(audit.meta).toMatchObject({ changed_fields: "pin", sessions_revoked: 1 });
      const metaText = JSON.stringify(audit.meta);
      expect(metaText).not.toContain("pin_encrypted");
      expect(metaText).not.toContain(VALID_PIN_CIPHERTEXT);
    });
  });
});
