/** Integer-paise money helpers (PRD-003, PRD-139). Never does float rupee arithmetic. */

export function assertSafePaise(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new RangeError("Amount must be a safe integer number of paise");
  }
}

export function assertNonNegativePaise(value: unknown): asserts value is number {
  assertSafePaise(value);
  if (value < 0) {
    throw new RangeError("Amount in paise must not be negative");
  }
}

function splitPaise(paise: number) {
  assertSafePaise(paise);
  const absolute = Math.abs(paise);
  const fraction = absolute % 100;
  return {
    sign: paise < 0 ? "-" : "",
    rupees: (absolute - fraction) / 100,
    fraction: String(fraction).padStart(2, "0"),
  };
}

export function paiseToRupeesString(paise: number): string {
  const { sign, rupees, fraction } = splitPaise(paise);
  return `${sign}${rupees}.${fraction}`;
}

const rupeeGrouping = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function formatInr(
  paise: number,
  options: { suppressZeroDecimals?: boolean } = {},
): string {
  const { sign, rupees, fraction } = splitPaise(paise);
  const decimals = options.suppressZeroDecimals && fraction === "00" ? "" : `.${fraction}`;
  return `${sign}₹${rupeeGrouping.format(rupees)}${decimals}`;
}
