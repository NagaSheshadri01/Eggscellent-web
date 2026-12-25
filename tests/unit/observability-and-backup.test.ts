import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRedactedSentryEnvelope,
  captureServerAlert,
  captureServerException,
  parseSentryDsn,
} from "../../src/server/http/sentry";
import { logError } from "../../src/server/http/redact";
import {
  checkDailyCapacityAndOtpAlerts,
  createCronAlertHandler,
  redactCronValue,
  sendCronSentryEvent,
  type CronCapacityAlert,
} from "../../cron-worker/src/sentry";

const DSN = "https://pubkey123@o1.ingest.sentry.io/4242";
const MB = 1024 * 1024;

const okFetch = () => vi.fn(async (..._args: unknown[]) => new Response("{}", { status: 200 }));
const bodyOf = (f: ReturnType<typeof okFetch>): string => String((f.mock.calls[0]?.[1] as RequestInit).body);
const eventOf = (body: string): Record<string, unknown> => JSON.parse(body.split("\n")[2] ?? "{}");

const SECRETS =
  "otp=123456 PIN: 654321 Authorization: Bearer abc.def.ghi __Host-eg_session=tok123 api_key=sk_live_zzz phone +919876543210";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("web sentry", () => {
  it("parses DSNs with and without path prefix, rejects junk", () => {
    expect(parseSentryDsn(DSN)).toEqual({
      envelopeUrl: "https://o1.ingest.sentry.io/api/4242/envelope/",
      publicKey: "pubkey123",
      host: "o1.ingest.sentry.io",
      projectId: "4242",
    });
    expect(parseSentryDsn("https://k@host.example/sub/path/7")?.envelopeUrl).toBe(
      "https://host.example/sub/path/api/7/envelope/",
    );
    for (const bad of ["", "   ", "not a url", "https://host/1", undefined, null]) {
      expect(parseSentryDsn(bad)).toBeNull();
    }
  });

  it("builds a redacted 3-line envelope", async () => {
    const info = parseSentryDsn(DSN)!;
    const env = buildRedactedSentryEnvelope(
      {
        level: "error",
        message: SECRETS,
        exception: { type: "Error", value: SECRETS },
        tags: { note: SECRETS },
        extra: { flat_floor: "12B", building_street: "1 MG Road", phone: "+919876543210" },
      },
      info,
    );
    expect(env.split("\n")).toHaveLength(3);
    for (const leak of ["123456", "654321", "abc.def.ghi", "tok123", "sk_live_zzz", "12B", "1 MG Road", "9876543210"]) {
      expect(env).not.toContain(leak);
    }
    expect(env).toContain("+91******3210");
    const event = eventOf(env);
    expect(event.platform).toBe("node");
    expect(event.server_name).toBe("eggscellent-web");
    expect(event.environment).toBe("development");
  });

  it("sends envelope with auth header for exceptions and alerts", async () => {
    const f = okFetch();
    expect(await captureServerException("evt", new Error(SECRETS), { flat_floor: "9" }, { dsn: DSN, fetchImpl: f as unknown as typeof fetch })).toBe(true);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://o1.ingest.sentry.io/api/4242/envelope/");
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/x-sentry-envelope");
    expect(headers["X-Sentry-Auth"]).toBe(
      "Sentry sentry_version=7, sentry_client=eggscellent-web/1.0, sentry_key=pubkey123",
    );
    expect(bodyOf(f)).not.toContain("654321");

    const f2 = okFetch();
    expect(await captureServerAlert("K", SECRETS, "warning", {}, { dsn: DSN, fetchImpl: f2 as unknown as typeof fetch })).toBe(true);
    expect(bodyOf(f2)).not.toContain("tok123");
  });

  it("no-ops without DSN and swallows failures", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    const f = okFetch();
    expect(await captureServerException("e", new Error("x"), undefined, { fetchImpl: f as unknown as typeof fetch })).toBe(false);
    expect(f).not.toHaveBeenCalled();
    const f500 = vi.fn(async () => new Response("no", { status: 500 }));
    expect(await captureServerException("e", new Error("x"), undefined, { dsn: DSN, fetchImpl: f500 as unknown as typeof fetch })).toBe(false);
    const boom = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    });
    expect(await captureServerException("e", new Error("x"), undefined, { dsn: DSN, fetchImpl: boom as unknown as typeof fetch })).toBe(false);
  });

  it("logError dispatches to Sentry only when SENTRY_DSN is set", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    vi.stubEnv("SENTRY_DSN", "");
    logError("scope", new Error("x"));
    await Promise.resolve();
    expect(f).not.toHaveBeenCalled();
    vi.stubEnv("SENTRY_DSN", DSN);
    logError("scope", new Error("x"));
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
  });
});

