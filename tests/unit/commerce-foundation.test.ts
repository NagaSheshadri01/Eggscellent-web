import { afterEach, describe, expect, it } from "vitest";
import {
  accountDeletionRequestSchema,
  cartItemsSchema,
  cartQuoteSchema,
  createAddressSchema,
  createSubscriptionSchema,
  idempotencyKeySchema,
  istDateSchema,
  markNotificationsReadSchema,
  oneTimeCheckoutSchema,
  paginationQuerySchema,
  updateAddressSchema,
  updateSubscriptionAddressSchema,
  updateSubscriptionSchema,
  sanitizeNotificationLink,
  upsertLedgerOverrideSchema,
  walletTopupSchema,
} from "@/shared/schemas/commerce";
import {
  assertServiceableCoordinates,
  evaluatePointAgainstZones,
  validateServiceZoneGeometry,
  type ServiceZone,
} from "@/server/domain/geo.service";
import { HttpError } from "@/server/http/errors";
import { StubPaymentGateway, getPaymentGateway, isStubPaymentAllowed } from "@/server/integrations/payment.adapter";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const item = { variant_id: U1, quantity: 2 };

const address = {
  tag: "Home", recipient_name: "Asha", flat_floor: "4B", building_street: "Lake View Rd",
  pincode: "500010", lat: 17.52, lng: 78.5,
};
const checkout = {
  items: [item], address_id: U1, slot_id: U2, delivery_date: "2026-12-25",
  handover_mode: "DOORSTEP_DROP", payment_mode: "WALLET", expected_total_paise: 1000, idempotency_key: "key-12345678",
};

