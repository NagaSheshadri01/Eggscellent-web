// Self-contained: no imports from src/*, next/* or cloudflare:workers.
import type { SupabaseClient } from "@supabase/supabase-js";

export const CRON_CAPACITY_THRESHOLDS = {
  DB_SIZE_BYTES: 350 * 1024 * 1024,
  POD_STORAGE_BYTES: 700 * 1024 * 1024,
  DAILY_OTP_VOLUME: 500,
  OUTBOX_DEAD_LETTER_FAILED: 10,
} as const;

const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;
const SENTRY_TIMEOUT_MS = 3000;

const norm = (key: string): string => key.toLowerCase().replace(/[_-]/g, "");
const SENSITIVE_KEYS = new Set(
  [
    "otp", "dev_otp", "otp_hash", "pin", "pin_encrypted", "password", "token", "token_hash", "nonce",
    "turnstile_token", "cookie", "set-cookie", "authorization", "x-api-key", "apikey", "secret", "pepper",
    "service_role_key", "encryption_key", "hmac_key", "webhook_secret", "flat_floor", "building_street",
    "landmark", "street", "address_line", "recipient_name", "address_snapshot",
  ].map(norm),
);

export function redactCronString(text: string): string {
  return text
    .replace(/\bAuthorization\s*[:=]\s*(?:Bearer|Basic)?\s*[A-Za-z0-9._~+/=-]+/gi, `Authorization: ${REDACTED}`)
    .replace(
      /\b(otp|dev_otp|pin|password|passcode|secret|api[_-]?key|token|flat_floor|building_street|landmark|address_line)\b(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,
      `$1$2${REDACTED}`,
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`)
    .replace(/((?:__Host-)?eg_(?:session|pin_gate))=[^;,\s"']+/g, `$1=${REDACTED}`)
    .replace(/\bv1:[A-Za-z0-9+/_=-]+:[A-Za-z0-9+/_=-]+/g, REDACTED)
    .replace(/\+91[6-9]\d{9}/g, maskPhone);
}

function maskPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 4 ? `+91******${digits.slice(-4)}` : REDACTED;
}

function walk(value: unknown, seen: Set<object>, depth: number): unknown {
  if (typeof value === "string") return redactCronString(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return `[${typeof value}]`;
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";
  seen.add(value);
  let out: unknown;
  if (Array.isArray(value)) {
    out = value.map((item) => walk(item, seen, depth + 1));
  } else {
    const entries: [string, unknown][] =
      value instanceof Error
        ? [["name", value.name], ["message", value.message], ["stack", value.stack], ...Object.entries(value)]
        : Object.entries(value);
    out = Object.fromEntries(
      entries.map(([k, v]) => {
        const nk = norm(k);
        if (SENSITIVE_KEYS.has(nk)) return [k, REDACTED];
        if ((nk === "phone" || nk === "mobile") && v !== null && v !== undefined) return [k, maskPhone(String(v))];
        return [k, walk(v, seen, depth + 1)];
      }),
    );
  }
  seen.delete(value);
  return out;
}

export function redactCronValue(value: unknown): unknown {
  return walk(value, new Set(), 0);
}

export interface CronSentryEnv {
  SENTRY_DSN?: string;
  APP_ENV?: string;
}

export interface CronSentryPayload {
  level: "warning" | "error" | "fatal";
  message: string;
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

interface Dsn {
  envelopeUrl: string;
  publicKey: string;
  host: string;
  projectId: string;
}

function parseDsn(dsn: string | undefined): Dsn | null {
  if (!dsn || !dsn.trim()) return null;
  try {
    const url = new URL(dsn.trim());
    if (url.protocol !== "https:" || !url.username) return null;
    const segments = url.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!projectId) return null;
    const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
    return { envelopeUrl: `https://${url.host}${prefix}/api/${projectId}/envelope/`, publicKey: url.username, host: url.host, projectId };
  } catch {
    return null;
  }
}

export async function sendCronSentryEvent(
  env: CronSentryEnv,
  payload: CronSentryPayload,
  options?: { fetchImpl?: typeof fetch },
): Promise<boolean> {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SENTRY_TIMEOUT_MS);
  try {
    const eventId = crypto.randomUUID().replace(/-/g, "");
    const sentAt = new Date().toISOString();
    const tags = redactCronValue(payload.tags ?? {}) as Record<string, unknown>;
    const event = {
      event_id: eventId,
      timestamp: sentAt,
      platform: "node",
      level: payload.level,
      server_name: "eggscellent-cron-worker",
      environment: env.APP_ENV ?? "development",
      message: redactCronValue(payload.message),
      tags: Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])),
      extra: redactCronValue(payload.extra ?? {}),
    };
    const body = [
      JSON.stringify({ event_id: eventId, sent_at: sentAt, dsn: `https://${dsn.publicKey}@${dsn.host}/${dsn.projectId}` }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(event),
    ].join("\n");
    const doFetch = options?.fetchImpl ?? fetch;
    const res = await doFetch(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=eggscellent-cron/1.0, sentry_key=${dsn.publicKey}`,
      },
      body,
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface CronCapacityAlert {
  type: "JOB_FAILED" | "WHATSAPP_DEAD_LETTER" | "STALE_MARKETING_FAILED" | "DB_SIZE" | "POD_STORAGE" | "DAILY_OTP_VOLUME";
  jobKey: string;
  message: string;
  details?: Record<string, string | number | boolean | null>;
}

const ALERT_LEVEL: Record<CronCapacityAlert["type"], "warning" | "error"> = {
  JOB_FAILED: "error",
  WHATSAPP_DEAD_LETTER: "warning",
  STALE_MARKETING_FAILED: "warning",
  DB_SIZE: "warning",
  POD_STORAGE: "warning",
  DAILY_OTP_VOLUME: "warning",
};

export function createCronAlertHandler(
  env: CronSentryEnv,
  options?: { fetchImpl?: typeof fetch },
): (alert: CronCapacityAlert) => Promise<void> {
  return async (alert) => {
    await sendCronSentryEvent(
      env,
      {
        level: ALERT_LEVEL[alert.type] ?? "warning",
        message: `${alert.type}: ${alert.message}`,
        tags: { alert: alert.type, job_key: alert.jobKey },
        extra: { ...(alert.details ?? {}) },
      },
      options,
    );
  };
}

/* ───────────── Daily capacity + OTP volume checks ───────────── */

interface StorageEntry {
  name: string;
  id?: string | null;
  metadata?: { size?: number } | null;
}

type CapacitySupabase = SupabaseClient;

export interface CapacityCheckResult {
  dailyOtpCount: number;
  dailyOtpAlert: boolean;
  podStorageBytes: number;
  podStorageAlert: boolean;
}

const STORAGE_PAGE = 500;
const STORAGE_MAX_PAGES = 200;

async function sumPodBytes(supabase: CapacitySupabase): Promise<number> {
  const bucket = supabase.storage.from("pod-photos");
  let total = 0;
  let pages = 0;
  const folders: string[] = [];

  const listAll = async (path: string, onFile: (e: StorageEntry) => void, onFolder: (e: StorageEntry) => void) => {
    for (let offset = 0; pages < STORAGE_MAX_PAGES; offset += STORAGE_PAGE) {
      pages += 1;
      const { data, error } = await bucket.list(path, { limit: STORAGE_PAGE, offset });
      const listed = data as StorageEntry[] | null;
      if (error) throw new Error("pod-photos list failed");
      const entries = listed ?? [];
      for (const entry of entries) {
        if (entry.id === null || entry.id === undefined) onFolder(entry);
        else onFile(entry);
      }
      if (entries.length < STORAGE_PAGE) break;
    }
  };

  await listAll("", (e) => { total += e.metadata?.size ?? 0; }, (e) => { folders.push(e.name); });
  for (const folder of folders) {
    if (pages >= STORAGE_MAX_PAGES) break;
    await listAll(folder, (e) => { total += e.metadata?.size ?? 0; }, () => undefined);
  }
  return total;
}

export async function checkDailyCapacityAndOtpAlerts(
  supabase: CapacitySupabase,
  _env: CronSentryEnv,
  onAlert: (alert: CronCapacityAlert) => void | Promise<void>,
  now: Date = new Date(),
): Promise<CapacityCheckResult> {
  const since24hIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const result: CapacityCheckResult = { dailyOtpCount: 0, dailyOtpAlert: false, podStorageBytes: 0, podStorageAlert: false };

  const { count, error } = await supabase
    .from("otp_challenges")
    .select("*", { count: "exact", head: true })
    .gte("created_at", since24hIso);
  if (!error) {
    result.dailyOtpCount = count ?? 0;
    if (result.dailyOtpCount > CRON_CAPACITY_THRESHOLDS.DAILY_OTP_VOLUME) {
      result.dailyOtpAlert = true;
      await onAlert({
        type: "DAILY_OTP_VOLUME",
        jobKey: "CAPACITY_CHECK",
        message: "Daily OTP volume exceeded 500 in the last 24 hours",
        details: { count: result.dailyOtpCount, threshold: CRON_CAPACITY_THRESHOLDS.DAILY_OTP_VOLUME },
      });
    }
  }

  result.podStorageBytes = await sumPodBytes(supabase);
  if (result.podStorageBytes >= CRON_CAPACITY_THRESHOLDS.POD_STORAGE_BYTES) {
    result.podStorageAlert = true;
    await onAlert({
      type: "POD_STORAGE",
      jobKey: "CAPACITY_CHECK",
      message: "POD photo storage reached the 700 MB threshold",
      details: { total_bytes: result.podStorageBytes, threshold_bytes: CRON_CAPACITY_THRESHOLDS.POD_STORAGE_BYTES },
    });
  }
  return result;
}
