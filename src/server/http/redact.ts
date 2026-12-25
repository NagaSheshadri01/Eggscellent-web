import 'server-only';
import { maskIndianPhone, normalizeIndianPhone } from "../../shared/utils/phone";
import { captureServerException } from "./sentry";

const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;

// Compared without case, "_" or "-", so camelCase variants (turnstileToken) match too.
const normalizeKey = (key: string): string => key.toLowerCase().replace(/[_-]/g, "");

const SENSITIVE_KEYS = new Set(
  [
    "otp", "dev_otp", "otp_hash", "pin", "pin_encrypted", "password", "token", "token_hash",
    "nonce", "nonce_hash", "turnstile_token", "cookie", "set-cookie", "authorization",
    "x-api-key", "secret", "pepper", "service_role_key", "encryption_key", "hmac_key",
    "webhook_secret", "flat_floor", "building_street", "landmark", "street", "address_line",
    "recipient_name", "address_snapshot",
  ].map(normalizeKey),
);
const PHONE_KEYS = new Set(["phone", "mobile"]);

function scrubString(value: string): string {
  return value
    .replace(/\bAuthorization\s*[:=]\s*(?:Bearer|Basic)?\s*[A-Za-z0-9._~+/=-]+/gi, `Authorization: ${REDACTED}`)
    .replace(
      /\b(otp|dev_otp|pin|password|passcode|secret|api[_-]?key|token|flat_floor|building_street|landmark|address_line)\b(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,
      `$1$2${REDACTED}`,
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`)
    .replace(/((?:__Host-)?eg_(?:session|pin_gate))=[^;,\s"']+/g, `$1=${REDACTED}`)
    .replace(/\bv1:[A-Za-z0-9+/_=-]+:[A-Za-z0-9+/_=-]+/g, REDACTED)
    .replace(/\+91[6-9]\d{9}/g, (phone) => maskIndianPhone(phone));
}

export const redactString = (value: string): string => scrubString(value);

function redactEntry(key: string, value: unknown, seen: Set<object>, depth: number): unknown {
  const normalized = normalizeKey(key);
  if (SENSITIVE_KEYS.has(normalized)) return REDACTED;
  if (PHONE_KEYS.has(normalized) && value !== null && value !== undefined) {
    const raw = String(value);
    return maskIndianPhone(normalizeIndianPhone(raw) ?? raw);
  }
  return walk(value, seen, depth);
}

function walk(value: unknown, seen: Set<object>, depth: number): unknown {
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return `[${typeof value}]`;
  if (value === null || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[Binary ${value.byteLength} bytes]`;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "[Invalid Date]" : value.toISOString();
  }
  if (value instanceof URL) return scrubString(value.href);
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";

  // `seen` holds only the current ancestor chain, so shared references are not "circular".
  seen.add(value);
  const next = depth + 1;
  const fromEntries = (entries: Iterable<[unknown, unknown]>): Record<string, unknown> =>
    Object.fromEntries(
      Array.from(entries, ([k, v]) => [String(k), redactEntry(String(k), v, seen, next)]),
    );

  let result: unknown;
  if (Array.isArray(value)) {
    result = value.map((item) => walk(item, seen, next));
  } else if (value instanceof Set) {
    result = Array.from(value, (item) => walk(item, seen, next));
  } else if (value instanceof Headers || value instanceof Map) {
    result = fromEntries(value.entries());
  } else if (value instanceof Error) {
    result = fromEntries([
      ["name", value.name],
      ["message", value.message],
      ["stack", value.stack],
      ...(value.cause === undefined ? [] : [["cause", value.cause] as [string, unknown]]),
      ...Object.entries(value),
    ]);
  } else {
    result = fromEntries(Object.entries(value));
  }
  seen.delete(value);
  return result;
}

export function redactForLog(value: unknown): unknown {
  return walk(value, new Set(), 0);
}

function write(level: "info" | "warn" | "error", message: string, context?: unknown): void {
  console[level](
    JSON.stringify({
      level,
      timestamp: new Date().toISOString(),
      message: scrubString(message),
      ...(context === undefined ? {} : { context: redactForLog(context) }),
    }),
  );
}

export const logInfo = (message: string, context?: unknown): void => write("info", message, context);
export const logWarn = (message: string, context?: unknown): void => write("warn", message, context);
export const logError = (message: string, error?: unknown, context?: Record<string, unknown>): void => {
  write("error", message, error === undefined ? context : context === undefined ? error : { error, ...context });
  if (process.env.SENTRY_DSN) {
    try {
      void captureServerException(message, error, context).catch(() => undefined);
    } catch {
      // Observability must never break request handling.
    }
  }
};
