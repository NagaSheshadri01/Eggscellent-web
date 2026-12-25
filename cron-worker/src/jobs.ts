import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/* ───────────── Types ───────────── */

export const CRON_JOB_KEYS = [
  "MORNING_CUTOFF",
  "PG_EXPIRY",
  "POD_CLEANUP",
  "WHATSAPP_OUTBOX",
  "SHIFT_SHEET_EXPORT",
  "DB_HYGIENE_CLEANUP",
  "CAMPAIGN_DISPATCHER",
] as const;

export type CronJobKey = (typeof CRON_JOB_KEYS)[number];

export const HEAVY_JOB_KEYS: ReadonlySet<string> = new Set([
  "MORNING_CUTOFF",
  "POD_CLEANUP",
  "SHIFT_SHEET_EXPORT",
  "DB_HYGIENE_CLEANUP",
]);

/** Minimal structural R2 binding (compatible with Cloudflare's `R2Bucket`). */
export interface R2BucketLike {
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface CronEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  APP_ENV?: string;
  MAINTENANCE_MODE?: "OFF" | "STOREFRONT" | "FULL";
  WORKER_TIER?: "free" | "paid";
  OPS_PRIVATE_R2?: R2BucketLike;
  SENTRY_DSN?: string;
}

export type CronDetails = Record<string, string | number | boolean | null>;

export type CronRunResult =
  | { ok: false; skipped: true; reason: "MAINTENANCE_MODE_FULL" | "UNKNOWN_JOB_KEY"; details?: CronDetails }
  | { ok: true; skipped: false; jobKey: string; executedAt: string; details?: CronDetails }
  | { ok: true; skipped: true; jobKey: string; reason: "LEASE_HELD"; executedAt: string; details?: CronDetails }
  | { ok: false; skipped: false; jobKey: string; executedAt: string; error: string; details?: CronDetails };

export interface AutomationScheduleRow {
  job_key: string;
  is_enabled: boolean;
  run_time_ist: string | null;
  interval_minutes: number | null;
  config_json: Record<string, unknown>;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_completed_delivery_date: string | null;
  locked_until: string | null;
  lock_token: string | null;
}

export const SCHEDULE_COLUMNS =
  "job_key, is_enabled, run_time_ist, interval_minutes, config_json, last_run_at, last_status, last_error, last_completed_delivery_date, locked_until, lock_token";

export type CronSupabaseClient = SupabaseClient;

export interface CronTemplateMessage {
  to: string;
  templateName: string;
  templateVars: unknown;
  category: string;
  idempotencyKey: string;
}

export interface CronMessagingProvider {
  sendTemplateMessage(message: CronTemplateMessage, options: { signal: AbortSignal }): Promise<{ providerMessageId: string }>;
}

/** Deterministic stub until the real WhatsApp provider lands (Phase 6). */
export function createStubCronMessagingProvider(): CronMessagingProvider {
  return {
    async sendTemplateMessage(message) {
      return { providerMessageId: `stub-${message.idempotencyKey}` };
    },
  };
}

export function createCronSupabaseClient(env: CronEnv): CronSupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface JobContext {
  env: CronEnv;
  supabase: CronSupabaseClient;
  schedule: AutomationScheduleRow;
  now: Date;
  options?: { targetDeliveryDate?: string };
  messagingProvider: CronMessagingProvider;
  renewLease?: () => Promise<void>;
}

export interface JobOutput {
  details: CronDetails;
  completedDeliveryDate?: string;
  updatedConfigJson?: Record<string, unknown>;
}

/* ───────────── IST helpers (self-contained) ───────────── */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getIstParts(now: Date): { date: string; time: string; hour: number } {
  const iso = new Date(now.getTime() + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19), hour: Number(iso.slice(11, 13)) };
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const epoch = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? Date.parse(`${isoDate}T00:00:00Z`) : NaN;
  if (Number.isNaN(epoch) || new Date(epoch).toISOString().slice(0, 10) !== isoDate) {
    throw new RangeError("Expected a valid YYYY-MM-DD date");
  }
  return new Date(epoch + days * DAY_MS).toISOString().slice(0, 10);
}

