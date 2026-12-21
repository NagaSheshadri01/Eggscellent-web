import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorToResponse, HttpError, jsonError, jsonOk } from "@/server/http/errors";
import { logError, redactForLog } from "@/server/http/redact";
import {
  assertContentType,
  assertCsrfOrigin,
  BODY_CAPS,
  readBoundedBytes,
  readBoundedJson,
} from "@/server/http/request";

const APP = "https://eggs.example";
const NO_STORE = "private, no-store";

function post(headers: Record<string, string> = {}, body?: BodyInit): Request {
  return new Request(`${APP}/api/x`, { method: "POST", headers, body });
}

function chunked(size: number, chunkSize = 512, onCancel?: () => void): Request {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= size) return controller.close();
      const length = Math.min(chunkSize, size - sent);
      sent += length;
      controller.enqueue(new Uint8Array(length).fill(97));
    },
    cancel: onCancel,
  });
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };
  return new Request(`${APP}/api/x`, init);
}

function thrown(fn: () => void): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return undefined;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("errors", () => {
  it("builds the canonical envelope with no-store by default", async () => {
    const res = jsonError(409, "CONFLICT", "Nope.", { details: { a: 1 } });
    expect(res.status).toBe(409);
    expect(res.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(await res.json()).toEqual({
      error: { code: "CONFLICT", message: "Nope.", details: { a: 1 } },
    });
    expect(jsonOk({ ok: true }).headers.get("Cache-Control")).toBe(NO_STORE);
    const cached = jsonOk({}, { headers: { "Cache-Control": "s-maxage=60" } });
    expect(cached.headers.get("Cache-Control")).toBe("s-maxage=60");
  });

  it("maps HttpError and forces no-store", async () => {
    const res = errorToResponse(
      new HttpError(423, "PIN_LOCKED", "Locked.", {
        headers: { "Retry-After": "900", "Cache-Control": "public" },
      }),
    );
    expect(res.status).toBe(423);
    expect(res.headers.get("Retry-After")).toBe("900");
    expect(res.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(await res.json()).toEqual({ error: { code: "PIN_LOCKED", message: "Locked." } });
  });

  it("maps ZodError to 400 without echoing input", async () => {
    const parsed = z.object({ pin: z.string() }).strict().safeParse({ pin: 123456 });
    const res = errorToResponse(parsed.error);
    const text = await res.text();
    expect(res.status).toBe(400);
    expect(text).toContain("VALIDATION_ERROR");
    expect(text).toContain('"path":"pin"');
    expect(text).not.toContain("123456");
  });

  it("hides unknown error details", async () => {
    const res = errorToResponse(new Error("relation users does not exist"));
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(text).toContain("INTERNAL_ERROR");
    expect(text).not.toMatch(/relation|stack/i);
  });
});

describe("readBoundedBytes", () => {
  it.each([BODY_CAPS.PIN, BODY_CAPS.AUTH, BODY_CAPS.JSON_DEFAULT])(
    "accepts exactly %i chunked bytes and rejects one more",
    async (cap) => {
      const ok = chunked(cap);
      expect(ok.headers.get("content-length")).toBeNull();
      expect((await readBoundedBytes(ok, cap)).byteLength).toBe(cap);
      await expect(readBoundedBytes(chunked(cap + 1), cap)).rejects.toMatchObject({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      });
    },
  );

  it("cancels the stream on a 2 MB body", async () => {
    const onCancel = vi.fn();
    await expect(
      readBoundedBytes(chunked(2 * 1024 * 1024, 64 * 1024, onCancel)),
    ).rejects.toMatchObject({ status: 413 });
    expect(onCancel).toHaveBeenCalled();
  });

  it("fast-rejects a large Content-Length and does not trust a small one", async () => {
    await expect(
      readBoundedBytes(post({ "content-length": "5000" }, "a"), 10),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      readBoundedBytes(post({ "content-length": "1" }, "a".repeat(11)), 10),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("returns an empty array for a null body", async () => {
    expect(await readBoundedBytes(post())).toEqual(new Uint8Array(0));
  });
});

describe("content type and JSON", () => {
  const schema = z.object({ phone: z.string() }).strict();
  const json = { "content-type": "application/json" };

  it("checks only the media type, case-insensitively", () => {
    const req = post({ "content-type": "Application/JSON; charset=utf-8" });
    expect(() => assertContentType(req, "application/json")).not.toThrow();
    for (const type of ["text/plain", "multipart/form-data; boundary=x"]) {
      expect(
        thrown(() => assertContentType(post({ "content-type": type }), "application/json")),
      ).toMatchObject({ status: 415, code: "UNSUPPORTED_MEDIA_TYPE" });
    }
  });

  it("parses a valid strict body", async () => {
    await expect(readBoundedJson(post(json, '{"phone":"1"}'), schema)).resolves.toEqual({
      phone: "1",
    });
  });

  it.each(["{bad", "", '{"phone":"1","role":"ADMIN"}', '{"phone":1}'])(
    "rejects %j with 400",
    async (body) => {
      await expect(readBoundedJson(post(json, body), schema)).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION_ERROR",
      });
    },
  );

  it("honours maxBytes", async () => {
    await expect(
      readBoundedJson(post(json, '{"phone":"1"}'), schema, { maxBytes: 4 }),
    ).rejects.toMatchObject({ status: 413 });
  });
});

describe("assertCsrfOrigin", () => {
  const mismatch = { status: 403, code: "ORIGIN_MISMATCH" };

  it("accepts a matching Origin, or a matching Referer when Origin is absent", () => {
    expect(() => assertCsrfOrigin(post({ origin: APP }), APP)).not.toThrow();
    expect(() => assertCsrfOrigin(post({ referer: `${APP}/cart?a=1` }), APP)).not.toThrow();
    vi.stubEnv("APP_ORIGIN", `${APP}/`);
    expect(() => assertCsrfOrigin(post({ origin: APP }))).not.toThrow();
  });

  it.each<Record<string, string>>([
    { origin: "https://evil.example", referer: `${APP}/cart` },
    { origin: "null", referer: `${APP}/cart` },
    { origin: "", referer: `${APP}/cart` },
    { referer: "not a url" },
    { referer: "https://evil.example/" },
    {},
  ])("rejects %j", (headers) => {
    expect(thrown(() => assertCsrfOrigin(post(headers), APP))).toMatchObject(mismatch);
  });

  it("fails closed without a valid expected origin", () => {
    for (const value of ["", "not a url"]) {
      vi.stubEnv("APP_ORIGIN", value);
      expect(thrown(() => assertCsrfOrigin(post({ origin: APP })))).toMatchObject(mismatch);
    }
  });
});

describe("redaction", () => {
  it("strips secrets and addresses and masks phones", () => {
    const out = JSON.stringify(
      redactForLog({
        OTP: "111222",
        dev_otp: "333444",
        pin: "555666",
        turnstileToken: "ts-secret",
        service_role_key: "srk-secret",
        address_snapshot: { city: "hidden-city" },
        items: [{ flat_floor: "4B", recipient_name: "Asha" }],
        headers: new Headers({ Authorization: "Basic abc", Cookie: "eg_session=zzz" }),
        note: "v1:aXY=:Y2lwaGVy Bearer tok.en __Host-eg_pin_gate=gate123; eg_session=sess456",
        phone: "9876541234",
        text: "call +919876541234 now",
      }),
    );
    for (const secret of [
      "111222", "333444", "555666", "ts-secret", "srk-secret", "hidden-city", "4B", "Asha",
      "Basic abc", "zzz", "aXY", "Y2lwaGVy", "tok.en", "gate123", "sess456", "9876541234",
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out.match(/\+91\*{6}1234/g)).toHaveLength(2);
  });

  it("handles cycles, shared references, depth and errors", () => {
    const shared = { n: 1 };
    const node: Record<string, unknown> = { a: shared, b: shared, big: 1n };
    node.self = node;
    expect(redactForLog(node)).toEqual({ a: shared, b: shared, big: "1", self: "[Circular]" });

    let deep: unknown = "leaf";
    for (let i = 0; i < 50; i++) deep = { deep };
    expect(JSON.stringify(redactForLog(deep))).toContain("[Truncated]");

    const err = new Error("dup +919876541234", { cause: { token: "t0k" } });
    Object.assign(err, { pin: "555666" });
    const out = JSON.stringify(redactForLog(err));
    expect(out).toContain("+91******1234");
    expect(out).not.toMatch(/9876541234|t0k|555666/);
  });

  it("emits one redacted JSON line", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logError("failed for +919876541234", { password: "pw" });
    expect(JSON.parse(String(spy.mock.calls[0]?.[0]))).toMatchObject({
      level: "error",
      message: "failed for +91******1234",
      context: { password: "[REDACTED]" },
    });
  });
});
