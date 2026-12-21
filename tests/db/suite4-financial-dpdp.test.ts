import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPgPool, withServiceRoleCommit } from "./helpers";

const PARENT_PRODUCT_ID = "30000000-0000-4000-8000-000000000001";
const AFTERNOON_SLOT_ID = "10000000-0000-4000-8000-000000000002";
const EXPRESS_SLOT_ID = "10000000-0000-4000-8000-000000000004";

// Sorts below Suite 2's cutoff cursor, so its global cutoff batch never touches these users.
const USER_PREFIX = "dddddddd-dddd-4ddd-bddd-";
// Sorts above seeded ids, so "first row by id" queries keep resolving to seeded rows.
const CATALOG_PREFIX = "eeeeeeee-eeee-4eee-beee-";

const PRICE = 10_000;
const START_BALANCE = 100_000;

type Role = "CUSTOMER" | "DELIVERY_PARTNER" | "SUPER_ADMIN";
type PaymentMode = "WALLET" | "ONLINE_PG" | "PAID_OFFLINE" | "COD";
const MODES: readonly PaymentMode[] = ["WALLET", "ONLINE_PG", "PAID_OFFLINE", "COD"];
const PREPAID: readonly PaymentMode[] = ["WALLET", "ONLINE_PG", "PAID_OFFLINE"];

interface Customer {
  userId: string;
  addressId: string;
  phone: string;
}

interface RpcJson {
  ok: boolean;
  action?: string;
  alert_sentry?: boolean;
  idempotent_replay?: boolean;
  order_id?: string;
  user_id?: string;
  status?: string;
  payment_status?: string;
  is_total_oos?: boolean;
  refund_paise?: number;
  stock_restored?: boolean;
  settlement_id?: string;
  settled_order_count?: number;
  calculated_cod_paise?: number;
  invoice_number?: string;
  store_legal_profile_id?: number;
  delivered_at?: string;
  effective_km?: number;
  base_fee_paise?: number;
  mov_waived?: boolean;
  subtotal_paise?: number;
  delivery_fee_paise?: number;
  exempt_total_paise?: number;
  taxable_total_paise?: number;
  cgst_total_paise?: number;
  sgst_total_paise?: number;
  total_amount_paise?: number;
}

const userIds: string[] = [];
const variantIds: string[] = [];
const slotIds: string[] = [];
const phones: string[] = [];
const restrictionHashes: string[] = [];

let pool: Pool;
let admin: string;
let rider: string;
let tomorrow: string;

async function rows<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(sql, params)).rows;
}

async function one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await rows<T>(sql, params);
  expect(result).toHaveLength(1);
  return result[0] as T;
}

async function call(client: PoolClient, expression: string, params: unknown[]): Promise<RpcJson> {
  const res = await client.query<{ r: RpcJson }>(`SELECT ${expression} AS r`, params);
  return (res.rows[0] as { r: RpcJson }).r;
}

/** Runs one RPC in its own committed service_role transaction. */
function rpc(expression: string, params: unknown[]): Promise<RpcJson> {
  return withServiceRoleCommit(pool, (client) => call(client, expression, params));
}

const randomPhone = () => `+917${randomInt(0, 1_000_000_000).toString().padStart(9, "0")}`;
const prefixedId = (prefix: string) => `${prefix}${randomBytes(6).toString("hex")}`;

async function createUser(role: Role): Promise<{ id: string; phone: string }> {
  const id = prefixedId(USER_PREFIX);
  const phone = randomPhone();
  await pool.query(
    `INSERT INTO public.users (id, phone, full_name, role, pin_encrypted)
     VALUES ($1, $2, 'Suite4 Test', $3::public.user_role_enum, $4)`,
    [id, phone, role, role === "CUSTOMER" ? null : "v1:test-iv:test-ciphertext"],
  );
  userIds.push(id);
  phones.push(phone);
  return { id, phone };
}

async function createCustomer(available = START_BALANCE, locked = 0): Promise<Customer> {
  const { id: userId, phone } = await createUser("CUSTOMER");
  const address = await one<{ id: string }>(
    `INSERT INTO public.addresses
       (user_id, recipient_name, flat_floor, building_street, pincode, lat, lng, distance_km)
     VALUES ($1, 'Suite4 Test', 'Flat 404', 'Test Street', '500010', 17.516, 78.495, 2.0)
     RETURNING id`,
    [userId],
  );
  await pool.query(
    `INSERT INTO public.wallets (user_id, available_balance_paise, locked_balance_paise)
     VALUES ($1, $2, $3)`,
    [userId, available, locked],
  );
  return { userId, addressId: address.id, phone };
}

async function createVariant(stock: number | null = null, gstBps = 0): Promise<string> {
  const id = prefixedId(CATALOG_PREFIX);
  await pool.query(
    `INSERT INTO public.product_variants
       (id, parent_product_id, label, net_quantity, mrp_paise, one_time_price_paise,
        subscription_price_paise, one_time_stock_count, gst_rate_bps)
     VALUES ($1, $2, 'Suite4 Test Pack', '6 Units', 12000, $3, 9000, $4, $5)`,
    [id, PARENT_PRODUCT_ID, PRICE, stock, gstBps],
  );
  variantIds.push(id);
  return id;
}

const cart = (variantId: string, quantity: number) =>
  JSON.stringify([{ variant_id: variantId, quantity }]);

async function checkout(
  customer: Customer,
  variantId: string,
  quantity: number,
  mode: "WALLET" | "ONLINE_PG" | "COD",
  slotId = AFTERNOON_SLOT_ID,
): Promise<string> {
  const res = await rpc(
    `public.rpc_checkout_one_time($1::uuid, 'WEB', $2::jsonb, $3::uuid, $4::uuid, $5::date,
       'DOORSTEP_DROP', $6::public.payment_mode_enum, NULL, $7)`,
    [
      customer.userId,
      cart(variantId, quantity),
      customer.addressId,
      slotId,
      tomorrow,
      mode,
      `suite4-${randomUUID()}`,
    ],
  );
  expect(res.ok).toBe(true);
  return res.order_id as string;
}

async function manualOrder(
  customer: Customer,
  variantId: string,
  quantity: number,
  mode: "COD" | "PAID_OFFLINE",
  slotId = AFTERNOON_SLOT_ID,
): Promise<string> {
  const res = await rpc(
    `public.rpc_admin_create_manual_order($1::uuid, $2, 'Suite4 Test', $3::jsonb, $4::jsonb, 2.0,
       $5::uuid, $6::date, 'DOORSTEP_DROP', $7::public.payment_mode_enum, $8)`,
    [
      admin,
      customer.phone,
      cart(variantId, quantity),
      JSON.stringify({ recipient_name: "Suite4 Test", flat_floor: "Flat 404", pincode: "500010" }),
      slotId,
      tomorrow,
      mode,
      `suite4-manual-${randomUUID()}`,
    ],
  );
  expect(res.ok).toBe(true);
  return res.order_id as string;
}

const orderTotal = async (orderId: string) =>
  (
    await one<{ total: number }>(
      "SELECT total_amount_paise::int AS total FROM public.orders WHERE id = $1",
      [orderId],
    )
  ).total;

const confirmPg = (purpose: "ORDER" | "WALLET_TOPUP", refId: string, paymentId: string, amount: number) =>
  rpc("public.rpc_confirm_pg_order($1, $2::uuid, NULL, $3, $4::bigint, 'INR')", [
    purpose,
    refId,
    paymentId,
    amount,
  ]);

