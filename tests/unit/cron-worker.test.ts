import { describe, expect, it, vi } from "vitest";
import {
  escapeCsvCell,
  getIstParts,
  sanitizeError,
  type AutomationScheduleRow,
  type CronEnv,
  type CronMessagingProvider,
  type CronSupabaseClient,
} from "../../cron-worker/src/jobs";
import {
  executeSingleJob,
  isScheduleDue,
  runScheduledTick,
  type CronAlert,
} from "../../cron-worker/src/scheduler";

/* ───────────── Fake Supabase client ───────────── */

interface Call {
  table: string;
  op: "select" | "update" | "insert";
  payload?: Record<string, unknown>;
  filters: unknown[][];
  limit?: number;
  opts?: { count?: string; head?: boolean };
}
interface Res {
  data?: unknown;
  error?: unknown;
  count?: number | null;
}
interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

class FakeQuery implements PromiseLike<{ data: unknown; error: unknown; count: number | null }> {
  private opSet = false;
  readonly call: Call;
  constructor(
    table: string,
    private readonly sink: (call: Call) => Res,
    private readonly calls: Call[],
  ) {
    this.call = { table, op: "select", filters: [] };
  }
  private setOp(op: Call["op"], payload?: Record<string, unknown>): this {
    if (!this.opSet) {
      this.call.op = op;
      if (payload) this.call.payload = payload;
      this.opSet = true;
    }
    return this;
  }
  select(_cols?: string, opts?: { count?: string; head?: boolean }): this {
    if (opts) this.call.opts = opts;
    return this.setOp("select");
  }
  update(payload: Record<string, unknown>): this {
    return this.setOp("update", payload);
  }
  private f(name: string, args: unknown[]): this {
    this.call.filters.push([name, ...args]);
    return this;
  }
  eq(...a: unknown[]): this { return this.f("eq", a); }
  neq(...a: unknown[]): this { return this.f("neq", a); }
  lt(...a: unknown[]): this { return this.f("lt", a); }
  gt(...a: unknown[]): this { return this.f("gt", a); }
  in(...a: unknown[]): this { return this.f("in", a); }
  not(...a: unknown[]): this { return this.f("not", a); }
  or(...a: unknown[]): this { return this.f("or", a); }
  order(...a: unknown[]): this { return this.f("order", a); }
  limit(n: number): this {
    this.call.limit = n;
    return this;
  }
  then<T1 = { data: unknown; error: unknown; count: number | null }, T2 = never>(
    onfulfilled?: ((v: { data: unknown; error: unknown; count: number | null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve()
      .then(() => {
        this.calls.push(this.call);
        const r = this.sink(this.call);
        return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
      })
      .then(onfulfilled, onrejected);
  }
}

function filterValue(call: Call, name: string, column: string): unknown {
  return call.filters.find((f) => f[0] === name && f[1] === column)?.[2];
}

interface DbOptions {
  schedules?: Partial<Record<string, AutomationScheduleRow>>;
  held?: boolean;
  tables?: (call: Call) => Res | undefined;
  rpc?: (name: string, args: Record<string, unknown>) => Res;
  remove?: (paths: string[]) => Res;
}

function makeDb(options: DbOptions = {}) {
  const calls: Call[] = [];
  const rpcs: RpcCall[] = [];
  const removed: string[][] = [];
  const sink = (call: Call): Res => {
    if (call.table === "automation_schedules") {
      if (call.op === "update" && call.filters.some((f) => f[0] === "or")) {
        const row = options.held ? undefined : options.schedules?.[String(filterValue(call, "eq", "job_key"))];
        return { data: row ? [row] : [] };
      }
      if (call.op === "select") return { data: Object.values(options.schedules ?? {}) };
      return {};
    }
    return options.tables?.(call) ?? {};
  };
  const client = {
    from: (table: string) => new FakeQuery(table, sink, calls),
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      const r = options.rpc?.(name, args) ?? {};
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    },
    storage: {
      from: () => ({
        remove: (paths: string[]) => {
          removed.push(paths);
          const r = options.remove?.(paths) ?? {};
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
        },
      }),
    },
  };
  const completion = () =>
    calls.find(
      (c) =>
        c.table === "automation_schedules" &&
        c.op === "update" &&
        (c.payload?.last_status === "SUCCEEDED" || c.payload?.last_status === "FAILED"),
    );
  return { client: client as unknown as CronSupabaseClient, calls, rpcs, removed, completion };
}

function schedule(jobKey: string, overrides: Partial<AutomationScheduleRow> = {}): AutomationScheduleRow {
  return {
    job_key: jobKey,
    is_enabled: true,
    run_time_ist: null,
    interval_minutes: null,
    config_json: {},
    last_run_at: null,
    last_status: null,
    last_error: null,
    last_completed_delivery_date: null,
    locked_until: null,
    lock_token: null,
    ...overrides,
  };
}

const ENV: CronEnv = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service" };
// 2026-01-10 22:00 IST
const NOW_2200 = new Date("2026-01-10T16:30:00Z");
// 2026-01-10 05:30 IST and 06:30 IST
const NOW_0530 = new Date("2026-01-10T00:00:00Z");
const NOW_0630 = new Date("2026-01-10T01:00:00Z");

async function run(
  jobKey: string,
  db: ReturnType<typeof makeDb>,
  opts: {
    env?: Partial<CronEnv>;
    now?: Date;
    options?: { targetDeliveryDate?: string };
    provider?: CronMessagingProvider;
    onAlert?: (a: CronAlert) => void;
  } = {},
) {
  const now = opts.now ?? NOW_2200;
  return executeSingleJob({ ...ENV, ...opts.env }, jobKey, opts.options, {
    supabase: db.client,
    now: () => now,
    ...(opts.provider ? { messagingProvider: opts.provider } : {}),
    ...(opts.onAlert ? { onAlert: opts.onAlert } : {}),
  });
}

/* ───────────── Tests ───────────── */

describe("helpers", () => {
  it("derives IST parts, neutralizes CSV formulas, and redacts errors", () => {
    expect(getIstParts(NOW_2200)).toEqual({ date: "2026-01-10", time: "22:00:00", hour: 22 });
    expect(escapeCsvCell("=CMD|calc!A0")).toBe("'=CMD|calc!A0");
    expect(escapeCsvCell("  +1234")).toBe("'  +1234");
    expect(escapeCsvCell("-5")).toBe("'-5");
    expect(escapeCsvCell(-5)).toBe("-5");
    const msg = sanitizeError(new Error("fail Bearer abc.def-ghi password=hunter2 call +919876543210 " + "x".repeat(900)));
    expect(msg).not.toContain("abc.def-ghi");
    expect(msg).not.toContain("hunter2");
    expect(msg).toContain("+91******3210");
    expect(msg.length).toBeLessThanOrEqual(501);
  });
});

describe("maintenance, unknown jobs and leases", () => {
  it("MAINTENANCE_MODE=FULL short-circuits executeSingleJob and runScheduledTick with zero DB calls", async () => {
    const db = makeDb({ schedules: { PG_EXPIRY: schedule("PG_EXPIRY") } });
    const single = await run("PG_EXPIRY", db, { env: { MAINTENANCE_MODE: "FULL" } });
    expect(single).toEqual({ ok: false, skipped: true, reason: "MAINTENANCE_MODE_FULL" });
    const tick = await runScheduledTick({ ...ENV, MAINTENANCE_MODE: "FULL" }, { supabase: db.client, now: () => NOW_2200 });
    expect(tick).toEqual({ skipped: true, executedJobs: [], skippedHeavyJobs: [] });
    expect(db.calls).toHaveLength(0);
    expect(db.rpcs).toHaveLength(0);
  });

  it("rejects unknown job keys", async () => {
    const db = makeDb();
    expect(await run("NOPE", db)).toEqual({ ok: false, skipped: true, reason: "UNKNOWN_JOB_KEY" });
    expect(db.calls).toHaveLength(0);
  });

  it("returns LEASE_HELD under active-lease contention without running the job", async () => {
    const db = makeDb({ held: true, schedules: { PG_EXPIRY: schedule("PG_EXPIRY") } });
    const res = await run("PG_EXPIRY", db);
    expect(res).toMatchObject({ ok: true, skipped: true, jobKey: "PG_EXPIRY", reason: "LEASE_HELD" });
    expect(db.rpcs).toHaveLength(0);
    expect(db.completion()).toBeUndefined();
  });

  it("acquires a 5-minute lease with a conditional update", async () => {
    const db = makeDb({
      schedules: { PG_EXPIRY: schedule("PG_EXPIRY") },
      rpc: () => ({ data: { expired_orders: 0 } }),
    });
    await run("PG_EXPIRY", db);
    const acquire = db.calls.find((c) => c.filters.some((f) => f[0] === "or"));
    expect(acquire?.payload?.last_status).toBe("RUNNING");
    expect(acquire?.payload?.locked_until).toBe(new Date(NOW_2200.getTime() + 5 * 60_000).toISOString());
    expect(acquire?.filters.find((f) => f[0] === "or")?.[1]).toBe(`locked_until.is.null,locked_until.lte.${NOW_2200.toISOString()}`);
    expect(db.completion()?.payload).toMatchObject({ locked_until: null, lock_token: null, last_status: "SUCCEEDED", last_error: null });
  });
});

describe("MORNING_CUTOFF", () => {
  const batches = [
    { users_processed: 10, orders_created: 8, skipped_insufficient_balance: 1, auto_paused_subscriptions: 1, has_more: true, next_cursor_user_id: "u10" },
    { users_processed: 10, orders_created: 9, skipped_insufficient_balance: 0, auto_paused_subscriptions: 0, has_more: true, next_cursor_user_id: "u20" },
    { users_processed: 3, orders_created: 3, skipped_insufficient_balance: 0, auto_paused_subscriptions: 0, has_more: false, next_cursor_user_id: null },
  ];

  it("loops keyset batches (Free=10) and stamps last_completed_delivery_date only after the final batch", async () => {
    let i = 0;
    const db = makeDb({
      schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") },
      rpc: () => ({ data: batches[i++] }),
    });
    const res = await run("MORNING_CUTOFF", db);
    expect(db.rpcs.map((r) => r.args)).toEqual([
      { p_target_delivery_date: "2026-01-11", p_batch_size: 10 },
      { p_target_delivery_date: "2026-01-11", p_batch_size: 10, p_cursor_user_id: "u10" },
      { p_target_delivery_date: "2026-01-11", p_batch_size: 10, p_cursor_user_id: "u20" },
    ]);
    expect(res).toMatchObject({
      ok: true,
      details: { batches: 3, processed_users: 23, orders_created: 20, skipped_insufficient_balance: 1, auto_paused: 1, completed: true },
    });
    expect(db.completion()?.payload?.last_completed_delivery_date).toBe("2026-01-11");
  });

  it("uses batch size 25 on the Paid tier", async () => {
    const db = makeDb({
      schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") },
      rpc: () => ({ data: batches[2] }),
    });
    await run("MORNING_CUTOFF", db, { env: { WORKER_TIER: "paid" } });
    expect(db.rpcs[0]?.args.p_batch_size).toBe(25);
  });

  it("does not stamp completion when a mid-run batch fails (resumable next tick)", async () => {
    let i = 0;
    const db = makeDb({
      schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") },
      rpc: () => (i++ === 0 ? { data: batches[0] } : { error: { message: "statement timeout" } }),
    });
    const res = await run("MORNING_CUTOFF", db);
    expect(res).toMatchObject({ ok: false, skipped: false });
    expect(db.completion()?.payload?.last_status).toBe("FAILED");
    expect(db.completion()?.payload).not.toHaveProperty("last_completed_delivery_date");
  });

  it("rejects Today at >= 06:00 IST and permits Today at 05:30 IST", async () => {
    const late = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") }, rpc: () => ({ data: batches[2] }) });
    const rejected = await run("MORNING_CUTOFF", late, { now: NOW_0630, options: { targetDeliveryDate: "2026-01-10" } });
    expect(rejected).toMatchObject({ ok: false });
    expect(late.rpcs).toHaveLength(0);

    const early = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") }, rpc: () => ({ data: batches[2] }) });
    const ok = await run("MORNING_CUTOFF", early, { now: NOW_0530, options: { targetDeliveryDate: "2026-01-10" } });
    expect(ok).toMatchObject({ ok: true });
    expect(early.rpcs[0]?.args.p_target_delivery_date).toBe("2026-01-10");
  });

  it("renews the lease every 10 batches", async () => {
    let i = 0;
    const db = makeDb({
      schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") },
      rpc: () => {
        i += 1;
        return i < 21
          ? { data: { users_processed: 1, has_more: true, next_cursor_user_id: `u${i}` } }
          : { data: { users_processed: 1, has_more: false, next_cursor_user_id: null } };
      },
    });
    await run("MORNING_CUTOFF", db);
    const renewals = db.calls.filter(
      (c) => c.op === "update" && c.payload && Object.keys(c.payload).length === 1 && "locked_until" in c.payload,
    );
    expect(renewals).toHaveLength(2);
  });
});

describe("PG_EXPIRY", () => {
  it("forwards the configured batch limit and clamps timeout_minutes", async () => {
    const db = makeDb({
      schedules: { PG_EXPIRY: schedule("PG_EXPIRY", { config_json: { timeout_minutes: 1000, batch_limit: 250 } }) },
      rpc: () => ({ data: { expired_orders: 3, stock_restored_orders: 2, expired_topups: 4 } }),
    });
    const res = await run("PG_EXPIRY", db);
    expect(db.rpcs).toEqual([{ name: "rpc_expire_pending_pg_orders", args: { p_batch_limit: 250 } }]);
    expect(res).toMatchObject({ ok: true, details: { timeout_minutes: 120, expired_orders: 3, expired_topups: 4 } });
  });
});

describe("POD_CLEANUP", () => {
  it("caps at 50, skips DISPUTED_HOLD, removes normalized paths and clears pod_storage_path", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      id: `o${i}`,
      pod_storage_path: i === 0 ? "pod-photos/2026-01-01/o0" : `2026-01-01/o${i}`,
      dispute_resolved_at: null,
      delivered_at: null,
      pod_uploaded_at: "2025-12-01T00:00:00.000Z",
    }));
    const db = makeDb({
      schedules: { POD_CLEANUP: schedule("POD_CLEANUP", { config_json: { retention_days: 3 } }) },
      tables: (c) => (c.table === "orders" && c.op === "select" ? { data: rows } : undefined),
    });
    const res = await run("POD_CLEANUP", db);
    const select = db.calls.find((c) => c.table === "orders" && c.op === "select");
    expect(select?.limit).toBe(50);
    expect(select?.filters).toContainEqual(["neq", "status", "DISPUTED_HOLD"]);
    expect(select?.filters).toContainEqual(["not", "pod_storage_path", "is", null]);
    const cutoffIso = new Date(NOW_2200.getTime() - 7 * 86_400_000).toISOString();
    expect(select?.filters).toContainEqual([
      "or",
      `dispute_resolved_at.lt.${cutoffIso},and(dispute_resolved_at.is.null,delivered_at.lt.${cutoffIso}),and(dispute_resolved_at.is.null,delivered_at.is.null,pod_uploaded_at.lt.${cutoffIso})`,
    ]);
    expect(select?.filters.some((f) => f[0] === "lt")).toBe(false);
    expect(db.removed).toHaveLength(1);
    expect(db.removed[0]).toHaveLength(50);
    expect(db.removed[0]?.[0]).toBe("2026-01-01/o0");
    const update = db.calls.find((c) => c.table === "orders" && c.op === "update");
    expect(update?.payload).toMatchObject({ pod_storage_path: null });
    expect((update?.filters.find((f) => f[0] === "in")?.[2] as string[]).length).toBe(50);
    expect(update?.filters).toContainEqual(["neq", "status", "DISPUTED_HOLD"]);
    expect(res).toMatchObject({ ok: true, details: { deleted_count: 50, retention_days: 7 } });
  });

  it("does not call storage when nothing is eligible", async () => {
    const db = makeDb({
      schedules: { POD_CLEANUP: schedule("POD_CLEANUP") },
      tables: (c) => (c.table === "orders" ? { data: [] } : undefined),
    });
    const res = await run("POD_CLEANUP", db);
    expect(db.removed).toHaveLength(0);
    expect(res).toMatchObject({ details: { deleted_count: 0, retention_days: 30 } });
  });

  it("retains by COALESCE(dispute_resolved_at, delivered_at, pod_uploaded_at) and never purges a recently resolved dispute", async () => {
    const daysAgo = (d: number) => new Date(NOW_2200.getTime() - d * 86_400_000).toISOString();
    const rows = [
      // Long dispute resolved 5 days ago: uploaded 45 days ago but must NOT be purged.
      { id: "recent-dispute", pod_storage_path: "2025-11-26/recent-dispute", dispute_resolved_at: daysAgo(5), delivered_at: daysAgo(44), pod_uploaded_at: daysAgo(45) },
      { id: "old-dispute", pod_storage_path: "2025-11-26/old-dispute", dispute_resolved_at: daysAgo(31), delivered_at: daysAgo(44), pod_uploaded_at: daysAgo(45) },
      { id: "old-delivery", pod_storage_path: "2025-12-10/old-delivery", dispute_resolved_at: null, delivered_at: daysAgo(31), pod_uploaded_at: daysAgo(31) },
      { id: "old-upload", pod_storage_path: "2025-12-10/old-upload", dispute_resolved_at: null, delivered_at: null, pod_uploaded_at: daysAgo(31) },
      { id: "recent-delivery", pod_storage_path: "2025-12-10/recent-delivery", dispute_resolved_at: null, delivered_at: daysAgo(10), pod_uploaded_at: daysAgo(40) },
    ];
    const db = makeDb({
      schedules: { POD_CLEANUP: schedule("POD_CLEANUP") },
      tables: (c) => (c.table === "orders" && c.op === "select" ? { data: rows } : undefined),
    });
    const res = await run("POD_CLEANUP", db);
    expect(db.removed[0]).toEqual(["2025-11-26/old-dispute", "2025-12-10/old-delivery", "2025-12-10/old-upload"]);
    const update = db.calls.find((c) => c.table === "orders" && c.op === "update");
    expect(update?.filters.find((f) => f[0] === "in")?.[2]).toEqual(["old-dispute", "old-delivery", "old-upload"]);
    expect(res).toMatchObject({ ok: true, details: { deleted_count: 3, retention_days: 30 } });
  });
});

