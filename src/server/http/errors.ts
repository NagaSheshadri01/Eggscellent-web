import 'server-only';
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export const PRIVATE_NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

export interface HttpErrorOptions {
  details?: Record<string, unknown>;
  headers?: HeadersInit;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly headers?: HeadersInit;

  constructor(status: number, code: string, message: string, options: HttpErrorOptions = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers;
  }
}

function withNoStore(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
  }
  return headers;
}

export function jsonOk<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, { ...init, headers: withNoStore(init?.headers) });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  options: HttpErrorOptions = {},
): NextResponse {
  const { details, headers } = options;
  return NextResponse.json(
    { error: { code, message, ...(details ? { details } : {}) } },
    { status, headers: withNoStore(headers) },
  );
}

export function errorToResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) {
    const headers = new Headers(err.headers);
    headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
    return jsonError(err.status, err.code, err.message, { details: err.details, headers });
  }
  if (err instanceof ZodError) {
    const issues = err.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      code: issue.code,
      message: issue.message,
    }));
    return jsonError(400, "VALIDATION_ERROR", "Request validation failed.", {
      details: { issues },
    });
  }
  return jsonError(500, "INTERNAL_ERROR", "Something went wrong. Please try again.");
}
