import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPgPool, withServiceRoleCommit } from "./helpers";

const PARENT_PRODUCT_ID = "30000000-0000-4000-8000-000000000001";
const AFTERNOON_SLOT_ID = "10000000-0000-4000-8000-000000000002";

// Sorts below Suite 2's cutoff cursor, so its global cutoff batch never touches these users.
const USER_PREFIX = "dddddddd-dddd-4ddd-bddd-";
// Sorts above seeded ids, so "first row by id" queries keep resolving to seeded rows.
const CATALOG_PREFIX = "eeeeeeee-eeee-4eee-beee-";
const PRICE = 10_000;

// Far-future windows isolate these tests from every other suite's real-time orders.
const PACK_DATE = "2091-03-03";

type Role = "CUSTOMER" | "DELIVERY_PARTNER" | "OPERATIONS_STAFF" | "SUPER_ADMIN";

interface Customer {
  userId: string;
  phone: string;
}

const userIds: string[] = [];
const variantIds: string[] = [];
const phones: string[] = [];

let pool: Pool;
let admin: string;
let ops: string;
let tomorrow: string;

async function rows<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(sql, params)).rows;
}

async function one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await rows<T>(sql, params);
  expect(result).toHaveLength(1);
  return result[0] as T;
}

async function rpc<T = Record<string, unknown>>(expression: string, params: unknown[]): Promise<T> {
  return withServiceRoleCommit(pool, async (client: PoolClient) => {
    const res = await client.query<{ r: T }>(`SELECT ${expression} AS r`, params);
    return (res.rows[0] as { r: T }).r;
  });
}

const randomPhone = () => `+917${randomInt(0, 1_000_000_000).toString().padStart(9, "0")}`;
const prefixedId = (prefix: string) => `${prefix}${randomBytes(6).toString("hex")}`;

async function createUser(role: Role): Promise<{ id: string; phone: string }> {
  const id = prefixedId(USER_PREFIX);
  const phone = randomPhone();
  await pool.query(
    `INSERT INTO public.users (id, phone, full_name, role, pin_encrypted)
     VALUES ($1, $2, 'Suite4M Test', $3::public.user_role_enum, $4)`,
    [id, phone, role, role === "CUSTOMER" ? null : "v1:test-iv:test-ciphertext"],
  );
  userIds.push(id);
  phones.push(phone);
  return { id, phone };
}

async function createCustomer(): Promise<Customer> {
  const { id: userId, phone } = await createUser("CUSTOMER");
  await pool.query(`INSERT INTO public.wallets (user_id) VALUES ($1)`, [userId]);
  return { userId, phone };
}

async function createVariant(): Promise<string> {
  const id = prefixedId(CATALOG_PREFIX);
  await pool.query(
    `INSERT INTO public.product_variants
       (id, parent_product_id, label, net_quantity, mrp_paise, one_time_price_paise,
        subscription_price_paise, one_time_stock_count, gst_rate_bps)
     VALUES ($1, $2, 'Suite4M Pack', '6 Units', 12000, $3, 9000, NULL, 0)`,
    [id, PARENT_PRODUCT_ID, PRICE],
  );
  variantIds.push(id);
  return id;
}

const cartOf = (lines: [string, number][]) =>
  JSON.stringify(lines.map(([variant_id, quantity]) => ({ variant_id, quantity })));

/** Creates a COD manual order for `phone`; returns the order id. */
async function manualOrder(phone: string, lines: [string, number][], actor = admin): Promise<string> {
  const res = await rpc<{ ok: boolean; order_id: string }>(
    `public.rpc_admin_create_manual_order($1::uuid, $2, 'Suite4M Test', $3::jsonb, $4::jsonb, 2.0,
       $5::uuid, $6::date, 'DOORSTEP_DROP', 'COD'::public.payment_mode_enum, $7)`,
    [
      actor,
      phone,
      cartOf(lines),
      JSON.stringify({ recipient_name: "Suite4M Test", flat_floor: "Flat 404", pincode: "500010" }),
      AFTERNOON_SLOT_ID,
      tomorrow,
      `suite4m-${randomUUID()}`,
    ],
  );
  expect(res.ok).toBe(true);
  return res.order_id;
}

async function newOrder(lines: [string, number][]): Promise<string> {
  const customer = await createCustomer();
  return manualOrder(customer.phone, lines);
}

async function markDelivered(orderId: string, deliveredAtUtc: string, invoice: string, mode = "COD") {
  await pool.query(
    `UPDATE public.orders
        SET status = 'DELIVERED', delivered_at = $2::timestamptz, invoice_number = $3,
            payment_mode = $4::public.payment_mode_enum, version = version + 1
      WHERE id = $1`,
    [orderId, deliveredAtUtc, invoice, mode],
  );
}