describe("WHATSAPP_OUTBOX", () => {
  const outboxRow = (n: number, attempts = 0) => ({
    id: `m${n}`,
    user_id: "u",
    phone: `+91900000${String(n).padStart(4, "0")}`,
    category: "TRANSACTIONAL",
    template_name: "t",
    template_vars: {},
    attempts,
    idempotency_key: `k${n}`,
  });

  it("claims once and dispatches with at most 4 in flight", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const provider: CronMessagingProvider = {
      async sendTemplateMessage(message) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return { providerMessageId: `p-${message.idempotencyKey}` };
      },
    };
    const claimed = Array.from({ length: 10 }, (_, n) => outboxRow(n));
    const db = makeDb({
      schedules: { WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX") },
      rpc: () => ({ data: { claimed } }),
      tables: (c) => (c.table === "notification_outbox" && c.op === "select" ? { count: 0 } : undefined),
    });
    const res = await run("WHATSAPP_OUTBOX", db, { provider });
    expect(db.rpcs).toEqual([{ name: "rpc_claim_outbox_batch", args: { p_limit: 10 } }]);
    expect(maxInFlight).toBe(4);
    const sentUpdates = db.calls.filter((c) => c.table === "notification_outbox" && c.op === "update");
    expect(sentUpdates).toHaveLength(10);
    expect(sentUpdates[0]?.payload).toMatchObject({ status: "SENT", last_error: null, processing_started_at: null });
    expect(sentUpdates[0]?.payload?.provider_msg_id).toMatch(/^p-k/);
    expect(res).toMatchObject({ details: { claimed: 10, sent: 10, retried: 0, failed: 0, dead_letter_alert: false } });
  });

  it("retries with 2m/10m backoff, fails on attempt 3 with redacted error, and flags dead-letter alert", async () => {
    const provider: CronMessagingProvider = {
      async sendTemplateMessage(message) {
        throw new Error(`send failed for ${message.to} Bearer tok.en-123`);
      },
    };
    const db = makeDb({
      schedules: { WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX") },
      rpc: () => ({ data: { claimed: [outboxRow(1, 0), outboxRow(2, 1), outboxRow(3, 2)] } }),
      tables: (c) => (c.table === "notification_outbox" && c.op === "select" ? { count: 11 } : undefined),
    });
    const alerts: CronAlert[] = [];
    const res = await run("WHATSAPP_OUTBOX", db, { provider, env: { WORKER_TIER: "paid" }, onAlert: (a) => alerts.push(a) });
    expect(db.rpcs[0]?.args.p_limit).toBe(25);
    const updates = new Map(
      db.calls
        .filter((c) => c.table === "notification_outbox" && c.op === "update")
        .map((c) => [filterValue(c, "eq", "id"), c.payload] as const),
    );
    expect(updates.get("m1")).toMatchObject({
      status: "PENDING",
      attempts: 1,
      next_retry_at: new Date(NOW_2200.getTime() + 2 * 60_000).toISOString(),
      processing_started_at: null,
    });
    expect(updates.get("m2")).toMatchObject({
      status: "PENDING",
      attempts: 2,
      next_retry_at: new Date(NOW_2200.getTime() + 10 * 60_000).toISOString(),
    });
    const failed = updates.get("m3");
    expect(failed).toMatchObject({ status: "FAILED", attempts: 3, processing_started_at: null });
    expect(String(failed?.last_error)).toContain("+91******0003");
    expect(String(failed?.last_error)).not.toContain("tok.en-123");
    expect(res).toMatchObject({ details: { claimed: 3, sent: 0, retried: 2, failed: 1, dead_letter_failed_count: 11, dead_letter_alert: true } });
    expect(alerts.map((a) => a.type)).toEqual(["WHATSAPP_DEAD_LETTER"]);
  });

  it("surfaces stale_marketing_failed as a STALE_MARKETING_FAILED alert and honours total_failed_count", async () => {
    const db = makeDb({
      schedules: { WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX") },
      rpc: () => ({ data: { claimed: [], stale_marketing_failed: 2, total_failed_count: 4 } }),
      tables: (c) => (c.table === "notification_outbox" && c.op === "select" ? { count: 3 } : undefined),
    });
    const alerts: CronAlert[] = [];
    const res = await run("WHATSAPP_OUTBOX", db, { onAlert: (a) => alerts.push(a) });
    expect(res).toMatchObject({
      ok: true,
      details: { stale_marketing_failed: 2, stale_marketing_alert: true, dead_letter_failed_count: 4, dead_letter_alert: false },
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ type: "STALE_MARKETING_FAILED", jobKey: "WHATSAPP_OUTBOX" });
  });

  it("does not raise STALE_MARKETING_FAILED when the RPC reports zero", async () => {
    const db = makeDb({
      schedules: { WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX") },
      rpc: () => ({ data: { claimed: [] } }),
      tables: (c) => (c.table === "notification_outbox" && c.op === "select" ? { count: 0 } : undefined),
    });
    const alerts: CronAlert[] = [];
    const res = await run("WHATSAPP_OUTBOX", db, { onAlert: (a) => alerts.push(a) });
    expect(res).toMatchObject({ details: { stale_marketing_failed: 0, stale_marketing_alert: false } });
    expect(alerts).toHaveLength(0);
  });

  it("aborts a hung provider after the per-call timeout", async () => {
    vi.useFakeTimers();
    try {
      const provider: CronMessagingProvider = { sendTemplateMessage: () => new Promise(() => undefined) };
      const db = makeDb({
        schedules: { WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX") },
        rpc: () => ({ data: { claimed: [outboxRow(1, 2)] } }),
        tables: (c) => (c.op === "select" && c.table === "notification_outbox" ? { count: 0 } : undefined),
      });
      const pending = run("WHATSAPP_OUTBOX", db, { provider });
      await vi.advanceTimersByTimeAsync(8100);
      const res = await pending;
      expect(res).toMatchObject({ details: { failed: 1 } });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SHIFT_SHEET_EXPORT", () => {
  const tables = (c: Call): Res | undefined => {
    if (c.table === "orders") {
      return {
        data: [
          {
            id: "o1",
            order_number: "EG-26AAAAA",
            status: "CONFIRMED",
            slot_id: "s1",
            assigned_partner_id: null,
            user_id: "u1",
            route_sequence: 1,
            address_snapshot: { landmark: "=CMD|calc!A0", pincode: "500010" },
            handover_mode: "DOORSTEP",
            payment_mode: "COD",
            total_amount_paise: 12550,
          },
        ],
      };
    }
    if (c.table === "order_items") {
      return { data: [{ order_id: "o1", product_name_snapshot: "Eggs", variant_label_snapshot: "6 pack", quantity: 2, oos_refunded_qty: 0 }] };
    }
    if (c.table === "delivery_slots") return { data: [{ id: "s1", name: "Morning" }] };
    if (c.table === "users") return { data: [{ id: "u1", full_name: "  +1234", phone: "+919999999999" }] };
    return undefined;
  };

  it("neutralizes formula injection and writes the CSV to R2 (post-cutoff targets D+1)", async () => {
    const put = vi.fn().mockResolvedValue(undefined);
    const db = makeDb({ schedules: { SHIFT_SHEET_EXPORT: schedule("SHIFT_SHEET_EXPORT") }, tables });
    const res = await run("SHIFT_SHEET_EXPORT", db, { env: { OPS_PRIVATE_R2: { put } } });
    expect(put).toHaveBeenCalledTimes(1);
    const [key, body, meta] = put.mock.calls[0] as [string, string, { httpMetadata: { contentType: string } }];
    expect(key).toBe("shift-sheets/2026-01-11.csv");
    expect(meta.httpMetadata.contentType).toBe("text/csv; charset=utf-8");
    expect(body).toContain("'=CMD|calc!A0");
    expect(body).toContain("'  +1234");
    expect(body).toContain("125.50");
    expect(body.split("\r\n")[0]).toBe(
      "route_sequence,order_number,status,slot_name,partner_name,customer_name,customer_phone,flat_floor,building_street,landmark,pincode,handover_mode,payment_mode,cod_collectible_inr,total_packs,items_summary",
    );
    expect(res).toMatchObject({ details: { target_date: "2026-01-11", order_count: 1, uploaded_to_r2: true } });
  });

  it("targets today before 18:00 IST and degrades cleanly without an R2 binding", async () => {
    const db = makeDb({ schedules: { SHIFT_SHEET_EXPORT: schedule("SHIFT_SHEET_EXPORT") }, tables });
    const res = await run("SHIFT_SHEET_EXPORT", db, { now: NOW_0530 });
    expect(res).toMatchObject({ ok: true, details: { target_date: "2026-01-10", order_count: 1, uploaded_to_r2: false } });
  });
});

describe("DB_HYGIENE_CLEANUP", () => {
  it("persists last_db_size_bytes and flags the 350 MB alert", async () => {
    const db = makeDb({
      schedules: { DB_HYGIENE_CLEANUP: schedule("DB_HYGIENE_CLEANUP", { config_json: { batch_limit: 500, alert_threshold_mb: 350 } }) },
      rpc: () => ({ data: { db_size_bytes: 367001600, deleted: { otp_challenges: 2, user_sessions: 3 } } }),
    });
    const alerts: CronAlert[] = [];
    const res = await run("DB_HYGIENE_CLEANUP", db, { onAlert: (a) => alerts.push(a) });
    expect(db.rpcs).toEqual([{ name: "rpc_db_hygiene_cleanup", args: { p_batch_limit: 500 } }]);
    expect(db.completion()?.payload?.config_json).toEqual({ batch_limit: 500, alert_threshold_mb: 350, last_db_size_bytes: 367001600 });
    expect(res).toMatchObject({ details: { db_size_bytes: 367001600, db_size_alert: true, deleted_total: 5 } });
    expect(alerts.map((a) => a.type)).toEqual(["DB_SIZE"]);
  });

  it("does not alert below 350 MB", async () => {
    const db = makeDb({
      schedules: { DB_HYGIENE_CLEANUP: schedule("DB_HYGIENE_CLEANUP") },
      rpc: () => ({ data: { db_size_bytes: 1000, deleted: {} } }),
    });
    const res = await run("DB_HYGIENE_CLEANUP", db);
    expect(res).toMatchObject({ details: { db_size_alert: false } });
  });
});

describe("CAMPAIGN_DISPATCHER", () => {
  it("fires due ONCE (then disables) and due RECURRING_DAILY, skipping already-run or not-yet-due", async () => {
    const campaigns = [
      { id: "a", schedule_type: "ONCE", scheduled_date: "2026-01-10", run_time_ist: "06:00:00", last_run_ist_date: null, created_by: "admin-a" },
      { id: "b", schedule_type: "ONCE", scheduled_date: "2026-01-10", run_time_ist: "23:00:00", last_run_ist_date: null, created_by: "admin-b" },
      { id: "c", schedule_type: "RECURRING_DAILY", scheduled_date: null, run_time_ist: "08:00:00", last_run_ist_date: "2026-01-10", created_by: "admin-c" },
      { id: "d", schedule_type: "RECURRING_DAILY", scheduled_date: null, run_time_ist: "08:00:00", last_run_ist_date: "2026-01-09", created_by: "admin-d" },
      { id: "e", schedule_type: "ONCE", scheduled_date: "2026-01-10", run_time_ist: "06:00:00", last_run_ist_date: "2026-01-10", created_by: "admin-e" },
    ];
    const db = makeDb({
      schedules: { CAMPAIGN_DISPATCHER: schedule("CAMPAIGN_DISPATCHER") },
      tables: (c) => (c.table === "notification_campaigns" && c.op === "select" ? { data: campaigns } : undefined),
      rpc: () => ({ data: { ok: true } }),
    });
    const res = await run("CAMPAIGN_DISPATCHER", db);
    expect(db.rpcs).toEqual([
      { name: "rpc_fanout_campaign", args: { p_campaign_id: "a", p_actor_user_id: null } },
      { name: "rpc_fanout_campaign", args: { p_campaign_id: "d", p_actor_user_id: null } },
    ]);
    const disables = db.calls.filter((c) => c.table === "notification_campaigns" && c.op === "update");
    expect(disables).toHaveLength(1);
    expect(disables[0]?.payload).toEqual({ is_enabled: false });
    expect(filterValue(disables[0] as Call, "eq", "id")).toBe("a");
    expect(res).toMatchObject({ details: { dispatched_count: 2, failed_count: 0 } });
  });

  it("keeps dispatching healthy campaigns after a failure, then stamps FAILED and raises JOB_FAILED", async () => {
    const campaigns = [
      { id: "bad", schedule_type: "RECURRING_DAILY", scheduled_date: null, run_time_ist: "08:00:00", last_run_ist_date: null, created_by: "demoted" },
      { id: "good", schedule_type: "ONCE", scheduled_date: "2026-01-10", run_time_ist: "08:00:00", last_run_ist_date: null, created_by: "admin" },
    ];
    const db = makeDb({
      schedules: { CAMPAIGN_DISPATCHER: schedule("CAMPAIGN_DISPATCHER") },
      tables: (c) => (c.table === "notification_campaigns" && c.op === "select" ? { data: campaigns } : undefined),
      rpc: (_name, args) =>
        args.p_campaign_id === "bad"
          ? { error: { message: "boom Bearer abc.def-ghi for +919876543210" } }
          : { data: { ok: true } },
    });
    const alerts: CronAlert[] = [];
    const res = await run("CAMPAIGN_DISPATCHER", db, { onAlert: (a) => alerts.push(a) });
    expect(db.rpcs.map((r) => r.args)).toEqual([
      { p_campaign_id: "bad", p_actor_user_id: null },
      { p_campaign_id: "good", p_actor_user_id: null },
    ]);
    expect(db.calls.some((c) => c.table === "notification_campaigns" && c.op === "update" && filterValue(c, "eq", "id") === "good")).toBe(true);
    expect(res).toMatchObject({ ok: false, skipped: false, jobKey: "CAMPAIGN_DISPATCHER" });
    const patch = db.completion()?.payload;
    expect(patch?.last_status).toBe("FAILED");
    const lastError = String(patch?.last_error);
    expect(lastError).toContain("Campaign dispatcher failed for 1 campaign(s)");
    expect(lastError).not.toContain("abc.def-ghi");
    expect(lastError).not.toContain("+919876543210");
    expect(lastError).toContain("+91******3210");
    expect(alerts.map((a) => a.type)).toEqual(["JOB_FAILED"]);
  });
});

describe("runScheduledTick", () => {
  it("runs due light jobs plus exactly one heavy job and defers the rest", async () => {
    const schedules: Record<string, AutomationScheduleRow> = {
      MORNING_CUTOFF: schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00" }),
      POD_CLEANUP: schedule("POD_CLEANUP", { run_time_ist: "03:00:00" }),
      SHIFT_SHEET_EXPORT: schedule("SHIFT_SHEET_EXPORT", { run_time_ist: "05:30:00" }),
      DB_HYGIENE_CLEANUP: schedule("DB_HYGIENE_CLEANUP", { run_time_ist: "03:30:00" }),
      PG_EXPIRY: schedule("PG_EXPIRY", { interval_minutes: 5 }),
      WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX", { interval_minutes: 2 }),
      CAMPAIGN_DISPATCHER: schedule("CAMPAIGN_DISPATCHER", { interval_minutes: 2 }),
    };
    const db = makeDb({
      schedules,
      rpc: (name) => {
        if (name === "rpc_claim_outbox_batch") return { data: { claimed: [] } };
        if (name === "rpc_run_morning_cutoff_batch") return { data: { has_more: false, next_cursor_user_id: null } };
        return { data: {} };
      },
      tables: (c) => {
        if (c.table === "notification_campaigns") return { data: [] };
        if (c.table === "notification_outbox") return { count: 0 };
        return undefined;
      },
    });
    const tick = await runScheduledTick(ENV, { supabase: db.client, now: () => NOW_2200 });
    expect([...tick.executedJobs].sort()).toEqual(["CAMPAIGN_DISPATCHER", "MORNING_CUTOFF", "PG_EXPIRY", "WHATSAPP_OUTBOX"]);
    // SHIFT_SHEET_EXPORT is not due post-cutoff until MORNING_CUTOFF stamps D+1.
    expect(tick.skippedHeavyJobs).toEqual(["POD_CLEANUP", "DB_HYGIENE_CLEANUP"]);
    const names = db.rpcs.map((r) => r.name);
    expect(names).toContain("rpc_run_morning_cutoff_batch");
    expect(names).not.toContain("rpc_db_hygiene_cleanup");
    expect(db.calls.some((c) => c.table === "orders")).toBe(false);
  });

  it("runs ZERO heavy jobs while another heavy job holds an active lease, but still runs due light jobs", async () => {
    const schedules: Record<string, AutomationScheduleRow> = {
      MORNING_CUTOFF: schedule("MORNING_CUTOFF", {
        run_time_ist: "22:00:00",
        locked_until: new Date(NOW_2200.getTime() + 60_000).toISOString(),
        lock_token: "held",
        last_status: "RUNNING",
      }),
      POD_CLEANUP: schedule("POD_CLEANUP", { run_time_ist: "03:00:00" }),
      DB_HYGIENE_CLEANUP: schedule("DB_HYGIENE_CLEANUP", { run_time_ist: "03:30:00" }),
      PG_EXPIRY: schedule("PG_EXPIRY", { interval_minutes: 5 }),
      WHATSAPP_OUTBOX: schedule("WHATSAPP_OUTBOX", { interval_minutes: 2 }),
      CAMPAIGN_DISPATCHER: schedule("CAMPAIGN_DISPATCHER", { interval_minutes: 2 }),
    };
    const db = makeDb({
      schedules,
      rpc: (name) => (name === "rpc_claim_outbox_batch" ? { data: { claimed: [] } } : { data: {} }),
      tables: (c) => {
        if (c.table === "notification_campaigns") return { data: [] };
        if (c.table === "notification_outbox") return { count: 0 };
        return undefined;
      },
    });
    const tick = await runScheduledTick(ENV, { supabase: db.client, now: () => NOW_2200 });
    expect([...tick.executedJobs].sort()).toEqual(["CAMPAIGN_DISPATCHER", "PG_EXPIRY", "WHATSAPP_OUTBOX"]);
    expect(tick.skippedHeavyJobs).toEqual(["POD_CLEANUP", "DB_HYGIENE_CLEANUP"]);
    const names = db.rpcs.map((r) => r.name);
    expect(names).not.toContain("rpc_run_morning_cutoff_batch");
    expect(names).not.toContain("rpc_db_hygiene_cleanup");
    expect(db.calls.some((c) => c.table === "orders")).toBe(false);
  });
});

describe("error handling", () => {
  it("stamps FAILED, releases the lease, redacts secrets/phones and raises an alert", async () => {
    const db = makeDb({
      schedules: { PG_EXPIRY: schedule("PG_EXPIRY") },
      rpc: () => ({ error: { message: "boom Bearer abc.def-ghi token=sk_live_ABCDEFGH12345 phone +919876543210" } }),
    });
    const alerts: CronAlert[] = [];
    const res = await run("PG_EXPIRY", db, { onAlert: (a) => alerts.push(a) });
    expect(res).toMatchObject({ ok: false, skipped: false, jobKey: "PG_EXPIRY" });
    const patch = db.completion()?.payload;
    expect(patch).toMatchObject({ last_status: "FAILED", locked_until: null, lock_token: null });
    const lastError = String(patch?.last_error);
    expect(lastError).toContain("+91******3210");
    expect(lastError).not.toContain("abc.def-ghi");
    expect(lastError).not.toContain("sk_live_ABCDEFGH12345");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ type: "JOB_FAILED", jobKey: "PG_EXPIRY" });
  });
});

describe("isScheduleDue", () => {
  it("honours enabled flag, active locks, intervals and daily windows", () => {
    expect(isScheduleDue(schedule("PG_EXPIRY", { is_enabled: false }), NOW_2200)).toBe(false);
    expect(isScheduleDue(schedule("PG_EXPIRY", { locked_until: new Date(NOW_2200.getTime() + 1000).toISOString() }), NOW_2200)).toBe(false);
    expect(isScheduleDue(schedule("PG_EXPIRY", { last_run_at: new Date(NOW_2200.getTime() - 60_000).toISOString() }), NOW_2200)).toBe(false);
    expect(isScheduleDue(schedule("PG_EXPIRY", { interval_minutes: 5, last_run_at: new Date(NOW_2200.getTime() - 5 * 60_000).toISOString() }), NOW_2200)).toBe(true);
    // Morning cutoff resumes until D+1 is stamped.
    expect(isScheduleDue(schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00", last_completed_delivery_date: "2026-01-11" }), NOW_2200)).toBe(false);
    expect(isScheduleDue(schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00", last_completed_delivery_date: "2026-01-10" }), NOW_2200)).toBe(true);
    // Daily: already ran after today's window -> not due; FAILED after cooldown -> due.
    const ranToday = new Date("2026-01-09T22:00:00Z").toISOString();
    expect(isScheduleDue(schedule("POD_CLEANUP", { run_time_ist: "03:00:00", last_run_at: ranToday, last_status: "SUCCEEDED" }), NOW_2200)).toBe(false);
    expect(isScheduleDue(schedule("POD_CLEANUP", { run_time_ist: "03:00:00", last_run_at: ranToday, last_status: "FAILED" }), NOW_2200)).toBe(true);
  });

  it("gates post-cutoff SHIFT_SHEET_EXPORT on MORNING_CUTOFF completing D+1", () => {
    // 2026-01-10 22:10 IST
    const now = new Date("2026-01-10T16:40:00Z");
    const cutoffRanAt = new Date("2026-01-10T16:30:00Z").toISOString(); // 22:00 IST
    const sheet = schedule("SHIFT_SHEET_EXPORT", { run_time_ist: "05:30:00", last_run_at: new Date("2026-01-10T00:00:00Z").toISOString() });
    const pending = [sheet, schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00", last_run_at: cutoffRanAt, last_completed_delivery_date: "2026-01-10" })];
    expect(isScheduleDue(sheet, now, pending)).toBe(false);
    expect(isScheduleDue(sheet, now)).toBe(false);

    const done = [sheet, schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00", last_run_at: cutoffRanAt, last_completed_delivery_date: "2026-01-11" })];
    expect(isScheduleDue(sheet, now, done)).toBe(true);

    // Already exported after the cutoff run -> not due again.
    const exported = { ...sheet, last_run_at: new Date("2026-01-10T16:35:00Z").toISOString() };
    expect(isScheduleDue(exported, now, done)).toBe(false);

    // Morning 05:30 refresh stays independent of the cutoff gate.
    const morning = new Date("2026-01-10T00:05:00Z"); // 05:35 IST
    const yesterdayExport = { ...sheet, last_run_at: new Date("2026-01-09T16:40:00Z").toISOString() };
    expect(isScheduleDue(yesterdayExport, morning, pending)).toBe(true);
    expect(isScheduleDue(yesterdayExport, new Date("2026-01-09T23:50:00Z"), pending)).toBe(false); // 05:20 IST
  });
});

describe("MORNING_CUTOFF D+1 gate (C6)", () => {
  const done = { data: { users_processed: 0, has_more: false, next_cursor_user_id: null } };
  // 2026-01-10 21:30 IST and 22:05 IST
  const NOW_2130 = new Date("2026-01-10T16:00:00Z");
  const NOW_2205 = new Date("2026-01-10T16:35:00Z");

  it("rejects D+1 at 21:30 IST (before 22:00:00) for explicit and default targets", async () => {
    for (const options of [{ targetDeliveryDate: "2026-01-11" }, undefined]) {
      const db = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF", { run_time_ist: "22:00:00" }) }, rpc: () => done });
      const res = await run("MORNING_CUTOFF", db, { now: NOW_2130, ...(options ? { options } : {}) });
      expect(res).toMatchObject({ ok: false, skipped: false });
      if (!res.ok && !res.skipped) {
        expect(res.error).toContain("VALIDATION_ERROR");
        expect(res.error).toContain("22:00 IST");
      }
      expect(db.rpcs).toHaveLength(0);
      expect(db.completion()?.payload).not.toHaveProperty("last_completed_delivery_date");
    }
  });

  it("permits D+1 at 22:05 IST", async () => {
    const db = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF", { run_time_ist: "22:00" }) }, rpc: () => done });
    const res = await run("MORNING_CUTOFF", db, { now: NOW_2205, options: { targetDeliveryDate: "2026-01-11" } });
    expect(res).toMatchObject({ ok: true });
    expect(db.rpcs[0]?.args.p_target_delivery_date).toBe("2026-01-11");
    expect(db.completion()?.payload?.last_completed_delivery_date).toBe("2026-01-11");
  });

  it("honours a custom schedule.run_time_ist", async () => {
    const db = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF", { run_time_ist: "22:30:00" }) }, rpc: () => done });
    const res = await run("MORNING_CUTOFF", db, { now: NOW_2205 });
    expect(res).toMatchObject({ ok: false });
    expect(db.rpcs).toHaveLength(0);
  });

  it("permits Today at 05:30 IST and rejects Today at 06:00 IST", async () => {
    const early = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") }, rpc: () => done });
    expect(await run("MORNING_CUTOFF", early, { now: NOW_0530, options: { targetDeliveryDate: "2026-01-10" } })).toMatchObject({ ok: true });
    const late = makeDb({ schedules: { MORNING_CUTOFF: schedule("MORNING_CUTOFF") }, rpc: () => done });
    const NOW_0600 = new Date("2026-01-10T00:30:00Z");
    expect(await run("MORNING_CUTOFF", late, { now: NOW_0600, options: { targetDeliveryDate: "2026-01-10" } })).toMatchObject({ ok: false });
    expect(late.rpcs).toHaveLength(0);
  });
});