/** Normalize `HH:MM` or `HH:MM:SS` to `HH:MM:SS` for lexical comparison. */
export function normalizeTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value.slice(0, 8);
}

export const DEFAULT_MORNING_CUTOFF_RUN_TIME_IST = "22:00:00";

/**
 * Default D+1 IST. D+1 (explicit or default) only at/after the scheduled cutoff
 * `run_time_ist`; Today strictly before 06:00 IST.
 */
export function resolveMorningCutoffDate(
  requested: string | undefined,
  now: Date,
  runTimeIst?: string | null,
): string {
  const { date: today, time, hour } = getIstParts(now);
  const tomorrow = addDaysToIsoDate(today, 1);
  if (requested === undefined || requested === tomorrow) {
    const effectiveRunTime = normalizeTime(runTimeIst ?? DEFAULT_MORNING_CUTOFF_RUN_TIME_IST);
    if (time < effectiveRunTime) {
      throw new Error(
        `VALIDATION_ERROR: Morning cutoff for tomorrow (D+1) cannot be run before the scheduled cutoff time (${effectiveRunTime.slice(0, 5)} IST).`,
      );
    }
    return tomorrow;
  }
  if (requested === today) {
    if (hour < 6) return today;
    throw new Error("VALIDATION_ERROR: Morning cutoff for today is only allowed before 06:00 IST");
  }
  throw new Error("VALIDATION_ERROR: target_delivery_date must be tomorrow (D+1) or today before 06:00 IST");
}

/* ───────────── CSV + error redaction ───────────── */

const FORMULA_LEADER = /^[\s\u0000-\u001f]*[=+\-@]/;

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (typeof value === "number" && Number.isFinite(value)) {
    text = String(value);
  } else {
    text = String(value);
    if (text.length > 0 && (text.startsWith("\t") || text.startsWith("\r") || FORMULA_LEADER.test(text))) {
      text = `'${text}`;
    }
  }
  return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const MAX_ERROR_LENGTH = 500;