describe("commerce primitives", () => {
  it("validates dates, keys, pagination", () => {
    expect(istDateSchema.safeParse("2026-02-28").success).toBe(true);
    expect(istDateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(istDateSchema.safeParse("26-02-01").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
    expect(idempotencyKeySchema.parse("  abcdefgh  ")).toBe("abcdefgh");
    expect(paginationQuerySchema.parse({}).limit).toBe(25);
    expect(paginationQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });
  it("cart items reject duplicates, >20, empty, bad qty", () => {
    expect(cartItemsSchema.safeParse([item]).success).toBe(true);
    expect(cartItemsSchema.safeParse([item, item]).success).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => ({
      variant_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      quantity: 1,
    }));
    expect(cartItemsSchema.safeParse(many).success).toBe(false);
    expect(cartItemsSchema.safeParse(many.slice(0, 20)).success).toBe(true);
    expect(cartItemsSchema.safeParse([]).success).toBe(false);
    expect(cartItemsSchema.safeParse([{ ...item, quantity: 51 }]).success).toBe(false);
  });
});

describe("addresses", () => {
  it("create: valid, strict, Null Island, ranges, pincode", () => {
    expect(createAddressSchema.safeParse(address).success).toBe(true);
    expect(createAddressSchema.safeParse({ ...address, landmark: null, is_default: true }).success).toBe(true);
    expect(createAddressSchema.safeParse({ ...address, extra: 1 }).success).toBe(false);
    expect(createAddressSchema.safeParse({ ...address, lat: 0, lng: 0 }).success).toBe(false);
    expect(createAddressSchema.safeParse({ ...address, lat: 91 }).success).toBe(false);
    expect(createAddressSchema.safeParse({ ...address, lng: Infinity }).success).toBe(false);
    expect(createAddressSchema.safeParse({ ...address, pincode: "012345" }).success).toBe(false);
  });
  it("update: needs a field, paired lat/lng, no Null Island", () => {
    expect(updateAddressSchema.safeParse({}).success).toBe(false);
    expect(updateAddressSchema.safeParse({ tag: "Work" }).success).toBe(true);
    expect(updateAddressSchema.safeParse({ lat: 17.5 }).success).toBe(false);
    expect(updateAddressSchema.safeParse({ lng: 78.5 }).success).toBe(false);
    expect(updateAddressSchema.safeParse({ lat: 17.5, lng: 78.5 }).success).toBe(true);
    expect(updateAddressSchema.safeParse({ lat: 0, lng: 0 }).success).toBe(false);
    expect(updateAddressSchema.safeParse({ tag: "x", bogus: 1 }).success).toBe(false);
  });
});

describe("checkout, quote, wallet", () => {
  it("quote", () => {
    const q = { items: [item], address_id: U1, slot_id: U2, delivery_date: "2026-12-25" };
    expect(cartQuoteSchema.safeParse(q).success).toBe(true);
    expect(cartQuoteSchema.safeParse({ ...q, x: 1 }).success).toBe(false);
  });
  it("one-time checkout rejects PAID_OFFLINE and unknown keys", () => {
    expect(oneTimeCheckoutSchema.safeParse(checkout).success).toBe(true);
    for (const m of ["COD", "ONLINE_PG"]) {
      expect(oneTimeCheckoutSchema.safeParse({ ...checkout, payment_mode: m }).success).toBe(true);
    }
    expect(oneTimeCheckoutSchema.safeParse({ ...checkout, payment_mode: "PAID_OFFLINE" }).success).toBe(false);
    expect(oneTimeCheckoutSchema.safeParse({ ...checkout, handover_mode: "LEAVE" }).success).toBe(false);
    expect(oneTimeCheckoutSchema.safeParse({ ...checkout, expected_total_paise: -1 }).success).toBe(false);
    expect(oneTimeCheckoutSchema.safeParse({ ...checkout, extra: 1 }).success).toBe(false);
  });
  it("wallet topup", () => {
    const k = "topup-12345";
    expect(walletTopupSchema.safeParse({ amount_paise: 50000, idempotency_key: k }).success).toBe(true);
    expect(walletTopupSchema.safeParse({ amount_paise: 0, idempotency_key: k }).success).toBe(false);
    expect(walletTopupSchema.safeParse({ amount_paise: 1.5, idempotency_key: k }).success).toBe(false);
    expect(walletTopupSchema.safeParse({ amount_paise: 100, idempotency_key: k, x: 1 }).success).toBe(false);
  });
});

describe("subscriptions", () => {
  const sub = {
    variant_id: U1, frequency: "DAILY", quantity: 1, handover_mode: "HAND_TO_HAND",
    start_date: "2026-12-26", address_id: U2,
  };
  const custom = { ...sub, frequency: "CUSTOM_WEEKDAYS" };
  it("create enforces weekdays_mask iff CUSTOM_WEEKDAYS", () => {
    expect(createSubscriptionSchema.safeParse(sub).success).toBe(true);
    expect(createSubscriptionSchema.safeParse(custom).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...custom, weekdays_mask: [1, 3] }).success).toBe(true);
    expect(createSubscriptionSchema.safeParse({ ...custom, weekdays_mask: [] }).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...custom, weekdays_mask: [1, 1] }).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...custom, weekdays_mask: [7] }).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...sub, weekdays_mask: [1] }).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ ...sub, x: 1 }).success).toBe(false);
  });
  it("update branching", () => {
    const p = (b: object) => updateSubscriptionSchema.safeParse(b).success;
    expect(p({ action: "PAUSE", orphan_addon_action: "CANCEL" })).toBe(true);
    expect(p({ action: "CANCEL", orphan_addon_action: "KEEP_ONE_TIME" })).toBe(true);
    expect(p({ action: "RESUME", orphan_addon_action: "CANCEL" })).toBe(false);
    expect(p({ action: "RESUME", effective_resume_date: "2026-12-30" })).toBe(true);
    expect(p({ action: "PAUSE", effective_resume_date: "2026-12-30" })).toBe(false);
    expect(p({ action: "STOP" })).toBe(false);
  });
  it("address update", () => {
    expect(updateSubscriptionAddressSchema.safeParse({ address_id: U1 }).success).toBe(true);
    expect(updateSubscriptionAddressSchema.safeParse({ address_id: U1, x: 1 }).success).toBe(false);
  });
  it("ledger override branching", () => {
    const ok = (b: object) => upsertLedgerOverrideSchema.safeParse({ delivery_date: "2026-12-27", ...b }).success;
    expect(ok({ override_type: "SKIP", subscription_id: U1 })).toBe(true);
    expect(ok({ override_type: "SKIP", subscription_id: U1, quantity: 0 })).toBe(true);
    expect(ok({ override_type: "SKIP", subscription_id: U1, quantity: 2 })).toBe(false);
    expect(ok({ override_type: "SKIP" })).toBe(false);
    expect(ok({ override_type: "QTY_CHANGE", subscription_id: U1, quantity: 3 })).toBe(true);
    expect(ok({ override_type: "QTY_CHANGE", subscription_id: U1, quantity: 0 })).toBe(false);
    expect(ok({ override_type: "QTY_CHANGE", quantity: 3 })).toBe(false);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2, quantity: 1 })).toBe(true);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2, quantity: 1, subscription_id: U1 })).toBe(false);
    expect(ok({ override_type: "ONE_TIME_ADDON", quantity: 1 })).toBe(false);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2, quantity: 51 })).toBe(false);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2, quantity: 0 })).toBe(true);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2, quantity: -1 })).toBe(false);
    expect(ok({ override_type: "ONE_TIME_ADDON", variant_id: U2 })).toBe(false);
  });
  it("sanitizeNotificationLink rejects control chars, backslashes and staff portals", () => {
    for (const bad of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/\x00/orders", "/\\evil.com", "/admin", "/admin/orders", "/delivery", "/delivery/shifts", "//evil.com", "https://evil.com", "", null, undefined]) {
      expect(sanitizeNotificationLink(bad as string | null | undefined)).toBeNull();
    }
    for (const good of ["/orders", "/wallet", "/subscriptions/calendar"]) expect(sanitizeNotificationLink(good)).toBe(good);
  });
});

