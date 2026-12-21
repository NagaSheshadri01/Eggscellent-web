/** Canonical Indian mobile helpers: `+91[6-9]\d{9}`. */

const CANONICAL_PHONE = /^\+91[6-9]\d{9}$/;
const ACCEPTED_PHONE = /^(?:\+91|91|0)?([6-9]\d{9})$/;

export function isCanonicalIndianPhone(value: unknown): value is string {
  return typeof value === "string" && CANONICAL_PHONE.test(value);
}

export function normalizeIndianPhone(raw: string): string | null {
  const match = ACCEPTED_PHONE.exec(raw.replace(/[\s\-()]/g, ""));
  return match?.[1] ? `+91${match[1]}` : null;
}

export function maskIndianPhone(phone: string): string {
  return isCanonicalIndianPhone(phone) ? `+91******${phone.slice(-4)}` : "**********";
}