const versionOf = async (orderId: string) =>
  (await one<{ v: number }>("SELECT version AS v FROM public.orders WHERE id = $1", [orderId])).v;

interface Filing {
  gstr1_table_8: { exempt_total_paise: number; taxable_total_paise: number };
  gstr1_table_12: { total_packs: number; total_value_paise: number };
  gstr1_table_13: { first_invoice_number: string | null; last_invoice_number: string | null; total_issued: number };
  itr4_turnover: {
    gross_delivered_paise: number;
    digital_paise: number;
    cash_paise: number;
    cash_percentage: number;
  };
}

const filing = (from: string, to: string, mode: "GST" | "ITR4") =>
  rpc<Filing>("public.rpc_admin_filing_summary($1::date, $2::date, $3)", [from, to, mode]);

const mark = (orderId: string, variantId: string, qty: number, key: string, expected: number | null) =>
  rpc<{ ok: boolean; idempotent_replay?: boolean }>(
    "public.rpc_admin_mark_order_oos($1::uuid, $2::uuid, $3::jsonb, 'Suite4M OOS', $4, NULL, $5::int)",
    [admin, orderId, JSON.stringify([{ variant_id: variantId, oos_qty: qty }]), key, expected],
  );

const cancelOrder = (orderId: string, key: string, expected: number | null) =>
  rpc<{ ok: boolean; idempotent_replay?: boolean }>(
    "public.rpc_admin_cancel_order($1::uuid, $2::uuid, 'Suite4M cancel', false, $3, NULL, $4::int)",
    [admin, orderId, key, expected],
  );