describe("notifications & deletion", () => {
  it("mark read union", () => {
    expect(markNotificationsReadSchema.safeParse({ mark_all: true }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ mark_all: false }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ notification_ids: [U1, U2] }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ notification_ids: [] }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ mark_all: true, notification_ids: [U1] }).success).toBe(false);
  });
  it("account deletion", () => {
    expect(accountDeletionRequestSchema.safeParse({ confirm: true }).success).toBe(true);
    expect(accountDeletionRequestSchema.safeParse({ confirm: false }).success).toBe(false);
    expect(accountDeletionRequestSchema.safeParse({}).success).toBe(false);
    expect(accountDeletionRequestSchema.safeParse({ confirm: true, x: 1 }).success).toBe(false);
  });
});

// Seeded Alwal & Kompally polygon + hub (supabase/migrations/seed.sql).
const seeded: ServiceZone = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Alwal & Kompally",
  hub_lat: 17.516,
  hub_lng: 78.495,
  polygon_geojson: {
    type: "Polygon",
    coordinates: [[[78.455, 17.485], [78.535, 17.485], [78.545, 17.52], [78.535, 17.56], [78.465, 17.56], [78.45, 17.52], [78.455, 17.485]]],
  },
};

describe("geo.service", () => {
  it("hits seeded zone with accurate hub distance ([lng, lat] order)", () => {
    const east = evaluatePointAgainstZones(17.516, 78.505, [seeded]);
    expect(east).toMatchObject({ serviceable: true, serviceZoneId: seeded.id, serviceZoneName: "Alwal & Kompally" });
    // 0.01 deg lng at lat 17.516 ≈ 1.06 km
    if (east.serviceable) expect(east.distanceKm).toBeCloseTo(1.06, 1);
    const north = evaluatePointAgainstZones(17.526, 78.495, [seeded]);
    expect(north.serviceable).toBe(true);
    // 0.01 deg lat ≈ 1.11 km
    if (north.serviceable) expect(north.distanceKm).toBeCloseTo(1.11, 1);
    expect(evaluatePointAgainstZones(17.516, 78.495, [seeded])).toMatchObject({ serviceable: true, distanceKm: 0 });
  });
  it("misses outside points, swapped coords, empty zone list", () => {
    expect(evaluatePointAgainstZones(17.385, 78.4867, [seeded])).toEqual({ serviceable: false });
    expect(evaluatePointAgainstZones(78.505, 17.516, [seeded])).toEqual({ serviceable: false });
    expect(evaluatePointAgainstZones(17.516, 78.505, [])).toEqual({ serviceable: false });
    expect(evaluatePointAgainstZones(NaN, 78.5, [seeded])).toEqual({ serviceable: false });
  });
  it("multi-zone: lowest distance wins, tie-break by id", () => {
    const near: ServiceZone = { ...seeded, id: "b-zone", name: "Near", hub_lat: 17.516, hub_lng: 78.504 };
    const far: ServiceZone = { ...seeded, id: "a-zone", name: "Far", hub_lat: 17.53, hub_lng: 78.48 };
    expect(evaluatePointAgainstZones(17.516, 78.505, [far, near])).toMatchObject({ serviceZoneId: "b-zone" });
    const t1: ServiceZone = { ...seeded, id: "z-zone" };
    const t2: ServiceZone = { ...seeded, id: "a-zone" };
    expect(evaluatePointAgainstZones(17.516, 78.505, [t1, t2])).toMatchObject({ serviceZoneId: "a-zone" });
  });
  it("validateServiceZoneGeometry", () => {
    expect(() => validateServiceZoneGeometry(seeded.polygon_geojson, 17.516, 78.495)).not.toThrow();
    const mp = { type: "MultiPolygon", coordinates: [(seeded.polygon_geojson as { coordinates: unknown[] }).coordinates] };
    expect(() => validateServiceZoneGeometry(mp, 17.516, 78.495)).not.toThrow();
    const thrown = (g: unknown, lat = 17.5, lng = 78.5): unknown => {
      try {
        validateServiceZoneGeometry(g, lat, lng);
      } catch (e) {
        return e;
      }
      return null;
    };
    const unclosed = { type: "Polygon", coordinates: [[[78, 17], [79, 17], [79, 18], [78, 18]]] };
    const tri = { type: "Polygon", coordinates: [[[78, 17], [79, 17], [78, 17]]] };
    const oor = { type: "Polygon", coordinates: [[[78, 17], [79, 17], [79, 95], [78, 17]]] };
    for (const g of [unclosed, tri, oor, { type: "Point", coordinates: [1, 2] }, null]) {
      const e = thrown(g);
      expect(e).toBeInstanceOf(HttpError);
      expect(e).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    }
    expect(thrown(seeded.polygon_geojson, 91, 78)).toMatchObject({ status: 400 });
    expect(thrown(seeded.polygon_geojson, NaN, 78)).toMatchObject({ status: 400 });
  });
  it("assertServiceableCoordinates throws 422 outside zones", async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = "http://127.0.0.1:1";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify([seeded]), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    try {
      await expect(assertServiceableCoordinates(17.385, 78.4867)).rejects.toMatchObject({
        status: 422,
        code: "OUT_OF_SERVICE_AREA",
        message: expect.stringMatching(/Alwal.*Kompally/),
      });
      await expect(assertServiceableCoordinates(17.516, 78.505)).resolves.toMatchObject({ serviceable: true });
    } finally {
      globalThis.fetch = origFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });
});

