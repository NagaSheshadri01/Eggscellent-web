import 'server-only';
import type { z } from "zod";
import { HttpError } from "./errors";

export const BODY_CAPS = {
  PIN: 1024,
  AUTH: 2048,
  ADDRESS: 4096,
  CHECKOUT: 16 * 1024,
  JSON_DEFAULT: 32 * 1024,
  PG_WEBHOOK: 64 * 1024,
  MEDIA_OR_WHATSAPP: 1024 * 1024,
} as const;

function payloadTooLarge(): HttpError {
  return new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
}

export async function readBoundedBytes(
  request: Request,
  maxBytes: number = BODY_CAPS.JSON_DEFAULT,
): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) throw payloadTooLarge();
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // Not awaited: a slow or failing source must not delay or replace the 413.
      void reader.cancel().catch(() => undefined);
      throw payloadTooLarge();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function assertContentType(
  request: Request,
  expected: "application/json" | "multipart/form-data",
): void {
  const mediaType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== expected) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", `Content-Type must be ${expected}.`);
  }
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError(400, "VALIDATION_ERROR", "Request body is not valid JSON.");
  }
}

export async function readBoundedJson<T>(
  request: Request,
  schema: z.ZodType<T>,
  options: { maxBytes?: number } = {},
): Promise<T> {
  assertContentType(request, "application/json");
  const result = schema.safeParse(parseJson(await readBoundedBytes(request, options.maxBytes)));
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      code: issue.code,
      message: issue.message,
    }));
    throw new HttpError(400, "VALIDATION_ERROR", "Request validation failed.", {
      details: { issues },
    });
  }
  return result.data;
}

function httpOrigin(value: string | null | undefined): string | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
}

export function assertCsrfOrigin(request: Request, expectedOrigin?: string): void {
  const expected = httpOrigin(expectedOrigin ?? process.env.APP_ORIGIN);
  const origin = request.headers.get("origin");
  // Referer is consulted only when the Origin header is entirely absent.
  const actual = origin ?? httpOrigin(request.headers.get("referer"));
  if (expected === null || actual !== expected) {
    throw new HttpError(403, "ORIGIN_MISMATCH", "Request origin is not allowed.");
  }
}