export function sanitizeError(error: unknown): string {
  let text: string;
  if (error instanceof Error) text = error.message;
  else if (typeof error === "string") text = error;
  else if (error && typeof error === "object" && "message" in error && typeof (error as { message: unknown }).message === "string") {
    text = (error as { message: string }).message;
  } else text = "Unknown error";
  text = text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED]")
    .replace(/\b(?:sk|pk|rk|key|sbp)[-_][A-Za-z0-9_-]{8,}/gi, "[REDACTED]")
    .replace(/((?:api[_-]?key|apikey|secret|token|password|passwd|authorization)\s*[=:]\s*)\S+/gi, "$1[REDACTED]")
    .replace(/(?<!\d)(?:\+91)?([6-9]\d{5})(\d{4})(?!\d)/g, (_m, _head: string, tail: string) => `+91******${tail}`);
  return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}…` : text;
}

/* ───────────── Shared utilities ───────────── */

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.trunc(raw) : fallback;
  return Math.min(max, Math.max(min, n));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function batchLimit(env: CronEnv): number {
  return env.WORKER_TIER === "paid" ? 25 : 10;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/* ───────────── 1. MORNING_CUTOFF ───────────── */

export const MORNING_CUTOFF_MAX_BATCHES = 500;
const LEASE_RENEW_EVERY_BATCHES = 10;

export async function runMorningCutoffJob(ctx: JobContext): Promise<JobOutput> {
  const target = resolveMorningCutoffDate(ctx.options?.targetDeliveryDate, ctx.now, ctx.schedule.run_time_ist);
  const limit = batchLimit(ctx.env);
  let cursor: string | null = null;
  let batches = 0;
  let processed = 0;
  let ordersCreated = 0;
  let skippedInsufficient = 0;
  let autoPaused = 0;
  let finished = false;

  while (batches < MORNING_CUTOFF_MAX_BATCHES) {
    const args: { p_target_delivery_date: string; p_batch_size: number; p_cursor_user_id?: string } = {
      p_target_delivery_date: target,
      p_batch_size: limit,
    };
    if (cursor) args.p_cursor_user_id = cursor;
    const { data, error } = await ctx.supabase.rpc("rpc_run_morning_cutoff_batch", args);
    if (error) throw error;
    const res = asRecord(data);
    batches += 1;
    processed += num(res.users_processed);
    ordersCreated += num(res.orders_created);
    skippedInsufficient += num(res.skipped_insufficient_balance);
    autoPaused += num(res.auto_paused_subscriptions);

    const next = typeof res.next_cursor_user_id === "string" ? res.next_cursor_user_id : null;
    if (res.has_more === false || next === null) {
      finished = true;
      break;
    }
    cursor = next;
    if (ctx.renewLease && batches % LEASE_RENEW_EVERY_BATCHES === 0) await ctx.renewLease();
  }

  return {
    details: {
      target_delivery_date: target,
      batches,
      processed_users: processed,
      orders_created: ordersCreated,
      skipped_insufficient_balance: skippedInsufficient,
      auto_paused: autoPaused,
      completed: finished,
    },
    ...(finished ? { completedDeliveryDate: target } : {}),
  };
}

/* ───────────── 2. PG_EXPIRY ───────────── */

export async function runPgExpiryJob(ctx: JobContext): Promise<JobOutput> {
  const cfg = asRecord(ctx.schedule.config_json);
  const timeoutMinutes = clampInt(cfg.timeout_minutes, 15, 5, 120);
  // rpc_expire_pending_pg_orders only accepts p_batch_limit; expiry horizon is stamped on rows at creation.
  const limit = clampInt(cfg.batch_limit, 100, 1, 500);
  const { data, error } = await ctx.supabase.rpc("rpc_expire_pending_pg_orders", { p_batch_limit: limit });
  if (error) throw error;
  const res = asRecord(data);
  return {
    details: {
      timeout_minutes: timeoutMinutes,
      batch_limit: limit,
      expired_orders: num(res.expired_orders),
      stock_restored_orders: num(res.stock_restored_orders),
      expired_topups: num(res.expired_topups),
    },
  };
}

/* ───────────── 3. POD_CLEANUP ───────────── */

export const POD_CLEANUP_MAX_DELETES = 50;
const POD_BUCKET = "pod-photos";

export async function runPodCleanupJob(ctx: JobContext): Promise<JobOutput> {
  const cfg = asRecord(ctx.schedule.config_json);
  const retentionDays = clampInt(cfg.retention_days, 30, 7, 365);
  const cutoffIso = new Date(ctx.now.getTime() - retentionDays * DAY_MS).toISOString();

  // COALESCE(dispute_resolved_at, delivered_at, pod_uploaded_at) < cutoffIso (PRD-108).
  const { data, error } = await ctx.supabase
    .from("orders")
    .select("id, pod_storage_path, dispute_resolved_at, delivered_at, pod_uploaded_at")
    .not("pod_storage_path", "is", null)
    .or(
      `dispute_resolved_at.lt.${cutoffIso},and(dispute_resolved_at.is.null,delivered_at.lt.${cutoffIso}),and(dispute_resolved_at.is.null,delivered_at.is.null,pod_uploaded_at.lt.${cutoffIso})`,
    )
    .neq("status", "DISPUTED_HOLD")
    .order("pod_uploaded_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(POD_CLEANUP_MAX_DELETES);
  if (error) throw error;

  const cutoffMs = Date.parse(cutoffIso);
  const rows = (
    (data ?? []) as Array<{
      id: string;
      pod_storage_path: string | null;
      dispute_resolved_at?: string | null;
      delivered_at?: string | null;
      pod_uploaded_at?: string | null;
    }>
  )
    .filter((row) => {
      const effectiveRetentionTs = row.dispute_resolved_at ?? row.delivered_at ?? row.pod_uploaded_at ?? null;
      if (effectiveRetentionTs === null) return false;
      const ms = Date.parse(effectiveRetentionTs);
      return Number.isFinite(ms) && ms < cutoffMs;
    })
    .slice(0, POD_CLEANUP_MAX_DELETES);
  const ids = rows.map((r) => r.id);
  const paths = rows
    .map((r) => (r.pod_storage_path ?? "").replace(/^\/+/, "").replace(/^pod-photos\//, ""))
    .filter((p) => p.length > 0);

  if (paths.length > 0) {
    const removed = await ctx.supabase.storage.from(POD_BUCKET).remove(paths);
    if (removed.error) throw removed.error;
  }
  if (ids.length > 0) {
    const { error: updateError } = await ctx.supabase
      .from("orders")
      .update({ pod_storage_path: null, pod_purged_at: ctx.now.toISOString() })
      .in("id", ids)
      .neq("status", "DISPUTED_HOLD");
    if (updateError) throw updateError;
  }
  return { details: { deleted_count: paths.length, retention_days: retentionDays } };
}

/* ───────────── 4. WHATSAPP_OUTBOX ───────────── */

export const OUTBOX_CONCURRENCY = 4;
export const OUTBOX_SEND_TIMEOUT_MS = 8000;
export const DEAD_LETTER_ALERT_THRESHOLD = 10;

interface ClaimedOutboxRow {
  id: string;
  phone: string;
  category: string;
  template_name: string;
  template_vars: unknown;
  attempts: number;
  idempotency_key: string;
}

export function outboxBackoffMs(attempt: number): number {
  if (attempt <= 1) return 2 * 60_000;
  if (attempt === 2) return 10 * 60_000;
  return 30 * 60_000;
}

async function sendWithAbort(
  provider: CronMessagingProvider,
  message: CronTemplateMessage,
): Promise<{ providerMessageId: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Provider send timed out"));
    }, OUTBOX_SEND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([provider.sendTemplateMessage(message, { signal: controller.signal }), aborted]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function runWhatsappOutboxJob(ctx: JobContext): Promise<JobOutput> {
  const { data, error } = await ctx.supabase.rpc("rpc_claim_outbox_batch", { p_limit: batchLimit(ctx.env) });
  if (error) throw error;
  const claimRes = asRecord(data);
  const staleMarketingFailed = num(claimRes.stale_marketing_failed);
  const rpcTotalFailedCount =
    typeof claimRes.total_failed_count === "number" && Number.isFinite(claimRes.total_failed_count)
      ? claimRes.total_failed_count
      : null;
  const claimedRaw = claimRes.claimed;
  const claimed = (Array.isArray(claimedRaw) ? claimedRaw : []) as ClaimedOutboxRow[];

  let sent = 0;
  let retried = 0;
  let failed = 0;
  let updateErrors = 0;
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const row = claimed[next++];
      if (!row) return;
      let patch: Record<string, unknown>;
      try {
        const res = await sendWithAbort(ctx.messagingProvider, {
          to: row.phone,
          templateName: row.template_name,
          templateVars: row.template_vars,
          category: row.category,
          idempotencyKey: row.idempotency_key,
        });
        sent += 1;
        patch = { status: "SENT", provider_msg_id: res.providerMessageId, last_error: null, processing_started_at: null };
      } catch (err) {
        const nextAttempts = num(row.attempts) + 1;
        const lastError = sanitizeError(err);
        if (nextAttempts < 3) {
          retried += 1;
          patch = {
            status: "PENDING",
            attempts: nextAttempts,
            next_retry_at: new Date(ctx.now.getTime() + outboxBackoffMs(nextAttempts)).toISOString(),
            last_error: lastError,
            processing_started_at: null,
          };
        } else {
          failed += 1;
          patch = { status: "FAILED", attempts: nextAttempts, last_error: lastError, processing_started_at: null };
        }
      }
      const { error: updateError } = await ctx.supabase.from("notification_outbox").update(patch).eq("id", row.id);
      if (updateError) updateErrors += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(OUTBOX_CONCURRENCY, claimed.length) }, worker));

  const dead = await ctx.supabase
    .from("notification_outbox")
    .select("id", { count: "exact", head: true })
    .eq("status", "FAILED");
  if (dead.error) throw dead.error;
  const postSendCount = dead.count ?? 0;
  const deadLetterCount = rpcTotalFailedCount === null ? postSendCount : Math.max(postSendCount, rpcTotalFailedCount);

  return {
    details: {
      claimed: claimed.length,
      sent,
      retried,
      failed,
      update_errors: updateErrors,
      dead_letter_failed_count: deadLetterCount,
      dead_letter_alert: deadLetterCount > DEAD_LETTER_ALERT_THRESHOLD,
      stale_marketing_failed: staleMarketingFailed,
      stale_marketing_alert: staleMarketingFailed > 0,
    },
  };
}

/* ───────────── 5. SHIFT_SHEET_EXPORT ───────────── */

export const SHIFT_SHEET_PAGE_SIZE = 500;
export const SHIFT_SHEET_MAX_PAGES = 200;
const IN_CHUNK = 100;

export const SHIFT_SHEET_CSV_HEADERS = [
  "route_sequence",
  "order_number",
  "status",
  "slot_name",
  "partner_name",
  "customer_name",
  "customer_phone",
  "flat_floor",
  "building_street",
  "landmark",
  "pincode",
  "handover_mode",
  "payment_mode",
  "cod_collectible_inr",
  "total_packs",
  "items_summary",
] as const;

interface ShiftOrderRow {
  id: string;
  order_number: string;
  status: string;
  slot_id: string;
  assigned_partner_id: string | null;
  user_id: string;
  route_sequence: number | null;
  address_snapshot: unknown;
  handover_mode: string;
  payment_mode: string;
  total_amount_paise: number;
}

interface SheetRow {
  slot: string;
  partner: string;
  seq: number | null;
  orderNumber: string;
  cells: Array<string | number>;
}

export function resolveShiftSheetDate(requested: string | undefined, now: Date): string {
  if (requested !== undefined) return addDaysToIsoDate(requested, 0);
  const { date, hour } = getIstParts(now);
  return hour >= 18 ? addDaysToIsoDate(date, 1) : date;
}

function rupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

export async function runShiftSheetExportJob(ctx: JobContext): Promise<JobOutput> {
  const targetDate = resolveShiftSheetDate(ctx.options?.targetDeliveryDate, ctx.now);
  const db = ctx.supabase;
  const collected: SheetRow[] = [];
  let lastId: string | null = null;

  for (let page = 0; page < SHIFT_SHEET_MAX_PAGES; page += 1) {
    let q = db
      .from("orders")
      .select(
        "id, order_number, status, slot_id, assigned_partner_id, user_id, route_sequence, address_snapshot, handover_mode, payment_mode, total_amount_paise",
      )
      .eq("delivery_date", targetDate)
      .in("status", ["CONFIRMED", "ASSIGNED", "OUT_FOR_DELIVERY"]);
    if (lastId !== null) q = q.gt("id", lastId);
    const res = await q.order("id", { ascending: true }).limit(SHIFT_SHEET_PAGE_SIZE);
    if (res.error) throw res.error;
    const rows = (res.data ?? []) as ShiftOrderRow[];
    if (rows.length === 0) break;

    const items: Array<{
      order_id: string;
      product_name_snapshot: string;
      variant_label_snapshot: string;
      quantity: number;
      oos_refunded_qty: number;
    }> = [];
    for (const ids of chunk(rows.map((r) => r.id), IN_CHUNK)) {
      const r = await db
        .from("order_items")
        .select("order_id, product_name_snapshot, variant_label_snapshot, quantity, oos_refunded_qty")
        .in("order_id", ids);
      if (r.error) throw r.error;
      items.push(...((r.data ?? []) as typeof items));
    }
    const slots = new Map<string, string>();
    for (const ids of chunk([...new Set(rows.map((r) => r.slot_id))], IN_CHUNK)) {
      const r = await db.from("delivery_slots").select("id, name").in("id", ids);
      if (r.error) throw r.error;
      for (const s of (r.data ?? []) as Array<{ id: string; name: string }>) slots.set(s.id, s.name);
    }
    const people = new Map<string, { full_name: string; phone: string }>();
    const personIds = [...new Set(rows.flatMap((r) => [r.user_id, r.assigned_partner_id]).filter((x): x is string => !!x))];
    for (const ids of chunk(personIds, IN_CHUNK)) {
      const r = await db.from("users").select("id, full_name, phone").in("id", ids);
      if (r.error) throw r.error;
      for (const u of (r.data ?? []) as Array<{ id: string; full_name: string; phone: string }>) people.set(u.id, u);
    }

    for (const r of rows) {
      let packs = 0;
      const summary: string[] = [];
      for (const i of items) {
        if (i.order_id !== r.id) continue;
        const net = i.quantity - i.oos_refunded_qty;
        if (net <= 0) continue;
        packs += net;
        summary.push(`${i.product_name_snapshot} (${i.variant_label_snapshot}) x${net}`);
      }
      const addr = asRecord(r.address_snapshot);
      const str = (k: string): string => (typeof addr[k] === "string" ? (addr[k] as string) : "");
      const customer = people.get(r.user_id);
      const partner = r.assigned_partner_id ? people.get(r.assigned_partner_id) : undefined;
      const slotName = slots.get(r.slot_id) ?? "";
      const partnerName = partner?.full_name ?? "";
      collected.push({
        slot: slotName,
        partner: partnerName,
        seq: r.route_sequence,
        orderNumber: r.order_number,
        cells: [
          r.route_sequence ?? "",
          r.order_number,
          r.status,
          slotName,
          partnerName,
          customer?.full_name ?? "",
          customer?.phone ?? "",
          str("flat_floor"),
          str("building_street"),
          str("landmark"),
          str("pincode"),
          r.handover_mode,
          r.payment_mode,
          r.payment_mode === "COD" ? rupees(r.total_amount_paise) : "0.00",
          packs,
          summary.join("; "),
        ],
      });
    }
    if (rows.length < SHIFT_SHEET_PAGE_SIZE) break;
    lastId = rows[rows.length - 1]?.id ?? null;
    if (lastId === null) break;
  }

  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  collected.sort(
    (a, b) =>
      cmp(a.slot, b.slot) ||
      cmp(a.partner, b.partner) ||
      (a.seq === null ? (b.seq === null ? 0 : 1) : b.seq === null ? -1 : a.seq - b.seq) ||
      cmp(a.orderNumber, b.orderNumber),
  );
  const lines = [
    SHIFT_SHEET_CSV_HEADERS.map(escapeCsvCell).join(","),
    ...collected.map((c) => c.cells.map(escapeCsvCell).join(",")),
  ];
  const csv = `${lines.join("\r\n")}\r\n`;

  let uploaded = false;
  if (ctx.env.OPS_PRIVATE_R2) {
    await ctx.env.OPS_PRIVATE_R2.put(`shift-sheets/${targetDate}.csv`, csv, {
      httpMetadata: { contentType: "text/csv; charset=utf-8" },
    });
    uploaded = true;
  }
  return { details: { target_date: targetDate, order_count: collected.length, uploaded_to_r2: uploaded } };
}

/* ───────────── 6. DB_HYGIENE_CLEANUP ───────────── */

export const DB_SIZE_ALERT_BYTES = 350 * 1024 * 1024;

export async function runDbHygieneCleanupJob(ctx: JobContext): Promise<JobOutput> {
  const cfg = asRecord(ctx.schedule.config_json);
  const limit = clampInt(cfg.batch_limit, 1000, 1, 5000);
  const { data, error } = await ctx.supabase.rpc("rpc_db_hygiene_cleanup", { p_batch_limit: limit });
  if (error) throw error;
  const res = asRecord(data);
  const dbSize = num(typeof res.db_size_bytes === "string" ? Number(res.db_size_bytes) : res.db_size_bytes);
  const deleted = asRecord(res.deleted);
  const deletedTotal = Object.values(deleted).reduce<number>((sum, v) => sum + num(v), 0);
  return {
    details: {
      db_size_bytes: dbSize,
      db_size_alert: dbSize >= DB_SIZE_ALERT_BYTES,
      deleted_total: deletedTotal,
    },
    updatedConfigJson: { ...cfg, last_db_size_bytes: dbSize },
  };
}

/* ───────────── 7. CAMPAIGN_DISPATCHER ───────────── */

export const CAMPAIGN_MAX_PER_TICK = 10;

interface CampaignRow {
  id: string;
  schedule_type: string;
  scheduled_date: string | null;
  run_time_ist: string | null;
  last_run_ist_date: string | null;
  created_by: string;
}

export async function runCampaignDispatcherJob(ctx: JobContext): Promise<JobOutput> {
  const { data, error } = await ctx.supabase
    .from("notification_campaigns")
    .select("id, schedule_type, scheduled_date, run_time_ist, last_run_ist_date, created_by")
    .eq("is_enabled", true)
    .in("schedule_type", ["ONCE", "RECURRING_DAILY"])
    .limit(50);
  if (error) throw error;

  const { date: today, time: nowTime } = getIstParts(ctx.now);
  const due = ((data ?? []) as CampaignRow[])
    .filter((c) => {
      if (!c.run_time_ist || normalizeTime(c.run_time_ist) > nowTime) return false;
      if (c.schedule_type === "ONCE") return c.scheduled_date === today && c.last_run_ist_date === null;
      return c.last_run_ist_date !== today;
    })
    .slice(0, CAMPAIGN_MAX_PER_TICK);

  let dispatched = 0;
  let failedCount = 0;
  const failures: string[] = [];
  for (const campaign of due) {
    // p_actor_user_id: null → executes as SYSTEM_CRON (never FORBIDDEN if the creator is later deactivated/demoted).
    const res = await ctx.supabase.rpc("rpc_fanout_campaign", {
      p_campaign_id: campaign.id,
      p_actor_user_id: null,
    });
    if (res.error) {
      failedCount += 1;
      failures.push(`${campaign.id}: ${sanitizeError(res.error)}`);
      continue;
    }
    dispatched += 1;
    if (campaign.schedule_type === "ONCE") {
      const upd = await ctx.supabase.from("notification_campaigns").update({ is_enabled: false }).eq("id", campaign.id);
      if (upd.error) {
        failedCount += 1;
        failures.push(`${campaign.id}: disable failed: ${sanitizeError(upd.error)}`);
      }
    }
  }
  if (failedCount > 0) {
    throw new Error(
      sanitizeError(
        `Campaign dispatcher failed for ${failedCount} campaign(s) (dispatched ${dispatched}): ${failures.join("; ")}`,
      ),
    );
  }
  return { details: { dispatched_count: dispatched, failed_count: failedCount } };
}

/* ───────────── Dispatch table ───────────── */

export const JOB_RUNNERS: Record<CronJobKey, (ctx: JobContext) => Promise<JobOutput>> = {
  MORNING_CUTOFF: runMorningCutoffJob,
  PG_EXPIRY: runPgExpiryJob,
  POD_CLEANUP: runPodCleanupJob,
  WHATSAPP_OUTBOX: runWhatsappOutboxJob,
  SHIFT_SHEET_EXPORT: runShiftSheetExportJob,
  DB_HYGIENE_CLEANUP: runDbHygieneCleanupJob,
  CAMPAIGN_DISPATCHER: runCampaignDispatcherJob,
};
