import { describe, expect, it } from "vitest";
import {
  logoutSchema,
  otpRequestSchema,
  otpVerifySchema,
  pinVerifySchema,
  updateMeSchema,
} from "@/shared/schemas/auth";
import {
  addIstDays,
  formatIstDate,
  formatIstTime,
  getIndianFinancialYear,
} from "@/shared/utils/istTime";
import {
  assertNonNegativePaise,
  assertSafePaise,
  formatInr,
  paiseToRupeesString,
} from "@/shared/utils/money";
import { isCanonicalIndianPhone, maskIndianPhone, normalizeIndianPhone } from "@/shared/utils/phone";

describe("money", () => {
  it("converts paise to an exact rupee string", () => {
    expect(paiseToRupeesString(0)).toBe("0.00");
    expect(paiseToRupeesString(5)).toBe("0.05");
    expect(paiseToRupeesString(12345)).toBe("123.45");
    expect(paiseToRupeesString(-5)).toBe("-0.05");
    expect(paiseToRupeesString(Number.MAX_SAFE_INTEGER)).toBe("90071992547409.91");
  });

  it("formats with Indian lakh grouping", () => {
    expect(formatInr(0)).toBe("₹0.00");
    expect(formatInr(12345678)).toBe("₹1,23,456.78");
    expect(formatInr(10000000, { suppressZeroDecimals: true })).toBe("₹1,00,000");
    expect(formatInr(10050, { suppressZeroDecimals: true })).toBe("₹100.50");
    expect(formatInr(-500)).toBe("-₹5.00");
  });

  it("rejects floats, non-finite values and negatives", () => {
    for (const value of [1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "100"]) {
      expect(() => assertSafePaise(value)).toThrow(RangeError);
      expect(() => assertNonNegativePaise(value)).toThrow(RangeError);
    }
    expect(() => assertSafePaise(-1)).not.toThrow();
    expect(() => assertNonNegativePaise(-1)).toThrow(RangeError);
    expect(() => assertNonNegativePaise(0)).not.toThrow();
    expect(() => formatInr(99.9)).toThrow(RangeError);
  });
});

describe("istTime", () => {
  it("rolls over to the next IST day at 18:30 UTC", () => {
    const before = new Date("2026-12-31T18:29:59Z");
    const after = new Date("2026-12-31T18:30:00Z");
    expect([formatIstDate(before), formatIstTime(before)]).toEqual(["2026-12-31", "23:59:59"]);
    expect([formatIstDate(after), formatIstTime(after)]).toEqual(["2027-01-01", "00:00:00"]);
  });

  it("adds days across month, leap-year and year boundaries", () => {
    expect(addIstDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addIstDays("2028-02-28", 2)).toBe("2028-03-01");
    expect(addIstDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addIstDays("2027-01-01", -1)).toBe("2026-12-31");
  });

  it("rejects invalid dates and fractional days", () => {
    expect(() => addIstDays("2026-02-30", 1)).toThrow(RangeError);
    expect(() => addIstDays("2026-2-3", 1)).toThrow(RangeError);
    expect(() => addIstDays("2026-02-03", 0.5)).toThrow(RangeError);
  });

  it("switches financial year on 1 April IST", () => {
    expect(getIndianFinancialYear("2027-03-31")).toBe("2026-27");
    expect(getIndianFinancialYear("2027-04-01")).toBe("2027-28");
    expect(getIndianFinancialYear(new Date("2027-03-31T18:29:59Z"))).toBe("2026-27");
    expect(getIndianFinancialYear(new Date("2027-03-31T18:30:00Z"))).toBe("2027-28");
    expect(getIndianFinancialYear("2099-04-01")).toBe("2099-00");
  });
});

describe("phone", () => {
  it("normalizes accepted variants", () => {
    for (const raw of [
      "9876543210",
      "09876543210",
      "919876543210",
      "+919876543210",
      " +91 (98765) 43-210 ",
    ]) {
      expect(normalizeIndianPhone(raw)).toBe("+919876543210");
    }
    expect(normalizeIndianPhone("9123456789")).toBe("+919123456789");
  });

  it("rejects prefixes 0-5 and malformed input", () => {
    for (let digit = 0; digit <= 5; digit += 1) {
      expect(normalizeIndianPhone(`+91${digit}876543210`)).toBeNull();
      expect(isCanonicalIndianPhone(`+91${digit}876543210`)).toBe(false);
    }
    for (const raw of ["", "987654321", "98765432100", "+19876543210", "98765abcde"]) {
      expect(normalizeIndianPhone(raw)).toBeNull();
    }
    expect(isCanonicalIndianPhone("9876543210")).toBe(false);
  });

  it("masks all but the last 4 digits", () => {
    expect(maskIndianPhone("+919876541234")).toBe("+91******1234");
    expect(maskIndianPhone("9876541234")).toBe("**********");
  });
});

describe("auth schemas", () => {
  const challenge_id = "3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a3b";

  it("accepts valid payloads and canonicalizes the phone", () => {
    expect(otpRequestSchema.parse({ phone: "98765 43210", turnstile_token: "t" }).phone).toBe(
      "+919876543210",
    );
    expect(
      otpVerifySchema.safeParse({ challenge_id, phone: "+919876543210", otp: "012345" }).success,
    ).toBe(true);
    expect(pinVerifySchema.safeParse({ pin: "000000" }).success).toBe(true);
    expect(logoutSchema.safeParse({}).success).toBe(true);
    expect(logoutSchema.safeParse({ all_devices: true }).success).toBe(true);
    expect(
      updateMeSchema.safeParse({ full_name: "Asha", accept_terms: { policy_version: "v1" } })
        .success,
    ).toBe(true);
  });

  it("rejects unknown keys on every schema", () => {
    const role = { role: "SUPER_ADMIN" };
    const cases = [
      [otpRequestSchema, { phone: "9876543210", turnstile_token: "t" }],
      [otpVerifySchema, { challenge_id, phone: "9876543210", otp: "123456" }],
      [pinVerifySchema, { pin: "123456" }],
      [logoutSchema, {}],
      [updateMeSchema, { full_name: "Asha" }],
    ] as const;
    for (const [schema, valid] of cases) {
      expect(schema.safeParse({ ...valid, ...role }).success).toBe(false);
    }
    expect(updateMeSchema.safeParse(role).success).toBe(false);
    expect(
      updateMeSchema.safeParse({ accept_terms: { policy_version: "v1", ...role } }).success,
    ).toBe(false);
  });

  it("rejects invalid phone, OTP and PIN values", () => {
    expect(
      otpRequestSchema.safeParse({ phone: "5876543210", turnstile_token: "t" }).success,
    ).toBe(false);
    for (const code of ["12345", "1234567", "12a456", " 123456", 123456]) {
      expect(
        otpVerifySchema.safeParse({ challenge_id, phone: "9876543210", otp: code }).success,
      ).toBe(false);
      expect(pinVerifySchema.safeParse({ pin: code }).success).toBe(false);
    }
  });

  it("keeps marketing consent unbundled and never defaulted", () => {
    const terms = updateMeSchema.parse({ accept_terms: { policy_version: "v1" } });
    expect(terms).not.toHaveProperty("marketing_whatsapp_opt_in");
    expect(updateMeSchema.parse({ marketing_whatsapp_opt_in: false })).toEqual({
      marketing_whatsapp_opt_in: false,
    });
    expect(updateMeSchema.safeParse({ accept_terms: true }).success).toBe(false);
    expect(updateMeSchema.safeParse({}).success).toBe(false);
  });
});