describe("payment.adapter", () => {
  const meta = (purpose: "ORDER" | "WALLET_TOPUP") => ({ purpose, ref_id: U1, user_id: U2 });
  it("createOrder for ORDER and WALLET_TOPUP", async () => {
    const gw = new StubPaymentGateway();
    expect(gw.providerName).toBe("stub");
    for (const p of ["ORDER", "WALLET_TOPUP"] as const) {
      const r = await gw.createOrder({ receipt: "rcpt-1", amountPaise: 4500, currency: "INR", metadata: meta(p) });
      expect(r.providerOrderId).toMatch(/^stub_order_/);
      expect(r).toMatchObject({ amountPaise: 4500, currency: "INR" });
    }
  });
  it("createPaymentLink", async () => {
    const r = await new StubPaymentGateway().createPaymentLink({
      receipt: "r", amountPaise: 100, currency: "INR", description: "Eggs",
      customerPhone: "+919876543210", metadata: meta("ORDER"),
    });
    expect(r.providerLinkId).toMatch(/^stub_link_/);
    expect(r.url).toContain(r.providerLinkId);
  });
  it("TIMEOUT / FAILED simulation", async () => {
    const input = { receipt: "r", amountPaise: 100, currency: "INR" as const, metadata: meta("ORDER") };
    await expect(new StubPaymentGateway({ outcome: "TIMEOUT" }).createOrder(input)).rejects.toMatchObject({ code: "GATEWAY_TIMEOUT" });
    await expect(new StubPaymentGateway({ outcome: "FAILED" }).createOrder(input)).rejects.toMatchObject({ code: "PAYMENT_FAILED" });
    await expect(
      new StubPaymentGateway({ outcome: "FAILED" }).createPaymentLink({ ...input, description: "d", customerPhone: "+919876543210" }),
    ).rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });
  it("verifyWebhookSignature", async () => {
    const secret = "test-secret";
    const gw = new StubPaymentGateway({ webhookSecret: secret });
    const body = JSON.stringify({ event: "payment.captured", id: "p1" });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))).toString("hex");
    expect(await gw.verifyWebhookSignature(body, sig)).toBe(true);
    expect(await gw.verifyWebhookSignature(new TextEncoder().encode(body), sig.toUpperCase())).toBe(true);
    expect(await gw.verifyWebhookSignature(body + " ", sig)).toBe(false);
    expect(await gw.verifyWebhookSignature(body, "0".repeat(64))).toBe(false);
    expect(await gw.verifyWebhookSignature(body, "not-hex")).toBe(false);
    expect(await gw.verifyWebhookSignature(body, null)).toBe(false);
    expect(await new StubPaymentGateway().verifyWebhookSignature(body, sig)).toBe(false);
  });
  describe("stub payment fail-closed guards", () => {
    const prevEnv = process.env.APP_ENV;
    afterEach(() => {
      if (prevEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevEnv;
    });

    it.each(["development", "staging", "test"])("isStubPaymentAllowed(%s) is true", (env) => {
      expect(isStubPaymentAllowed(env)).toBe(true);
    });
    it.each([undefined, "", "prod", "production", "Development"])("isStubPaymentAllowed(%s) is false", (env) => {
      delete process.env.APP_ENV;
      expect(isStubPaymentAllowed(env)).toBe(false);
    });
    it("isStubPaymentAllowed() reads process.env.APP_ENV when no argument is given", () => {
      process.env.APP_ENV = "staging";
      expect(isStubPaymentAllowed()).toBe(true);
      process.env.APP_ENV = "production";
      expect(isStubPaymentAllowed()).toBe(false);
      delete process.env.APP_ENV;
      expect(isStubPaymentAllowed()).toBe(false);
    });
    it("factory returns stub singleton in an allowed env", () => {
      process.env.APP_ENV = "test";
      expect(getPaymentGateway()).toBeInstanceOf(StubPaymentGateway);
      expect(getPaymentGateway()).toBe(getPaymentGateway());
    });
    it.each([undefined, "production"])("factory throws 503 PAYMENT_GATEWAY_UNAVAILABLE when APP_ENV=%s", (env) => {
      if (env === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = env;
      try {
        getPaymentGateway();
        throw new Error("expected getPaymentGateway to throw");
      } catch (e) {
        expect(e).toBeInstanceOf(HttpError);
        expect((e as HttpError).status).toBe(503);
        expect((e as HttpError).code).toBe("PAYMENT_GATEWAY_UNAVAILABLE");
      }
    });
  });
});