/** Places a confirmed order in the requested payment mode through the real RPC path. */
async function placeOrder(
  customer: Customer,
  variantId: string,
  quantity: number,
  mode: PaymentMode,
  slotId = AFTERNOON_SLOT_ID,
): Promise<string> {
  if (mode === "PAID_OFFLINE") return manualOrder(customer, variantId, quantity, mode, slotId);
  const orderId = await checkout(customer, variantId, quantity, mode, slotId);
  if (mode === "ONLINE_PG") {
    const res = await confirmPg("ORDER", orderId, `pay_${randomUUID()}`, await orderTotal(orderId));
    expect(res.action).toBe("ORDER_CONFIRMED");
  }
  return orderId;
}

async function assign(orderId: string): Promise<void> {
  await rpc("public.rpc_assign_or_reassign_orders($1::uuid, $2::uuid, $3::jsonb)", [
    admin,
    rider,
    JSON.stringify([{ order_id: orderId }]),
  ]);
}

async function dispatch(orderId: string): Promise<void> {
  await assign(orderId);
  await pool.query(
    `UPDATE public.orders
        SET status = 'OUT_FOR_DELIVERY', pod_storage_path = $2, pod_uploaded_at = NOW(),
            version = version + 1
      WHERE id = $1`,
    [orderId, `suite4/${orderId}`],
  );
}

const COMPLETE = "public.rpc_complete_order_delivery($1::uuid, $2::uuid)";
const complete = (orderId: string) => rpc(COMPLETE, [rider, orderId]);

const markOos = (orderId: string, variantId: string, qty: number) =>
  rpc("public.rpc_admin_mark_order_oos($1::uuid, $2::uuid, $3::jsonb, 'Suite4 OOS', $4)", [
    admin,
    orderId,
    JSON.stringify([{ variant_id: variantId, oos_qty: qty }]),
    `suite4-oos-${randomUUID()}`,
  ]);

const cancel = (orderId: string, key: string, restore = true) =>
  rpc("public.rpc_admin_cancel_order($1::uuid, $2::uuid, 'Suite4 cancel', $3::boolean, $4)", [
    admin,
    orderId,
    restore,
    key,
  ]);

const fail = (orderId: string, fault: "COMPANY" | "CUSTOMER") =>
  rpc("public.rpc_fail_order_delivery($1::uuid, $2::uuid, $3, 'Suite4 doorstep failure')", [
    rider,
    orderId,
    fault,
  ]);

const wallet = (userId: string) =>
  one<{ available: number; locked: number }>(
    `SELECT available_balance_paise::int AS available, locked_balance_paise::int AS locked
       FROM public.wallets WHERE user_id = $1`,
    [userId],
  );

/** Every ledger row of a customer as sorted "TYPE:amount" strings. */
const ledger = async (userId: string) =>
  (
    await rows<{ txn_type: string; amount: number }>(
      `SELECT txn_type::text AS txn_type, amount_paise::int AS amount
         FROM public.wallet_transactions WHERE user_id = $1`,
      [userId],
    )
  )
    .map((r) => `${r.txn_type}:${r.amount}`)
    .sort();

const expectedLedger = (...entries: [string, number][]) =>
  entries.map(([type, amount]) => `${type}:${amount}`).sort();

interface OrderState {
  status: string;
  payment: string;
  subtotal: number;
  fee: number;
  exempt: number;
  taxable: number;
  cgst: number;
  sgst: number;
  total: number;
  locked: number;
}

const orderState = (orderId: string) =>
  one<OrderState>(
    `SELECT status::text AS status, payment_status::text AS payment,
            subtotal_paise::int AS subtotal, delivery_fee_paise::int AS fee,
            exempt_total_paise::int AS exempt, taxable_total_paise::int AS taxable,
            cgst_total_paise::int AS cgst, sgst_total_paise::int AS sgst,
            total_amount_paise::int AS total, locked_amount_paise::int AS locked
       FROM public.orders WHERE id = $1`,
    [orderId],
  );

const itemState = (orderId: string) =>
  one<{
    net: number;
    exempt: number;
    taxable: number;
    cgst: number;
    sgst: number;
    line: number;
  }>(
    `SELECT (quantity - oos_refunded_qty)::int AS net, exempt_amount_paise::int AS exempt,
            taxable_amount_paise::int AS taxable, cgst_amount_paise::int AS cgst,
            sgst_amount_paise::int AS sgst, line_total_paise::int AS line
       FROM public.order_items WHERE order_id = $1`,
    [orderId],
  );

async function createSubscriber(
  variantId: string,
  available = START_BALANCE,
): Promise<Customer & { subId: string }> {
  const customer = await createCustomer(available);
  await pool.query("UPDATE public.users SET subscription_address_id = $2 WHERE id = $1", [
    customer.userId,
    customer.addressId,
  ]);
  const sub = await one<{ id: string }>(
    `INSERT INTO public.subscriptions
       (user_id, parent_product_id, variant_id, frequency, quantity, start_date)
     VALUES ($1, $2, $3, 'DAILY', 1, $4::date) RETURNING id`,
    [customer.userId, PARENT_PRODUCT_ID, variantId, tomorrow],
  );
  return { ...customer, subId: sub.id };
}

/** Calendar edit `offset` days after tomorrow, so it is always ahead of the cutoff. */
const override = (
  userId: string,
  offset: number,
  type: "SKIP" | "QTY_CHANGE" | "ONE_TIME_ADDON",
  subId: string | null,
  variantId: string | null,
  quantity: number,
) =>
  rpc(
    `public.rpc_upsert_ledger_override($1::uuid, $2::date + $3::int, $4::public.override_enum,
       $5::uuid, $6::uuid, $7::smallint)`,
    [userId, tomorrow, offset, type, subId, variantId, quantity],
  );

const overridesOf = (userId: string) =>
  rows<{ type: string; tier: string; variant: string }>(
    `SELECT override_type::text AS type, pricing_tier::text AS tier, variant_id AS variant
       FROM public.subscription_ledger_overrides WHERE user_id = $1 ORDER BY delivery_date`,
    [userId],
  );

const subscriptionState = (subId: string) =>
  one<{ status: string; variant: string }>(
    "SELECT status::text AS status, variant_id AS variant FROM public.subscriptions WHERE id = $1",
    [subId],
  );

const stockOf = async (variantId: string) =>
  (
    await one<{ stock: number }>(
      "SELECT one_time_stock_count AS stock FROM public.product_variants WHERE id = $1",
      [variantId],
    )
  ).stock;

/** 5% inclusive GST split, mirroring the quote engine's rounding. */
function gstSplit(line: number) {
  const taxable = Math.round((line * 10_000) / 10_500);
  const cgst = Math.floor((line - taxable) / 2);
  return { taxable, cgst, sgst: line - taxable - cgst };
}

beforeAll(async () => {
  pool = createPgPool(4);
  admin = (await createUser("SUPER_ADMIN")).id;
  rider = (await createUser("DELIVERY_PARTNER")).id;
  tomorrow = (
    await one<{ d: string }>("SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1)::text AS d")
  ).d;
});