beforeAll(async () => {
  pool = createPgPool(4);
  admin = (await createUser("SUPER_ADMIN")).id;
  ops = (await createUser("OPERATIONS_STAFF")).id;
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
           OR target_id IN (SELECT id::text FROM public.orders WHERE user_id = ANY($1::uuid[]))`,
      "DELETE FROM public.user_notifications WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.notification_outbox WHERE user_id = ANY($1::uuid[])",
      `DELETE FROM public.order_items WHERE order_id IN (${ownOrders})`,
      "DELETE FROM public.orders WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.wallets WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.addresses WHERE user_id = ANY($1::uuid[])",
      "DELETE FROM public.users WHERE id = ANY($1::uuid[])",
    ]) {
      await client.query(sql, [userIds]);
    }
    await client.query("DELETE FROM public.product_variants WHERE id = ANY($1::uuid[])", [variantIds]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
});

describe("DB Suite 4M: admin reporting & hardened ops RPCs (M4.11c)", { timeout: 120_000 }, () => {
  it("1. packing summary: net post-OOS packs + batch across CONFIRMED/ASSIGNED/OUT_FOR_DELIVERY only", async () => {
    const v1 = await createVariant();
    const confirmed = await newOrder([[v1, 4]]);
    const assigned = await newOrder([[v1, 2]]);
    const outForDelivery = await newOrder([[v1, 5]]);
    const delivered = await newOrder([[v1, 7]]);
    const cancelled = await newOrder([[v1, 9]]);

    expect((await mark(confirmed, v1, 1, `suite4m-${randomUUID()}`, null)).ok).toBe(true);
    expect((await cancelOrder(cancelled, `suite4m-${randomUUID()}`, null)).ok).toBe(true);
    await pool.query("UPDATE public.orders SET status = 'ASSIGNED' WHERE id = $1", [assigned]);
    await pool.query("UPDATE public.orders SET status = 'OUT_FOR_DELIVERY' WHERE id = $1", [outForDelivery]);
    await pool.query("UPDATE public.orders SET status = 'DELIVERED' WHERE id = $1", [delivered]);
    await pool.query("UPDATE public.orders SET delivery_date = $2::date WHERE id = ANY($1::uuid[])", [
      [confirmed, assigned, outForDelivery, delivered, cancelled],
      PACK_DATE,
    ]);

    const batch = (
      await one<{ b: string }>("SELECT batch_number AS b FROM public.parent_products WHERE id = $1", [PARENT_PRODUCT_ID])
    ).b;
    const res = await rpc<{
      order_counts: { total: number; confirmed: number; assigned: number; out_for_delivery: number };
      total_packs: number;
      items: { variant_id: string; batch_number: string; total_packs: number; unassigned_packs: number; assigned_packs: number; out_for_delivery_packs: number; order_count: number }[];
    }>("public.rpc_admin_packing_summary($1::date, $2::uuid)", [PACK_DATE, AFTERNOON_SLOT_ID]);

    expect(res.order_counts).toEqual({ total: 3, confirmed: 1, assigned: 1, out_for_delivery: 1 });
    expect(res.total_packs).toBe(3 + 2 + 5);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      variant_id: v1,
      batch_number: batch,
      total_packs: 10,
      unassigned_packs: 3,
      assigned_packs: 2,
      out_for_delivery_packs: 5,
      order_count: 3,
    });
  });

  it("2. filing summary: IST midnight, FY boundary, 92-day GST cap and ITR-4 single-FY rule", async () => {
    const v = await createVariant();
    const a = await newOrder([[v, 1]]);
    const b = await newOrder([[v, 1]]);
    // 06:00Z Mar 31 = Mar 31 IST (FY 92-93); 18:30Z Mar 31 = 00:00 Apr 1 IST (FY 93-94).
    await markDelivered(a, "2093-03-31T06:00:00Z", "EG/9293/1");
    await markDelivered(b, "2093-03-31T18:30:00Z", "EG/9394/1");

    expect((await filing("2093-03-31", "2093-03-31", "GST")).gstr1_table_13.total_issued).toBe(1);
    const apr1 = await filing("2093-04-01", "2093-04-01", "GST");
    expect(apr1.gstr1_table_13.total_issued).toBe(1);
    expect(apr1.gstr1_table_13.first_invoice_number).toBe("EG/9394/1");

    await expect(filing("2093-03-31", "2093-04-01", "ITR4")).rejects.toThrow(/single Indian Financial Year/);
    expect((await filing("2093-04-01", "2094-03-31", "ITR4")).gstr1_table_13.total_issued).toBe(1);
    expect((await filing("2092-04-01", "2093-03-31", "ITR4")).gstr1_table_13.total_issued).toBe(1);

    // 92 inclusive days allowed, 93 rejected.
    expect((await filing("2093-01-01", "2093-04-02", "GST")).gstr1_table_13.total_issued).toBe(2);
    await expect(filing("2093-01-01", "2093-04-03", "GST")).rejects.toThrow(/92 days/);
  });

  it("3. filing summary: Table 8 == Table 12 on pure-0407 orders; Table 13 numeric order; ITR-4 split", async () => {
    const v = await createVariant();
    const orderIds: string[] = [];
    for (let i = 1; i <= 10; i++) orderIds.push(await newOrder([[v, i % 3 + 1]]));
    // Deliver out of order; unpadded numbers make lexicographic sort (…/9 last) differ from numeric (…/10 last).
    const sequence = [4, 9, 1, 10, 7, 2, 8, 3, 6, 5];
    for (let i = 0; i < orderIds.length; i++) {
      const n = sequence[i] as number;
      await markDelivered(
        orderIds[i] as string,
        `2090-06-${String(15 + (i % 5)).padStart(2, "0")}T05:00:00Z`,
        `EG/9091/${n}`,
        i < 4 ? "ONLINE_PG" : "COD",
      );
    }

    const res = await filing("2090-06-15", "2090-06-30", "GST");
    const db = await one<{ total: number; exempt: number; digital: number; cash: number; packs: number }>(
      `SELECT SUM(o.total_amount_paise)::int AS total, SUM(o.exempt_total_paise)::int AS exempt,
              SUM(CASE WHEN o.payment_mode = 'ONLINE_PG' THEN o.total_amount_paise ELSE 0 END)::int AS digital,
              SUM(CASE WHEN o.payment_mode = 'COD' THEN o.total_amount_paise ELSE 0 END)::int AS cash,
              (SELECT SUM(quantity) FROM public.order_items WHERE order_id = ANY($1::uuid[]))::int AS packs
         FROM public.orders o WHERE o.id = ANY($1::uuid[])`,
      [orderIds],
    );

    expect(res.gstr1_table_8.taxable_total_paise).toBe(0);
    expect(res.gstr1_table_8.exempt_total_paise).toBe(db.exempt);
    expect(res.gstr1_table_12.total_value_paise).toBe(res.gstr1_table_8.exempt_total_paise);
    expect(res.gstr1_table_12.total_value_paise).toBe(db.total); // includes bundled delivery fees
    expect(res.gstr1_table_12.total_packs).toBe(db.packs);
    expect(res.gstr1_table_13).toMatchObject({
      first_invoice_number: "EG/9091/1",
      last_invoice_number: "EG/9091/10",
      total_issued: 10,
    });

    const itr = (await filing("2090-04-01", "2091-03-31", "ITR4")).itr4_turnover;
    expect(itr.gross_delivered_paise).toBe(db.total);
    expect(itr.digital_paise).toBe(db.digital);
    expect(itr.cash_paise).toBe(db.cash);
    expect(Number(itr.cash_percentage)).toBeCloseTo(Math.round((db.cash * 10_000) / db.total) / 100, 2);
  });

  it("4. filing summary: mixed-HSN order contributes only its 0407 line value to Table 12", async () => {
    const v1 = await createVariant();
    const v2 = await createVariant();
    const orderId = await newOrder([[v1, 2], [v2, 1]]);
    await pool.query(
      "UPDATE public.order_items SET hsn_code_snapshot = '0408' WHERE order_id = $1 AND variant_id = $2",
      [orderId, v2],
    );
    await markDelivered(orderId, "2091-01-10T05:00:00Z", "EG/9091/900");

    const line = await one<{ line: number; total: number }>(
      `SELECT (SELECT line_total_paise FROM public.order_items WHERE order_id = $1 AND variant_id = $2)::int AS line,
              total_amount_paise::int AS total
         FROM public.orders WHERE id = $1`,
      [orderId, v1],
    );
    const res = await filing("2091-01-10", "2091-01-10", "GST");
    expect(res.gstr1_table_8.exempt_total_paise).toBe(line.total);
    expect(res.gstr1_table_12.total_value_paise).toBe(line.line);
    expect(line.line).toBeLessThan(line.total);
    expect(res.gstr1_table_12.total_packs).toBe(2);
  });

  it("5. mark OOS: stale p_expected_version fails atomically; matching version increments; replay survives", async () => {
    const v = await createVariant();
    const orderId = await newOrder([[v, 3]]);
    const before = await versionOf(orderId);
    const key = `suite4m-oos-${randomUUID()}`;

    await expect(mark(orderId, v, 1, key, before + 5)).rejects.toThrow(/STALE_ORDER_VERSION/);
    expect(await versionOf(orderId)).toBe(before);
    expect(
      (await one<{ q: number }>("SELECT oos_refunded_qty AS q FROM public.order_items WHERE order_id = $1", [orderId])).q,
    ).toBe(0);

    const ok = await mark(orderId, v, 1, key, before);
    expect(ok.ok).toBe(true);
    expect(await versionOf(orderId)).toBe(before + 1);

    // Lost-response retry with the now-stale version replays cleanly instead of 409.
    const replay = await mark(orderId, v, 1, key, before);
    expect(replay.idempotent_replay).toBe(true);
    expect(await versionOf(orderId)).toBe(before + 1);
  });

  it("6. cancel: stale p_expected_version fails atomically; matching version increments; replay survives", async () => {
    const v = await createVariant();
    const orderId = await newOrder([[v, 2]]);
    const before = await versionOf(orderId);
    const key = `suite4m-cancel-${randomUUID()}`;

    await expect(cancelOrder(orderId, key, before + 3)).rejects.toThrow(/STALE_ORDER_VERSION/);
    expect(await versionOf(orderId)).toBe(before);
    expect((await one<{ s: string }>("SELECT status::text AS s FROM public.orders WHERE id = $1", [orderId])).s).toBe("CONFIRMED");

    expect((await cancelOrder(orderId, key, before)).ok).toBe(true);
    expect(await versionOf(orderId)).toBe(before + 1);

    const replay = await cancelOrder(orderId, key, before);
    expect(replay.idempotent_replay).toBe(true);
    expect(await versionOf(orderId)).toBe(before + 1);
  });

  it("7. manual order rejects staff phones (FORBIDDEN) and pending-deletion customers", async () => {
    const v = await createVariant();
    const rider = await createUser("DELIVERY_PARTNER");
    const staff = await createUser("OPERATIONS_STAFF");
    await expect(manualOrder(rider.phone, [[v, 1]])).rejects.toThrow(/FORBIDDEN: Manual orders can only be created for customer accounts/);
    await expect(manualOrder(staff.phone, [[v, 1]], ops)).rejects.toThrow(/FORBIDDEN: Manual orders can only be created for customer accounts/);

    const pending = await createCustomer();
    await pool.query("UPDATE public.users SET deletion_requested_at = NOW() WHERE id = $1", [pending.userId]);
    await expect(manualOrder(pending.phone, [[v, 1]])).rejects.toThrow(/ACCOUNT_DELETION_PENDING/);

    const created = await rows("SELECT 1 FROM public.orders WHERE user_id = ANY($1::uuid[])", [
      [rider.id, staff.id, pending.userId],
    ]);
    expect(created).toHaveLength(0);
  });
});
