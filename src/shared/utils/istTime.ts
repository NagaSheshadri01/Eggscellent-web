/**
 * Host-timezone-independent IST helpers (PRD-003, PRD-059).
 * IST is a fixed UTC+05:30 with no DST, so shifting the epoch and reading UTC fields is exact.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function istIsoString(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString();
}

function parseIstDate(istDate: string): number {
  const epoch = /^\d{4}-\d{2}-\d{2}$/.test(istDate) ? Date.parse(`${istDate}T00:00:00Z`) : NaN;
  // Round-trip rejects rollovers such as 2026-02-30.
  if (Number.isNaN(epoch) || new Date(epoch).toISOString().slice(0, 10) !== istDate) {
    throw new RangeError("Expected a valid YYYY-MM-DD date");
  }
  return epoch;
}

export function formatIstDate(date: Date = new Date()): string {
  return istIsoString(date).slice(0, 10);
}

export function formatIstTime(date: Date = new Date()): string {
  return istIsoString(date).slice(11, 19);
}

export function addIstDays(istDate: string, days: number): string {
  if (!Number.isSafeInteger(days)) {
    throw new RangeError("Days must be an integer");
  }
  return new Date(parseIstDate(istDate) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Apr 1–Mar 31 financial year as `YYYY-YY`. A string input is an IST calendar date. */
export function getIndianFinancialYear(input: Date | string = new Date()): string {
  let istDate: string;
  if (typeof input === "string") {
    parseIstDate(input);
    istDate = input;
  } else {
    istDate = formatIstDate(input);
  }
  const year = Number(istDate.slice(0, 4));
  const startYear = Number(istDate.slice(5, 7)) >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}