describe("cron sentry", () => {
  it("redacts secrets and masks phones", async () => {
    const out = JSON.stringify(
      redactCronValue({ msg: SECRETS, flat_floor: "5", landmark: "x", address_snapshot: { a: 1 }, phone: "+919876543210" }),
    );
    for (const leak of ["123456", "654321", "abc.def.ghi", "tok123", "sk_live_zzz", "9876543210"]) {
      expect(out).not.toContain(leak);
    }
    expect(out).toContain("+91******3210");
    const f = okFetch();
    expect(await sendCronSentryEvent({ SENTRY_DSN: DSN }, { level: "error", message: SECRETS }, { fetchImpl: f as unknown as typeof fetch })).toBe(true);
    expect(bodyOf(f)).not.toContain("654321");
    expect(await sendCronSentryEvent({}, { level: "error", message: "x" }, { fetchImpl: f as unknown as typeof fetch })).toBe(false);
    const boom = vi.fn(async () => {
      throw new Error("net");
    });
    expect(await sendCronSentryEvent({ SENTRY_DSN: DSN }, { level: "error", message: "x" }, { fetchImpl: boom as unknown as typeof fetch })).toBe(false);
  });

  it("alert handler maps alert types to envelopes", async () => {
    const f = okFetch();
    const handler = createCronAlertHandler({ SENTRY_DSN: DSN }, { fetchImpl: f as unknown as typeof fetch });
    const types: CronCapacityAlert["type"][] = ["JOB_FAILED", "WHATSAPP_DEAD_LETTER", "DB_SIZE", "POD_STORAGE", "DAILY_OTP_VOLUME"];
    for (const type of types) await handler({ type, jobKey: "J", message: `${type} otp=111111` });
    expect(f).toHaveBeenCalledTimes(5);
    f.mock.calls.forEach((c, i) => {
      const body = String((c[1] as RequestInit).body);
      expect(body).toContain(types[i]!);
      expect(body).not.toContain("111111");
    });
  });
});

function fakeSupabase(otpCount: number, tree: Record<string, { id: string | null; name: string; size?: number }[]>) {
  return {
    from: () => {
      const q = {
        select: () => q,
        gte: async () => ({ count: otpCount, error: null }),
      };
      return q;
    },
    storage: {
      from: () => ({
        list: async (path: string) => ({
          data: (tree[path] ?? []).map((e) => ({ name: e.name, id: e.id, metadata: e.size === undefined ? null : { size: e.size } })),
          error: null,
        }),
      }),
    },
  } as never;
}

describe("capacity checks", () => {
  const run = (otp: number, tree: Parameters<typeof fakeSupabase>[1]) => {
    const alerts: CronCapacityAlert[] = [];
    return checkDailyCapacityAndOtpAlerts(fakeSupabase(otp, tree), {}, (a) => void alerts.push(a)).then((r) => ({ r, alerts }));
  };

  it("OTP alert only strictly above 500", async () => {
    expect((await run(500, {})).r.dailyOtpAlert).toBe(false);
    const { r, alerts } = await run(501, {});
    expect(r.dailyOtpAlert).toBe(true);
    expect(alerts[0]).toMatchObject({ type: "DAILY_OTP_VOLUME", details: { count: 501, threshold: 500 } });
  });

  it("POD alert at >= 700 MB across folders", async () => {
    const below = await run(0, {
      "": [{ id: null, name: "2026-01-01" }, { id: null, name: "2026-01-02" }],
      "2026-01-01": [{ id: "a", name: "a", size: 400 * MB }],
      "2026-01-02": [{ id: "b", name: "b", size: 300 * MB - 1 }],
    });
    expect(below.r.podStorageAlert).toBe(false);
    const at = await run(0, {
      "": [{ id: null, name: "2026-01-01" }, { id: null, name: "2026-01-02" }],
      "2026-01-01": [{ id: "a", name: "a", size: 400 * MB }],
      "2026-01-02": [{ id: "b", name: "b", size: 300 * MB }],
    });
    expect(at.r.podStorageAlert).toBe(true);
    expect(at.alerts[0]).toMatchObject({ type: "POD_STORAGE", details: { total_bytes: 700 * MB, threshold_bytes: 734003200 } });
  });
});

describe("daily-backup workflow contract", () => {
  const yml = readFileSync(".github/workflows/daily-backup.yml", "utf8");
  it("matches the PRD-169/170 contract", () => {
    expect(yml).toContain("cron: '30 22 * * *'");
    expect(yml).toContain("pg_dump --format=custom --schema=public --no-owner --no-privileges");
    expect(yml).toContain("age -r");
    expect(yml).toContain("AGE_PUBLIC_KEY");
    expect(yml).not.toContain("AGE_PRIVATE_KEY");
    expect(yml).toContain("%H%M%SZ");
    expect(yml).toContain(".dump.age");
    expect(yml).toContain("5432");
    expect(yml).toContain("retention-days: 7");
    expect(yml).toMatch(/if: always\(\)[\s\S]*rm -f backups\/\*\.dump/);
    expect(yml).toMatch(/permissions:\s*\n\s+contents: read/);
  });

  it("requires the IPv4 Session Pooler and a PGDG client never older than the server", () => {
    expect(yml).toContain("pooler\\.supabase\\.com:5432");
    expect(yml).toContain("grep -Eiq");
    expect(yml).toContain("apt.postgresql.org.sh");
    expect(yml).toContain("postgresql-client-17");
    expect(yml).not.toMatch(/postgresql-client(?![-\w])/);
    expect(yml).toContain('SHOW server_version_num;');
    expect(yml).toContain("postgresql-client-${SERVER_MAJOR}");
    expect(yml).toMatch(/^defaults:\s*\n\s+run:\s*\n\s+shell: bash/m);
    expect(yml).toContain("set -euo pipefail");
  });
});
