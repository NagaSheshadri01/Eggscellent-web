import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createAnonSupabaseClient,
  createPgPool,
  createServiceSupabaseClient,
  withRoleTransaction,
  type TestRole,
} from "./helpers";

const EXPECTED_TABLES = 30;
const EXPECTED_RPCS = 31;
const ATOMIC_REMEDIATION_RPCS = [
  "rpc_initiate_wallet_topup",
  "rpc_create_subscription",
  "rpc_admin_update_staff",
  "rpc_bulk_update_address_serviceability",
] as const;
const CLIENT_ROLES: TestRole[] = ["anon", "authenticated"];
const TABLE_PRIVS = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;

interface RpcInfo {
  name: string;
  argTypes: string[];
}

let pool: Pool;
let tables: { name: string; firstColumn: string }[] = [];
let sequences: string[] = [];
let rpcs: RpcInfo[] = [];

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

async function expectPgError(run: () => Promise<unknown>, code: string) {
  let caught: unknown = null;
  try {
    await run();
  } catch (err) {
    caught = err;
  }
  expect(caught, "expected a PostgreSQL error").not.toBeNull();
  expect((caught as { code?: string }).code).toBe(code);
}

beforeAll(async () => {
  pool = createPgPool();
  const t = await pool.query<{ name: string; first_column: string }>(`
    SELECT c.relname AS name,
           (SELECT a.attname FROM pg_attribute a
             WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
             ORDER BY a.attnum LIMIT 1) AS first_column
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname`);
  tables = t.rows.map((r) => ({ name: r.name, firstColumn: r.first_column }));

  const s = await pool.query<{ relname: string }>(`
    SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'S' ORDER BY c.relname`);
  sequences = s.rows.map((r) => r.relname);

  const f = await pool.query<{ name: string; arg_types: string[] }>(`
    SELECT p.proname AS name,
           ARRAY(SELECT format_type(x, NULL) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS u(x, i) ORDER BY i) AS arg_types
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname LIKE 'rpc\\_%' ORDER BY p.proname`);
  rpcs = f.rows.map((r) => ({ name: r.name, argTypes: r.arg_types }));
});

afterAll(async () => {
  await pool?.end();
});

describe("1. Schema & RLS inventory", () => {
  it("has exactly 30 tables in public", () => {
    expect(tables).toHaveLength(EXPECTED_TABLES);
  });

  it("has RLS enabled on 100% of public tables", async () => {
    const res = await pool.query<{ relname: string; relrowsecurity: boolean }>(`
      SELECT c.relname, c.relrowsecurity FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);
    expect(res.rows).toHaveLength(EXPECTED_TABLES);
    expect(res.rows.filter((r) => !r.relrowsecurity)).toEqual([]);
  });

  it("has zero policies in public", async () => {
    const res = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM pg_policies WHERE schemaname = 'public'`,
    );
    expect(Number(res.rows[0]?.n)).toBe(0);
  });
});