afterAll(async () => {
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const ownOrders = "SELECT id FROM public.orders WHERE user_id = ANY($1::uuid[])";
    for (const sql of [
      "DELETE FROM public.wallet_transactions WHERE user_id = ANY($1::uuid[])",
      `DELETE FROM public.security_audit_logs
        WHERE actor_user_id = ANY($1::uuid[])
           OR target_id = ANY($1::uuid[]::text[])
           OR target_id IN (SELECT id::text FROM public.orders WHERE user_id = ANY($1::uuid[]))
           OR target_id IN (SELECT id::text FROM public.wallet_topups WHERE user_id = ANY($1::uuid[]))`,
      "DELETE FROM public.user_notifications WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.notification_outbox WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.grievances WHERE user_id = ANY($1::uuid[])",
      `DELETE FROM public.order_items WHERE order_id IN (${ownOrders})`,
      "DELETE FROM public.orders WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.shift_cod_settlements WHERE partner_id = ANY($1::uuid[])",
      "DELETE FROM public.wallet_topups WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.subscription_ledger_overrides WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.subscriptions WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.user_sessions WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.pin_gate_challenges WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.notification_campaigns WHERE created_by = ANY($1::uuid[])",
      "DELETE FROM public.wallets WHERE user_id = ANY($1::uuid[])",
      "UPDATE public.users SET subscription_address_id = NULL WHERE id = ANY($1::uuid[])",
      "DELETE FROM public.addresses WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.users WHERE id = ANY($1::uuid[])",
    ]) {
      await client.query(sql, [userIds]);
    }
    await client.query("DELETE FROM public.otp_challenges WHERE phone = ANY($1::text[])", [phones]);
    await client.query(
      "DELETE FROM public.phone_restriction_hashes WHERE phone_hash = ANY($1::text[])",
      [restrictionHashes],
    );
    await client.query("DELETE FROM public.product_variants WHERE id = ANY($1::uuid[])", [
      variantIds,
    ]);
    await client.query("DELETE FROM public.delivery_slots WHERE id = ANY($1::uuid[])", [slotIds]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
});

describe("DB Suite 4: financial, GST, webhook & DPDP (PRD-183)", { timeout: 60_000 }, () => {
  it("1. applies grace buffer, MOV waiver, express modifiers and composite supply", async () => {
    const variantId = await createVariant();
    const taxedId = await createVariant(null, 500);
    const quote = (items: string, km: number, slotId = AFTERNOON_SLOT_ID) =>
      rpc("public.rpc_calculate_order_quote($1::jsonb, $2::numeric, $3::uuid)", [items, km, slotId]);
    const small = cart(variantId, 1);
    const large = cart(variantId, 3);

    // (a) grace buffer pulls 3.15 km into the 0-3 km slab
    const grace = await quote(small, 3.15);
    expect(Number(grace.effective_km)).toBeCloseTo(2.95);
    expect(grace).toMatchObject({ base_fee_paise: 1500, delivery_fee_paise: 1500, mov_waived: false });
    expect((await quote(small, 3.25)).delivery_fee_paise).toBe(2500);

    // (b) MOV waiver
    expect(await quote(large, 3.15)).toMatchObject({
      subtotal_paise: 30_000,
      base_fee_paise: 1500,
      delivery_fee_paise: 0,
      mov_waived: true,
    });

    // (c) SURCHARGE applies after the waiver
    expect(await quote(large, 2, EXPRESS_SLOT_ID)).toMatchObject({
      mov_waived: true,
      delivery_fee_paise: 2500,
    });
    expect((await quote(small, 2, EXPRESS_SLOT_ID)).delivery_fee_paise).toBe(4000);

    // (d) MIN_FLOOR on a temporary slot
    const slotId = prefixedId(CATALOG_PREFIX);
    await pool.query(
      `INSERT INTO public.delivery_slots
         (id, name, slot_type, window_start, window_end, cutoff_time, is_express,
          express_modifier_type, express_modifier_paise, sort_order)
       VALUES ($1, 'Suite4 Min Floor', 'ONE_TIME', '09:00', '21:00', '20:00', true,
               'MIN_FLOOR', 2000, 99)`,
      [slotId],
    );
    slotIds.push(slotId);
    expect((await quote(small, 2, slotId)).delivery_fee_paise).toBe(2000);
    expect((await quote(small, 5, slotId)).delivery_fee_paise).toBe(2500);
    expect((await quote(large, 2, slotId)).delivery_fee_paise).toBe(2000);

    // (e) composite supply: the delivery fee is bundled into the exempt bucket
    const mixed = await quote(
      JSON.stringify([
        { variant_id: variantId, quantity: 1 },
        { variant_id: taxedId, quantity: 1 },
      ]),
      2,
    );
    const tax = gstSplit(PRICE);
    expect(mixed).toMatchObject({
      subtotal_paise: 2 * PRICE,
      delivery_fee_paise: 1500,
      exempt_total_paise: PRICE + 1500,
      taxable_total_paise: tax.taxable,
      cgst_total_paise: tax.cgst,
      sgst_total_paise: tax.sgst,
      total_amount_paise: 2 * PRICE + 1500,
    });
  });

  it.each(MODES)("2a. partial OOS keeps the MOV waiver, then promotes to total (%s)", async (mode) => {
    const variantId = await createVariant(20, 500);

    for (const { quantity, fee } of [
      { quantity: 3, fee: 0 }, // above MOV: waiver must survive the partial OOS
      { quantity: 2, fee: 1500 }, // below MOV: total OOS must refund the fee too
    ]) {
      const customer = await createCustomer();
      const orderId = await placeOrder(customer, variantId, quantity, mode);
      const stock = await stockOf(variantId);
      const original = quantity * PRICE + fee;
      expect(await orderState(orderId)).toMatchObject({ fee, total: original });

      const partial = await markOos(orderId, variantId, 1);
      expect(partial).toMatchObject({ is_total_oos: false, refund_paise: PRICE });
      const subtotal = (quantity - 1) * PRICE;
      const tax = gstSplit(subtotal);
      const partialPayment = {
        WALLET: "LOCKED",
        ONLINE_PG: "PARTIALLY_REFUNDED",
        PAID_OFFLINE: "PARTIALLY_REFUNDED",
        COD: "PENDING_COD",
      }[mode];
      expect(await orderState(orderId)).toEqual({
        status: "CONFIRMED",
        payment: partialPayment,
        subtotal,
        fee,
        exempt: fee,
        ...tax,
        total: subtotal + fee,
        locked: mode === "WALLET" ? subtotal + fee : 0,
      });
      expect(await itemState(orderId)).toEqual({
        net: quantity - 1,
        exempt: 0,
        ...tax,
        line: subtotal,
      });

      const total = await markOos(orderId, variantId, quantity - 1);
      expect(total).toMatchObject({
        is_total_oos: true,
        status: "CANCELLED",
        refund_paise: subtotal + fee,
      });
      const zero = { subtotal: 0, fee: 0, exempt: 0, taxable: 0, cgst: 0, sgst: 0, total: 0 };
      expect(await orderState(orderId)).toEqual({
        status: "CANCELLED",
        payment: mode === "COD" ? "FAILED" : "REFUNDED",
        ...zero,
        locked: 0,
      });
      expect(await itemState(orderId)).toEqual({
        net: 0,
        exempt: 0,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        line: 0,
      });
      expect(await stockOf(variantId)).toBe(stock);

      const refundType = mode === "WALLET" ? "RELEASE" : "REFUND_CREDIT";
      const refunds: [string, number][] = [
        [refundType, PRICE],
        [refundType, subtotal + fee],
      ];
      expect(await ledger(customer.userId)).toEqual(
        mode === "COD"
          ? []
          : expectedLedger(...refunds, ...(mode === "WALLET" ? [["LOCK", original] as [string, number]] : [])),
      );
      expect(await wallet(customer.userId)).toEqual({
        available:
          mode === "ONLINE_PG" || mode === "PAID_OFFLINE" ? START_BALANCE + original : START_BALANCE,
        locked: 0,
      });
    }
  });

  it.each(MODES)("2b. cancels pre-dispatch and restores stock exactly once (%s)", async (mode) => {
    const variantId = await createVariant(10);

    for (const state of ["CONFIRMED", "ASSIGNED"] as const) {
      const customer = await createCustomer();
      const before = await stockOf(variantId);
      const orderId = await placeOrder(customer, variantId, 2, mode);
      if (state === "ASSIGNED") await assign(orderId);
      expect(await stockOf(variantId)).toBe(before - 2);
      const total = await orderTotal(orderId);
      const key = `suite4-cancel-${randomUUID()}`;

      const res = await cancel(orderId, key);
      expect(res).toMatchObject({
        status: "CANCELLED",
        stock_restored: true,
        refund_paise: mode === "COD" ? 0 : total,
        payment_status: mode === "COD" ? "FAILED" : "REFUNDED",
      });
      expect(await cancel(orderId, key)).toMatchObject({ idempotent_replay: true });
      await expect(cancel(orderId, `${key}-again`)).rejects.toThrow(/^VALIDATION_ERROR/);
      expect(await stockOf(variantId)).toBe(before);

      const credited = mode === "ONLINE_PG" || mode === "PAID_OFFLINE";
      expect(await wallet(customer.userId)).toEqual({
        available: START_BALANCE + (credited ? total : 0),
        locked: 0,
      });
      const entries: [string, number][] =
        mode === "WALLET"
          ? [
              ["LOCK", total],
              ["RELEASE", total],
            ]
          : mode === "COD"
            ? []
            : [["REFUND_CREDIT", total]];
      expect(await ledger(customer.userId)).toEqual(expectedLedger(...entries));
    }

    // An order whose stock was already restored is never restored again.
    const customer = await createCustomer();
    const orderId = await placeOrder(customer, variantId, 1, mode);
    await pool.query("UPDATE public.orders SET stock_restored_at = NOW() WHERE id = $1", [orderId]);
    const stock = await stockOf(variantId);
    expect(await cancel(orderId, `suite4-guard-${randomUUID()}`)).toMatchObject({
      status: "CANCELLED",
      stock_restored: false,
    });
    expect(await stockOf(variantId)).toBe(stock);
  });

  it("2c. rejects cancellation once an order is dispatched or delivered", async () => {
    const variantId = await createVariant(5);
    const customer = await createCustomer();
    const orderId = await placeOrder(customer, variantId, 1, "WALLET");
    await dispatch(orderId);
    await expect(cancel(orderId, randomUUID())).rejects.toThrow(/^VALIDATION_ERROR/);
    await complete(orderId);
    await expect(cancel(orderId, randomUUID())).rejects.toThrow(/^ALREADY_DELIVERED/);
    expect(await stockOf(variantId)).toBe(4);
  });

  it.each(MODES)("3a. refunds 100% on a company-fault failure (%s)", async (mode) => {
    const variantId = await createVariant();
    const customer = await createCustomer();
    const orderId = await placeOrder(customer, variantId, 1, mode);
    const total = await orderTotal(orderId);
    await dispatch(orderId);

    expect(await fail(orderId, "COMPANY")).toMatchObject({
      status: "FAILED_UNDELIVERED",
      payment_status: mode === "COD" ? "FAILED" : "REFUNDED",
      refund_paise: mode === "COD" ? 0 : total,
    });
    const credited = mode === "ONLINE_PG" || mode === "PAID_OFFLINE";
    expect(await wallet(customer.userId)).toEqual({
      available: START_BALANCE + (credited ? total : 0),
      locked: 0,
    });
    const entries: [string, number][] =
      mode === "WALLET"
        ? [
            ["LOCK", total],
            ["RELEASE", total],
          ]
        : mode === "COD"
          ? []
          : [["REFUND_CREDIT", total]];
    expect(await ledger(customer.userId)).toEqual(expectedLedger(...entries));
  });

  it("3b. fails a customer-fault COD order outright with no wallet change", async () => {
    const variantId = await createVariant();
    const customer = await createCustomer();
    const orderId = await placeOrder(customer, variantId, 1, "COD");
    await dispatch(orderId);

    expect(await fail(orderId, "CUSTOMER")).toMatchObject({
      status: "FAILED_UNDELIVERED",
      payment_status: "FAILED",
      refund_paise: 0,
    });
    expect(await wallet(customer.userId)).toEqual({ available: START_BALANCE, locked: 0 });
    expect(await ledger(customer.userId)).toEqual([]);
  });

  it.each(PREPAID.flatMap((mode) => [0, 50, 100].map((percent) => ({ mode, percent }))))(
    "3c. resolves a $mode dispute deducting $percent% of the post-OOS total",
    async ({ mode, percent }) => {
      const variantId = await createVariant();
      const frozen = mode === "WALLET" ? 0 : 777;
      const customer = await createCustomer(START_BALANCE, frozen);
      const orderId = await placeOrder(customer, variantId, 3, mode);
      const original = await orderTotal(orderId);
      await markOos(orderId, variantId, 1);
      const total = await orderTotal(orderId);
      expect(total).toBe(original - PRICE);
      await dispatch(orderId);

      expect(await fail(orderId, "CUSTOMER")).toMatchObject({
        status: "DISPUTED_HOLD",
        payment_status: "DISPUTED_HOLD",
      });

      const key = `suite4-dispute-${randomUUID()}`;
      const resolve = (deduction: number, idempotencyKey: string | null) =>
        rpc("public.rpc_resolve_dispute($1::uuid, $2::uuid, $3::bigint, 'Suite4 ruling', $4)", [
          admin,
          orderId,
          deduction,
          idempotencyKey,
        ]);
      await expect(resolve(original, key)).rejects.toThrow(/^VALIDATION_ERROR/);

      const deduction = (total * percent) / 100;
      const refund = total - deduction;
      const payment =
        percent === 0 ? "REFUNDED" : percent === 100 ? "PAID" : "PARTIALLY_REFUNDED";
      expect(await resolve(deduction, key)).toMatchObject({
        status: "FAILED_UNDELIVERED",
        payment_status: payment,
        refund_paise: refund,
      });

      const entries: [string, number][] =
        mode === "WALLET"
          ? [
              ["LOCK", original],
              ["RELEASE", PRICE],
              ["DISPUTE_DEDUCT", deduction],
              ["RELEASE", refund],
            ]
          : [
              ["REFUND_CREDIT", PRICE],
              ["REFUND_CREDIT", refund],
            ];
      const expectedRows = expectedLedger(...entries.filter(([, amount]) => amount > 0));
      const expectedWallet = {
        available:
          mode === "WALLET" ? START_BALANCE - deduction : START_BALANCE + PRICE + refund,
        locked: frozen,
      };
      const expectSettled = async () => {
        expect(await ledger(customer.userId)).toEqual(expectedRows);
        expect(await wallet(customer.userId)).toEqual(expectedWallet);
      };
      await expectSettled();
      expect(
        await one<{ resolved: boolean; deducted: number }>(
          `SELECT dispute_resolved_at IS NOT NULL AS resolved,
                  dispute_deducted_paise::int AS deducted
             FROM public.orders WHERE id = $1`,
          [orderId],
        ),
      ).toEqual({ resolved: true, deducted: deduction });

      expect(await resolve(deduction, key)).toMatchObject({ idempotent_replay: true });
      await expect(resolve(deduction, null)).rejects.toThrow(/^VALIDATION_ERROR/);
      await expectSettled();
    },
  );

  it("4. settles multi-wave shift COD on the same partner, date and slot", async () => {
    const variantId = await createVariant();
    // A dedicated rider keeps this shift free of orders left over from other cases.
    const partner = (await createUser("DELIVERY_PARTNER")).id;
    const slotId = EXPRESS_SLOT_ID;
    const sendOut = async (orderId: string) => {
      await rpc("public.rpc_assign_or_reassign_orders($1::uuid, $2::uuid, $3::jsonb)", [
        admin,
        partner,
        JSON.stringify([{ order_id: orderId }]),
      ]);
    };
    const start = (orderId: string) =>
      pool.query(
        `UPDATE public.orders SET status = 'OUT_FOR_DELIVERY', pod_storage_path = $2,
                pod_uploaded_at = NOW() WHERE id = $1`,
        [orderId, `suite4/${orderId}`],
      );
    const deliver = (orderId: string) => rpc(COMPLETE, [partner, orderId]);
    const settleShift = (collected: number, note: string | null) =>
      rpc("public.rpc_settle_shift_cod($1::uuid, $2::uuid, $3::date, $4::uuid, $5::bigint, $6)", [
        admin,
        partner,
        tomorrow,
        slotId,
        collected,
        note,
      ]);
    const settlementOf = async (orderId: string) =>
      (
        await one<{ id: string | null }>(
          "SELECT cod_settlement_id AS id FROM public.orders WHERE id = $1",
          [orderId],
        )
      ).id;

    const first = await placeOrder(await createCustomer(), variantId, 1, "COD", slotId);
    const second = await placeOrder(await createCustomer(), variantId, 2, "COD", slotId);
    await sendOut(first);
    await sendOut(second);
    await start(first);
    await deliver(first);

    // second is ASSIGNED, then OUT_FOR_DELIVERY
    await expect(settleShift(0, "early")).rejects.toThrow(/^OPEN_SHIFT_ORDERS/);
    await start(second);
    await expect(settleShift(0, "early")).rejects.toThrow(/^OPEN_SHIFT_ORDERS/);
    await deliver(second);

    const waveOne = (await orderTotal(first)) + (await orderTotal(second));
    const reconciled = await settleShift(waveOne, null);
    expect(reconciled).toMatchObject({
      status: "RECONCILED",
      calculated_cod_paise: waveOne,
      settled_order_count: 2,
    });
    expect(await settlementOf(first)).toBe(reconciled.settlement_id);
    expect(await settlementOf(second)).toBe(reconciled.settlement_id);

    const third = await manualOrder(await createCustomer(), variantId, 1, "COD", slotId);
    await sendOut(third);
    await start(third);
    await deliver(third);
    const waveTwo = await orderTotal(third);

    await expect(settleShift(waveTwo - 500, null)).rejects.toThrow(/^VALIDATION_ERROR/);
    const shortfall = await settleShift(waveTwo - 500, "Rider short by Rs 5");
    expect(shortfall).toMatchObject({
      status: "SHORTFALL",
      calculated_cod_paise: waveTwo,
      settled_order_count: 1,
    });
    expect(await settlementOf(third)).toBe(shortfall.settlement_id);
    expect(await settlementOf(first)).toBe(reconciled.settlement_id);
    expect(
      await rows(
        `SELECT status FROM public.shift_cod_settlements
          WHERE partner_id = $1 AND shift_date = $2::date AND slot_id = $3 ORDER BY status`,
        [partner, tomorrow, slotId],
      ),
    ).toEqual([{ status: "RECONCILED" }, { status: "SHORTFALL" }]);
  });

  it("5a. stamps sequential invoices and settles each payment mode on delivery", async () => {
    const variantId = await createVariant();
    const prepaid = await createCustomer();
    const cash = await createCustomer();
    const walletOrder = await placeOrder(prepaid, variantId, 1, "WALLET");
    const codOrder = await placeOrder(cash, variantId, 1, "COD");
    await dispatch(walletOrder);
    await dispatch(codOrder);

    // One transaction holds the counter row lock, so parallel suites cannot interleave.
    const [a, b] = await withServiceRoleCommit(pool, async (client) => [
      await call(client, COMPLETE, [rider, walletOrder]),
      await call(client, COMPLETE, [rider, codOrder]),
    ]);

    const parse = (invoice: string | undefined) => {
      const match = /^EG\/(\d{4})\/(\d{5})$/.exec(invoice ?? "");
      expect(match).not.toBeNull();
      return { fy: match?.[1], seq: Number(match?.[2]) };
    };
    const firstInvoice = parse(a?.invoice_number);
    const secondInvoice = parse(b?.invoice_number);
    expect(secondInvoice).toEqual({ fy: firstInvoice.fy, seq: firstInvoice.seq + 1 });

    const latest = await one<{ id: number }>(
      "SELECT id::int AS id FROM public.store_legal_profiles ORDER BY effective_from DESC, id DESC LIMIT 1",
    );
    for (const [orderId, result, payment] of [
      [walletOrder, a, "PAID"],
      [codOrder, b, "PAID_COD"],
    ] as const) {
      expect(
        await one(
          `SELECT status::text AS status, payment_status::text AS payment, invoice_number AS invoice,
                  store_legal_profile_id::int AS profile, delivered_at IS NOT NULL AS delivered
             FROM public.orders WHERE id = $1`,
          [orderId],
        ),
      ).toEqual({
        status: "DELIVERED",
        payment,
        invoice: result?.invoice_number,
        profile: latest.id,
        delivered: true,
      });
      expect(await complete(orderId)).toMatchObject({
        idempotent_replay: true,
        invoice_number: result?.invoice_number,
      });
    }

    const total = await orderTotal(walletOrder);
    expect(await ledger(prepaid.userId)).toEqual(
      expectedLedger(["LOCK", total], ["SETTLE_DEBIT", total]),
    );
    expect(await wallet(prepaid.userId)).toEqual({ available: START_BALANCE - total, locked: 0 });
    expect(await ledger(cash.userId)).toEqual([]);
  });

  it("5b. rolls the FY over at April 1 IST with a fresh counter row", async () => {
    const variantId = await createVariant();
    const orders: string[] = [];
    for (let i = 0; i < 3; i++) {
      const orderId = await placeOrder(await createCustomer(), variantId, 1, "COD");
      await dispatch(orderId);
      orders.push(orderId);
    }

    const client = await pool.connect();
    try {
      // Everything below is rolled back: the clock patch, legal profile and counters.
      await client.query("BEGIN");
      const source = (
        await client.query<{ def: string }>(
          "SELECT pg_get_functiondef('public.rpc_complete_order_delivery(uuid,uuid)'::regprocedure) AS def",
        )
      ).rows[0]?.def as string;
      const patched = source.replace(
        "v_delivered_at := NOW();",
        "v_delivered_at := pg_catalog.current_setting('suite4.delivered_at')::timestamptz;",
      );
      expect(patched).not.toBe(source);
      await client.query(patched);
      const profile = (
        await client.query<{ id: number }>(
          `INSERT INTO public.store_legal_profiles
             (legal_name, trade_name, gstin, fssai_number, address_text, effective_from)
           VALUES ('Suite4', 'Suite4', '36XXXXX0000X1ZX', '00000000000000', 'Suite4',
                   NOW() + INTERVAL '1 second')
           RETURNING id::int AS id`,
        )
      ).rows[0]?.id;
      await client.query("SET LOCAL ROLE service_role");

      const fys = ["3031", "3132"];
      const counters = async () =>
        (
          await client.query(
            `SELECT fy_code, last_number FROM public.invoice_counters
              WHERE fy_code = ANY($1::text[]) ORDER BY fy_code`,
            [fys],
          )
        ).rows;
      expect(await counters()).toEqual([]);

      const deliverAt = async (orderId: string | undefined, at: string) => {
        await client.query("SELECT set_config('suite4.delivered_at', $1, true)", [at]);
        return call(client, COMPLETE, [rider, orderId]);
      };
      // 18:30 UTC on March 31 is already April 1 in IST.
      expect(await deliverAt(orders[0], "2031-03-31T18:29:59Z")).toMatchObject({
        invoice_number: "EG/3031/00001",
        store_legal_profile_id: profile,
      });
      expect((await deliverAt(orders[1], "2031-03-31T18:30:00Z")).invoice_number).toBe(
        "EG/3132/00001",
      );
      expect((await deliverAt(orders[2], "2031-04-01T12:00:00Z")).invoice_number).toBe(
        "EG/3132/00002",
      );
      expect(await counters()).toEqual([
        { fy_code: "3031", last_number: 1 },
        { fy_code: "3132", last_number: 2 },
      ]);
    } finally {
      try {
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    }
  });

  it("6a. confirms a PG order once and credits a duplicate capture once", async () => {
    const variantId = await createVariant();
    const customer = await createCustomer(0);
    const orderId = await checkout(customer, variantId, 1, "ONLINE_PG");
    const total = await orderTotal(orderId);
    const paymentId = `pay_${randomUUID()}`;

    expect((await confirmPg("ORDER", orderId, paymentId, total)).action).toBe("ORDER_CONFIRMED");
    for (let i = 0; i < 3; i++) {
      expect((await confirmPg("ORDER", orderId, paymentId, total)).action).toBe("IDEMPOTENT_REPLAY");
    }
    expect(await orderState(orderId)).toMatchObject({ status: "CONFIRMED", payment: "PAID" });
    expect(await ledger(customer.userId)).toEqual([]);

    const duplicateId = `pay_${randomUUID()}`;
    expect(await confirmPg("ORDER", orderId, duplicateId, total)).toMatchObject({
      action: "LATE_OR_DUPLICATE_WALLET_CREDITED",
      alert_sentry: true,
    });
    expect((await confirmPg("ORDER", orderId, duplicateId, total)).action).toBe("IDEMPOTENT_REPLAY");
    expect(await wallet(customer.userId)).toEqual({ available: total, locked: 0 });
    expect(await ledger(customer.userId)).toEqual(expectedLedger(["REFUND_CREDIT", total]));
  });

  it("6b. completes a wallet top-up and credits it once across replays", async () => {
    const customer = await createCustomer(0);
    const topup = await one<{ id: string }>(
      `INSERT INTO public.wallet_topups (user_id, amount_paise, idempotency_key, expires_at)
       VALUES ($1, 25000, $2, NOW() + INTERVAL '15 minutes') RETURNING id`,
      [customer.userId, `suite4-topup-${randomUUID()}`],
    );
    const paymentId = `pay_${randomUUID()}`;
    const confirm = () => confirmPg("WALLET_TOPUP", topup.id, paymentId, 25_000);

    expect((await confirm()).action).toBe("WALLET_TOPUP_COMPLETED");
    for (let i = 0; i < 3; i++) expect((await confirm()).action).toBe("IDEMPOTENT_REPLAY");
    expect(await one("SELECT status FROM public.wallet_topups WHERE id = $1", [topup.id])).toEqual({
      status: "COMPLETED",
    });
    expect(await wallet(customer.userId)).toEqual({ available: 25_000, locked: 0 });
    expect(await ledger(customer.userId)).toEqual(expectedLedger(["TOPUP", 25_000]));
  });

  it("6c. never credits a late capture for an anonymized customer", async () => {
    const variantId = await createVariant();
    const customer = await createCustomer(0);
    const orderId = await checkout(customer, variantId, 1, "ONLINE_PG");
    const total = await orderTotal(orderId);
    await pool.query(
      "UPDATE public.orders SET status = 'EXPIRED', payment_status = 'FAILED' WHERE id = $1",
      [orderId],
    );
    await pool.query("UPDATE public.users SET deletion_requested_at = NOW() WHERE id = $1", [
      customer.userId,
    ]);
    await rpc("public.rpc_approve_account_deletion($1::uuid, $2::uuid)", [admin, customer.userId]);

    expect(await confirmPg("ORDER", orderId, `pay_${randomUUID()}`, total)).toMatchObject({
      action: "ORPHANED_PAYMENT_DELETED_USER",
      alert_sentry: true,
    });
    expect(
      await rows(
        `SELECT actor_role FROM public.security_audit_logs
          WHERE action = 'ORPHANED_PAYMENT_DELETED_USER' AND target_id = $1`,
        [orderId],
      ),
    ).toEqual([{ actor_role: "SYSTEM_WEBHOOK" }]);
    expect(await wallet(customer.userId)).toEqual({ available: 0, locked: 0 });
    expect(await ledger(customer.userId)).toEqual([]);
  });

  it("7. enforces deletion blockers, scrubs PII and re-applies the COD block", async () => {
    const variantId = await createVariant();
    const customer = await createCustomer(0);
    const { userId, addressId, phone } = customer;
    const restrictionHash = randomBytes(32).toString("hex");
    restrictionHashes.push(restrictionHash);
    const approve = () =>
      rpc("public.rpc_approve_account_deletion($1::uuid, $2::uuid, $3)", [
        admin,
        userId,
        restrictionHash,
      ]);

    const orderId = await placeOrder(customer, variantId, 1, "COD");
    await pool.query("UPDATE public.orders SET status = 'DELIVERED' WHERE id = $1", [orderId]);
    await pool.query(
      `UPDATE public.users
          SET cod_blocked = true, deletion_requested_at = NOW(), subscription_address_id = $2
        WHERE id = $1`,
      [userId, addressId],
    );
    await pool.query(
      `INSERT INTO public.subscriptions
         (user_id, parent_product_id, variant_id, frequency, quantity, start_date)
       VALUES ($1, $2, $3, 'DAILY', 1, $4::date + 30)`,
      [userId, PARENT_PRODUCT_ID, variantId, tomorrow],
    );
    await pool.query(
      `INSERT INTO public.user_sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 day')`,
      [userId, randomBytes(32).toString("hex")],
    );
    await pool.query(
      `INSERT INTO public.notification_outbox
         (user_id, phone, category, template_name, template_vars, idempotency_key)
       VALUES ($1, $2, 'TRANSACTIONAL', 'suite4', '{"name": "Suite4"}', $3)`,
      [userId, phone, `suite4-outbox-${randomUUID()}`],
    );

    // Each blocker is raised on its own, asserted, then cleared.
    const setBalance = (available: number) =>
      pool.query("UPDATE public.wallets SET available_balance_paise = $2 WHERE user_id = $1", [
        userId,
        available,
      ]);
    await setBalance(100);
    await expect(approve()).rejects.toThrow(/^BLOCKED_NONZERO_WALLET/);
    await setBalance(0);

    for (const status of ["CONFIRMED", "DISPUTED_HOLD"]) {
      await pool.query("UPDATE public.orders SET status = $2::public.order_status_enum WHERE id = $1", [
        orderId,
        status,
      ]);
      await expect(approve()).rejects.toThrow(/^BLOCKED_OPEN_ORDERS/);
    }
    await pool.query("UPDATE public.orders SET status = 'DELIVERED' WHERE id = $1", [orderId]);

    await pool.query(
      `INSERT INTO public.wallet_topups (user_id, amount_paise, idempotency_key, expires_at)
       VALUES ($1, 5000, $2, NOW() + INTERVAL '15 minutes')`,
      [userId, `suite4-topup-${randomUUID()}`],
    );
    await expect(approve()).rejects.toThrow(/^BLOCKED_PENDING_TOPUPS/);
    await pool.query("UPDATE public.wallet_topups SET status = 'FAILED' WHERE user_id = $1", [userId]);

    await pool.query(
      `INSERT INTO public.grievances
         (reference_number, user_id, order_id, issue_category, customer_note, recorded_copy_snapshot)
       VALUES ($1, $2, $3, 'DELIVERY', 'Call me on my number', '{"flat": "404"}')`,
      [`GRV-99L${randomInt(100_000_000, 1_000_000_000)}`, userId, orderId],
    );
    await expect(approve()).rejects.toThrow(/^BLOCKED_OPEN_GRIEVANCES/);
    await pool.query(
      "UPDATE public.grievances SET status = 'RESOLVED', resolved_at = NOW() WHERE user_id = $1",
      [userId],
    );

    expect((await approve()).ok).toBe(true);

    expect(
      await one(
        `SELECT phone ~ '^DEL_[0-9a-f]{16}$' AS anonymized, subscription_address_id AS address,
                anonymized_at IS NOT NULL AS stamped
           FROM public.users WHERE id = $1`,
        [userId],
      ),
    ).toEqual({ anonymized: true, address: null, stamped: true });
    expect(
      await one("SELECT status::text AS status FROM public.subscriptions WHERE user_id = $1", [userId]),
    ).toEqual({ status: "CANCELLED" });
    expect(
      await one(
        "SELECT revoked_at IS NOT NULL AS revoked FROM public.user_sessions WHERE user_id = $1",
        [userId],
      ),
    ).toEqual({ revoked: true });
    expect(await rows("SELECT id FROM public.addresses WHERE user_id = $1", [userId])).toEqual([]);
    expect(
      await one("SELECT phone, template_vars FROM public.notification_outbox WHERE user_id = $1", [
        userId,
      ]),
    ).toEqual({ phone: "REDACTED", template_vars: {} });
    expect(
      await one(
        "SELECT customer_note, recorded_copy_snapshot FROM public.grievances WHERE user_id = $1",
        [userId],
      ),
    ).toEqual({ customer_note: "REDACTED", recorded_copy_snapshot: {} });
    expect(
      await one("SELECT address_snapshot AS snapshot FROM public.orders WHERE id = $1", [orderId]),
    ).toEqual({
      snapshot: { city: "Hyderabad", pincode: "500010", state: "Telangana", state_code: "36" },
    });
    expect(
      await one("SELECT cod_blocked FROM public.phone_restriction_hashes WHERE phone_hash = $1", [
        restrictionHash,
      ]),
    ).toEqual({ cod_blocked: true });

    const otpHash = randomBytes(32).toString("hex");
    const challenge = await one<{ id: string }>(
      `INSERT INTO public.otp_challenges (phone, otp_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes') RETURNING id`,
      [phone, otpHash],
    );
    const signup = await rpc("public.rpc_verify_otp_challenge($1::uuid, $2, $3, $4, $5)", [
      challenge.id,
      phone,
      otpHash,
      restrictionHash,
      randomBytes(32).toString("hex"),
    ]);
    expect(signup.ok).toBe(true);
    const newUserId = signup.user_id as string;
    userIds.push(newUserId);
    expect(newUserId).not.toBe(userId);
    expect(await one("SELECT phone, cod_blocked FROM public.users WHERE id = $1", [newUserId])).toEqual({
      phone,
      cod_blocked: true,
    });
  });

  it("8. completes a PIN login: 12h session, lockout reset, consumed gate, audit", async () => {
    const staff = (await createUser("DELIVERY_PARTNER")).id;
    await pool.query(
      `UPDATE public.users
          SET pin_failed_attempts = 4, pin_locked_until = NOW() - INTERVAL '1 minute'
        WHERE id = $1`,
      [staff],
    );
    const nonceHash = randomBytes(32).toString("hex");
    const tokenHash = randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO public.pin_gate_challenges (user_id, nonce_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [staff, nonceHash],
    );
    const login = (token: string) =>
      rpc("public.rpc_complete_pin_login($1, $2, '127.0.0.1')", [nonceHash, token]);

    expect(await login(tokenHash)).toMatchObject({
      ok: true,
      user_id: staff,
      role: "DELIVERY_PARTNER",
    });
    expect(
      await one(
        `SELECT token_hash, EXTRACT(EPOCH FROM expires_at - last_seen_at)::int AS ttl
           FROM public.user_sessions WHERE user_id = $1`,
        [staff],
      ),
    ).toEqual({ token_hash: tokenHash, ttl: 12 * 60 * 60 });
    expect(
      await one(
        `SELECT pin_failed_attempts::int AS attempts, pin_locked_until AS locked
           FROM public.users WHERE id = $1`,
        [staff],
      ),
    ).toEqual({ attempts: 0, locked: null });
    expect(
      await one(
        `SELECT consumed_at IS NOT NULL AS consumed
           FROM public.pin_gate_challenges WHERE user_id = $1`,
        [staff],
      ),
    ).toEqual({ consumed: true });
    expect(
      await one("SELECT action FROM public.security_audit_logs WHERE actor_user_id = $1", [staff]),
    ).toEqual({ action: "STAFF_PIN_LOGIN_SUCCESS" });

    // The consumed gate cannot mint a second session.
    expect(await login(randomBytes(32).toString("hex"))).toMatchObject({ ok: false });
    expect(await rows("SELECT id FROM public.user_sessions WHERE user_id = $1", [staff])).toHaveLength(
      1,
    );
  });

  it("9. pauses, resumes and cancels a subscription with orphaned add-ons", async () => {
    const variantId = await createVariant();
    const addonId = await createVariant();
    const { userId, subId } = await createSubscriber(variantId);
    await override(userId, 1, "SKIP", subId, null, 0);
    await override(userId, 2, "QTY_CHANGE", subId, null, 3);
    await override(userId, 3, "ONE_TIME_ADDON", null, addonId, 1);
    const change = (action: "PAUSE" | "RESUME" | "CANCEL", orphan: string | null = null) =>
      rpc("public.rpc_pause_or_cancel_subscription($1::uuid, $2::uuid, $3, $4)", [
        userId,
        subId,
        action,
        orphan,
      ]);

    await expect(change("PAUSE")).rejects.toThrow(/^ORPHAN_ADDON_ACTION_REQUIRED/);
    expect(await subscriptionState(subId)).toMatchObject({ status: "ACTIVE" });
    expect(await overridesOf(userId)).toHaveLength(3);

    expect(await change("PAUSE", "KEEP_ONE_TIME")).toMatchObject({
      status: "PAUSED",
      deleted_sub_overrides: 2,
      affected_orphan_addons: 1,
    });
    expect(await subscriptionState(subId)).toMatchObject({ status: "PAUSED" });
    expect(await overridesOf(userId)).toEqual([
      { type: "ONE_TIME_ADDON", tier: "ONE_TIME", variant: addonId },
    ]);

    expect(await change("RESUME")).toMatchObject({ status: "ACTIVE" });
    expect(await subscriptionState(subId)).toMatchObject({ status: "ACTIVE" });

    expect(await change("CANCEL", "CANCEL")).toMatchObject({
      status: "CANCELLED",
      affected_orphan_addons: 1,
    });
    expect(await subscriptionState(subId)).toMatchObject({ status: "CANCELLED" });
    expect(await overridesOf(userId)).toEqual([]);
  });

  it("10. moves the subscription address only to a serviceable flat", async () => {
    const { userId } = await createSubscriber(await createVariant());
    const addAddress = async (serviceable: boolean) =>
      (
        await one<{ id: string }>(
          `INSERT INTO public.addresses
             (user_id, recipient_name, flat_floor, building_street, pincode, lat, lng,
              distance_km, is_serviceable)
           VALUES ($1, 'Suite4 Test', 'Flat 505', 'Other Street', '500010', 17.516, 78.495, 2.5, $2)
           RETURNING id`,
          [userId, serviceable],
        )
      ).id;
    const second = await addAddress(true);
    const outside = await addAddress(false);
    const move = (addressId: string) =>
      rpc("public.rpc_update_subscription_address($1::uuid, $2::uuid)", [userId, addressId]);
    const current = () =>
      one("SELECT subscription_address_id AS id FROM public.users WHERE id = $1", [userId]);

    expect(await move(second)).toMatchObject({ ok: true, subscription_address_id: second });
    expect(await current()).toEqual({ id: second });
    await expect(move(outside)).rejects.toThrow(/^OUT_OF_SERVICE_AREA/);
    expect(await current()).toEqual({ id: second });
  });

  it("11. adjusts a wallet once per key and never debits locked funds", async () => {
    const { userId } = await createCustomer(1_000, 500);
    const adjust = (direction: "CREDIT" | "DEBIT", amount: number, key: string) =>
      rpc(
        `public.rpc_admin_adjust_wallet($1::uuid, $2::uuid, $3, $4::bigint, 'Suite4 adjust', $5)`,
        [admin, userId, direction, amount, key],
      );
    const creditKey = `suite4-credit-${randomUUID()}`;

    expect(await adjust("CREDIT", 2_000, creditKey)).toMatchObject({ idempotent_replay: false });
    expect(await adjust("DEBIT", 500, `suite4-debit-${randomUUID()}`)).toMatchObject({
      idempotent_replay: false,
    });
    expect(await adjust("CREDIT", 2_000, creditKey)).toMatchObject({ idempotent_replay: true });
    expect(await wallet(userId)).toEqual({ available: 2_500, locked: 500 });

    // 2,600 is covered by available + locked (3,000) but not by available alone.
    await expect(adjust("DEBIT", 2_600, `suite4-over-${randomUUID()}`)).rejects.toThrow(
      /^INSUFFICIENT_WALLET_BALANCE/,
    );
    expect(await wallet(userId)).toEqual({ available: 2_500, locked: 500 });
    expect(await ledger(userId)).toEqual(
      expectedLedger(["ADMIN_CREDIT", 2_000], ["ADMIN_DEBIT", 500]),
    );
    expect(
      await rows(
        `SELECT action FROM public.security_audit_logs
          WHERE actor_user_id = $1 AND target_id = $2 ORDER BY action`,
        [admin, userId],
      ),
    ).toEqual([{ action: "WALLET_ADMIN_CREDIT" }, { action: "WALLET_ADMIN_DEBIT" }]);
  });

  it("12. archives a subscribed variant only with a clean migration", async () => {
    const source = await createVariant();
    const target = await createVariant();
    const subscriber = await createSubscriber(source);
    const addonBuyer = await createSubscriber(await createVariant());
    await override(subscriber.userId, 1, "SKIP", subscriber.subId, null, 0);
    await override(subscriber.userId, 2, "QTY_CHANGE", subscriber.subId, null, 2);
    await override(addonBuyer.userId, 1, "ONE_TIME_ADDON", null, source, 1);
    const archive = (migrateTo: string | null) =>
      rpc("public.rpc_archive_variant_with_migration($1::uuid, $2::uuid, $3::uuid)", [
        admin,
        source,
        migrateTo,
      ]);
    const isArchived = () =>
      one("SELECT is_archived FROM public.product_variants WHERE id = $1", [source]);

    await expect(archive(null)).rejects.toThrow(/^MIGRATION_REQUIRED/);
    expect(await isArchived()).toEqual({ is_archived: false });

    expect(await archive(target)).toMatchObject({
      ok: true,
      migrated_subscriptions: 1,
      migrated_overrides: 3,
    });
    expect(await isArchived()).toEqual({ is_archived: true });
    expect(await subscriptionState(subscriber.subId)).toEqual({
      status: "ACTIVE",
      variant: target,
    });
    expect((await overridesOf(subscriber.userId)).map((o) => o.variant)).toEqual([target, target]);
    expect((await overridesOf(addonBuyer.userId)).map((o) => o.variant)).toEqual([target]);
  });

  it("13. fans out a campaign, sending WhatsApp only to opted-in live customers", async () => {
    // The variant filter keeps the audience to this test's own subscribers.
    const variantId = await createVariant();
    const optedIn = (await createSubscriber(variantId)).userId;
    const optedOut = (await createSubscriber(variantId)).userId;
    const anonymized = (await createSubscriber(variantId)).userId;
    await pool.query(
      "UPDATE public.users SET marketing_whatsapp_opt_in = true WHERE id = ANY($1::uuid[])",
      [[optedIn, anonymized]],
    );
    await pool.query("UPDATE public.users SET anonymized_at = NOW() WHERE id = $1", [anonymized]);
    const campaign = await one<{ id: string }>(
      `INSERT INTO public.notification_campaigns
         (name, channel, template_name, message_body, filter_json, schedule_type, created_by)
       VALUES ('Suite4 Campaign', 'BOTH', 'suite4_template', 'Suite4 body', $1::jsonb,
               'INSTANT', $2)
       RETURNING id`,
      [JSON.stringify({ variant_id: variantId }), admin],
    );
    const fanout = () =>
      rpc("public.rpc_fanout_campaign($1::uuid, $2::uuid)", [campaign.id, admin]);

    expect(await fanout()).toMatchObject({
      already_ran_today: false,
      in_app_inserted: 2,
      outbox_inserted: 1,
    });
    const audience = [optedIn, optedOut, anonymized];
    const inApp = await rows<{ user_id: string }>(
      "SELECT user_id FROM public.user_notifications WHERE user_id = ANY($1::uuid[])",
      [audience],
    );
    expect(inApp.map((r) => r.user_id).sort()).toEqual([optedIn, optedOut].sort());
    expect(
      await rows(
        "SELECT user_id FROM public.notification_outbox WHERE user_id = ANY($1::uuid[])",
        [audience],
      ),
    ).toEqual([{ user_id: optedIn }]);
    expect(
      await one(
        `SELECT last_run_ist_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS stamped,
                is_enabled
           FROM public.notification_campaigns WHERE id = $1`,
        [campaign.id],
      ),
    ).toEqual({ stamped: true, is_enabled: false });
    expect(await fanout()).toMatchObject({ already_ran_today: true, outbox_inserted: 0 });
  });
});