describe("2. Privilege metadata gate", () => {
  it.each(CLIENT_ROLES)("%s has no table privileges on any public table", async (role) => {
    const offenders: string[] = [];
    for (const tbl of tables) {
      for (const priv of TABLE_PRIVS) {
        const r = await pool.query<{ ok: boolean }>(
          `SELECT has_table_privilege($1, $2::regclass, $3) AS ok`,
          [role, `public.${q(tbl.name)}`, priv],
        );
        if (r.rows[0]?.ok) offenders.push(`${tbl.name}:${priv}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it.each(CLIENT_ROLES)("%s has no sequence privileges (grievance_ref_seq exists)", async (role) => {
    expect(sequences).toContain("grievance_ref_seq");
    const offenders: string[] = [];
    for (const seq of sequences) {
      for (const priv of ["USAGE", "SELECT", "UPDATE"]) {
        const r = await pool.query<{ ok: boolean }>(
          `SELECT has_sequence_privilege($1, $2::regclass, $3) AS ok`,
          [role, `public.${q(seq)}`, priv],
        );
        if (r.rows[0]?.ok) offenders.push(`${seq}:${priv}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("has 31 rpc_* functions, all SECURITY INVOKER with empty search_path and no client EXECUTE", async () => {
    expect(rpcs).toHaveLength(EXPECTED_RPCS);
    expect(rpcs.map((r) => r.name)).toEqual(expect.arrayContaining([...ATOMIC_REMEDIATION_RPCS]));
    const res = await pool.query<{
      oid: number;
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      public_ok: boolean;
      anon_ok: boolean;
      auth_ok: boolean;
    }>(`
      SELECT p.oid, p.proname, p.prosecdef, p.proconfig,
             EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_ok,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_ok,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_ok
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname LIKE 'rpc\\_%'`);
    expect(res.rows).toHaveLength(EXPECTED_RPCS);
    // No overloaded duplicates: every proname is unique.
    expect(new Set(res.rows.map((r) => r.proname)).size).toBe(EXPECTED_RPCS);
    for (const row of res.rows) {
      expect(row.prosecdef, `${row.proname} prosecdef`).toBe(false);
      const searchPath = (row.proconfig ?? []).filter((c) => c.startsWith("search_path="));
      expect(searchPath, `${row.proname} search_path`).toHaveLength(1);
      expect(
        searchPath.every((entry) => entry === 'search_path=""' || entry === "search_path="),
        `${row.proname} search_path must be empty`,
      ).toBe(true);
      expect(row.public_ok, `${row.proname} PUBLIC`).toBe(false);
      expect(row.anon_ok, `${row.proname} anon`).toBe(false);
      expect(row.auth_ok, `${row.proname} authenticated`).toBe(false);
    }
  });

  it.each([
    { proname: "rpc_admin_update_staff", n: 30 },
    { proname: "rpc_bulk_update_address_serviceability", n: 31 },
  ])("$proname (RPC #$n) is SECURITY INVOKER, empty search_path, service_role-only EXECUTE", async ({ proname }) => {
    const res = await pool.query<{
      prosecdef: boolean;
      proconfig: string[] | null;
      public_ok: boolean;
      anon_ok: boolean;
      auth_ok: boolean;
      service_ok: boolean;
    }>(`
      SELECT p.prosecdef, p.proconfig,
             EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_ok,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_ok,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_ok,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_ok
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [proname]);
    expect(res.rows).toHaveLength(1);
    const row = res.rows[0];
    expect(row?.prosecdef).toBe(false);
    const searchPath = (row?.proconfig ?? []).filter((c) => c.startsWith("search_path="));
    expect(searchPath).toHaveLength(1);
    expect(['search_path=""', "search_path="]).toContain(searchPath[0]);
    expect(row?.public_ok).toBe(false);
    expect(row?.anon_ok).toBe(false);
    expect(row?.auth_ok).toBe(false);
    expect(row?.service_ok).toBe(true);
  });
});

describe("3. Live penetration tests", () => {
  it.each(CLIENT_ROLES)("%s gets 42501 on SELECT/INSERT/UPDATE/DELETE for all 30 tables", async (role) => {
    expect(tables).toHaveLength(EXPECTED_TABLES);
    for (const tbl of tables) {
      const target = `public.${q(tbl.name)}`;
      const stmts = [
        `SELECT * FROM ${target}`,
        `INSERT INTO ${target} DEFAULT VALUES`,
        `UPDATE ${target} SET ${q(tbl.firstColumn)} = ${q(tbl.firstColumn)}`,
        `DELETE FROM ${target}`,
      ];
      for (const sql of stmts) {
        await expectPgError(
          () => withRoleTransaction(pool, role, (c) => c.query(sql)),
          "42501",
        );
      }
    }
  });

  it.each(CLIENT_ROLES)("%s cannot call nextval on grievance_ref_seq", async (role) => {
    await expectPgError(
      () =>
        withRoleTransaction(pool, role, (c) =>
          c.query(`SELECT nextval('public.grievance_ref_seq')`),
        ),
      "42501",
    );
  });

  it.each(CLIENT_ROLES)("%s gets 42501 invoking all 31 rpc_* functions", async (role) => {
    expect(rpcs).toHaveLength(EXPECTED_RPCS);
    expect(rpcs.map((r) => r.name)).toEqual(expect.arrayContaining([...ATOMIC_REMEDIATION_RPCS]));
    for (const fn of rpcs) {
      const args = fn.argTypes.map((t) => `NULL::${t}`).join(", ");
      await expectPgError(
        () =>
          withRoleTransaction(pool, role, (c) =>
            c.query(`SELECT public.${q(fn.name)}(${args})`),
          ),
        "42501",
      );
    }
  });

  it("PostgREST anon is denied on users/orders and rpc_db_hygiene_cleanup with zero leaked rows", async () => {
    const anon = createAnonSupabaseClient();
    for (const table of ["users", "orders"]) {
      const { data, error } = await anon.from(table).select("*");
      expect(error?.code, `${table} error`).toBe("42501");
      expect(data).toBeNull();
    }
    const { data, error } = await anon.rpc("rpc_db_hygiene_cleanup");
    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  }, 30_000);
});

describe("4. service_role grants, timeout & live SECURITY INVOKER execution", () => {
  it("has full table, sequence and function privileges", async () => {
    const missing: string[] = [];
    for (const tbl of tables) {
      for (const priv of [...TABLE_PRIVS, "TRUNCATE", "REFERENCES", "TRIGGER"]) {
        const r = await pool.query<{ ok: boolean }>(
          `SELECT has_table_privilege('service_role', $1::regclass, $2) AS ok`,
          [`public.${q(tbl.name)}`, priv],
        );
        if (!r.rows[0]?.ok) missing.push(`${tbl.name}:${priv}`);
      }
    }
    for (const seq of sequences) {
      for (const priv of ["USAGE", "SELECT", "UPDATE"]) {
        const r = await pool.query<{ ok: boolean }>(
          `SELECT has_sequence_privilege('service_role', $1::regclass, $2) AS ok`,
          [`public.${q(seq)}`, priv],
        );
        if (!r.rows[0]?.ok) missing.push(`${seq}:${priv}`);
      }
    }
    const f = await pool.query<{ proname: string; ok: boolean }>(`
      SELECT p.proname, has_function_privilege('service_role', p.oid, 'EXECUTE') AS ok
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname LIKE 'rpc\\_%'`);
    expect(f.rows).toHaveLength(EXPECTED_RPCS);
    expect(f.rows.map((r) => r.proname)).toEqual(expect.arrayContaining([...ATOMIC_REMEDIATION_RPCS]));
    for (const row of f.rows) if (!row.ok) missing.push(`${row.proname}:EXECUTE`);
    expect(missing).toEqual([]);
  });

  it("has statement_timeout = 15s configured on service_role", async () => {
    // ALTER ROLE ... SET applies at login only (not on SET ROLE), so assert the stored
    // role config and then confirm the value applies when the setting is resolved for the role.
    const cfg = await pool.query<{ rolconfig: string[] | null }>(
      `SELECT rolconfig FROM pg_roles WHERE rolname = 'service_role'`,
    );
    expect(cfg.rows[0]?.rolconfig ?? []).toContain("statement_timeout=15s");
    const res = await withRoleTransaction(pool, "service_role", async (c) => {
      await c.query("SELECT set_config('statement_timeout', '15s', true)");
      return c.query<{ statement_timeout: string }>("SHOW statement_timeout");
    });
    expect(res.rows[0]?.statement_timeout).toBe("15s");
  });

  it("executes representative RPCs via supabase-js as service_role", async () => {
    const svc = createServiceSupabaseClient();

    const cleanup = await svc.rpc("rpc_db_hygiene_cleanup");
    expect(cleanup.error).toBeNull();
    expect(cleanup.data).toBeTypeOf("object");
    expect(cleanup.data).not.toBeNull();

    const claim = await svc.rpc("rpc_claim_outbox_batch");
    expect(claim.error).toBeNull();
    expect(claim.data).not.toBeUndefined();

    // The two atomic remediation RPCs execute as service_role (reaching their own validation guard).
    const topupProbe = await svc.rpc("rpc_initiate_wallet_topup", {
      p_user_id: "00000000-0000-4000-8000-000000000000",
      p_amount_paise: 100,
      p_idempotency_key: "suite1-probe",
    });
    expect(topupProbe.error?.code).toBe("P0001");
    expect(topupProbe.error?.message).toMatch(/^FORBIDDEN/);
    const subProbe = await svc.rpc("rpc_create_subscription", {
      p_user_id: "00000000-0000-4000-8000-000000000000",
      p_variant_id: "00000000-0000-4000-8000-000000000000",
      p_frequency: "DAILY",
      p_quantity: 1,
      p_handover_mode: "DOORSTEP_DROP",
      p_start_date: "2999-01-01",
      p_address_id: "00000000-0000-4000-8000-000000000000",
    });
    expect(subProbe.error?.code).toBe("P0001");
    expect(subProbe.error?.message).toMatch(/^FORBIDDEN/);

    // RPC #30 executes as service_role and reaches its active-SUPER_ADMIN guard.
    const staffProbe = await svc.rpc("rpc_admin_update_staff", {
      p_actor_user_id: "00000000-0000-4000-8000-000000000000",
      p_target_user_id: "00000000-0000-4000-8000-000000000000",
      p_full_name: "Suite1 Probe",
    });
    expect(staffProbe.error?.code).toBe("P0001");
    expect(staffProbe.error?.message).toMatch(/^FORBIDDEN/);
    expect(staffProbe.data).toBeNull();

    // Phase 4 reporting RPCs execute live as service_role.
    const slotProbe = await pool.query<{ id: string }>(
      `SELECT id FROM public.delivery_slots ORDER BY id LIMIT 1`,
    );
    const packing = await svc.rpc("rpc_admin_packing_summary", {
      p_delivery_date: "2999-01-01",
      p_slot_id: slotProbe.rows[0]?.id,
    });
    expect(packing.error).toBeNull();
    expect(packing.data).toMatchObject({ total_packs: 0, items: [] });
    const filingProbe = await svc.rpc("rpc_admin_filing_summary", {
      p_from_date: "2999-01-01",
      p_to_date: "2999-01-31",
      p_mode: "GST",
    });
    expect(filingProbe.error).toBeNull();
    expect(filingProbe.data).toMatchObject({ place_of_supply: "36-Telangana", mode: "GST" });

    const variant = await pool.query<{ id: string }>(
      `SELECT id FROM public.product_variants WHERE NOT is_archived ORDER BY id LIMIT 1`,
    );
    const slot = await pool.query<{ id: string }>(
      `SELECT id FROM public.delivery_slots WHERE is_active AND slot_type = 'ONE_TIME' ORDER BY id LIMIT 1`,
    );
    expect(variant.rows).toHaveLength(1);
    expect(slot.rows).toHaveLength(1);

    const quote = await svc.rpc("rpc_calculate_order_quote", {
      p_items: [{ variant_id: variant.rows[0]?.id, quantity: 1 }],
      p_distance_km: 2,
      p_slot_id: slot.rows[0]?.id,
    });
    expect(quote.error).toBeNull();
    const body = quote.data as Record<string, unknown>;
    expect(body).toBeTypeOf("object");
    expect(body).not.toBeNull();
    expect(Object.keys(body).length).toBeGreaterThan(0);
  }, 30_000);

  it("rpc_bulk_update_address_serviceability (RPC #31) is pure UPDATE: empty no-op, no DPDP resurrection, validated", async () => {
    const svc = createServiceSupabaseClient();
    const RPC = "rpc_bulk_update_address_serviceability";

    // (a) Empty batch is a no-op.
    const empty = await svc.rpc(RPC, { p_updates: [] });
    expect(empty.error).toBeNull();
    expect(empty.data).toEqual({ updated_count: 0 });

    // (b) A deleted / non-existent address id updates nothing and inserts ZERO rows.
    const ghostId = "eeeeeeee-eeee-4eee-beee-000000000031";
    const countBefore = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.addresses`);
    const ghost = await svc.rpc(RPC, {
      p_updates: [
        { id: ghostId, is_serviceable: true, service_zone_id: null, distance_km: 1.5, expected_lat: 17.5, expected_lng: 78.5 },
      ],
    });
    expect(ghost.error).toBeNull();
    expect(ghost.data).toEqual({ updated_count: 0 });
    const ghostRows = await pool.query(`SELECT 1 FROM public.addresses WHERE id = $1`, [ghostId]);
    expect(ghostRows.rows).toHaveLength(0);
    const countAfter = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.addresses`);
    expect(countAfter.rows[0]?.n).toBe(countBefore.rows[0]?.n);

    // (c) Negative distance is rejected.
    const bad = await svc.rpc(RPC, {
      p_updates: [
        { id: ghostId, is_serviceable: false, service_zone_id: null, distance_km: -1, expected_lat: 17.5, expected_lng: 78.5 },
      ],
    });
    expect(bad.error?.code).toBe("P0001");
    expect(bad.error?.message).toMatch(/^VALIDATION_ERROR/);
    expect(bad.data).toBeNull();
  }, 30_000);
});
