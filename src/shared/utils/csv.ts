/** RFC-4180 CSV serializer with spreadsheet formula-injection neutralization (PRD-162, PRD-182). */

export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_LEADER = /^[\s\u0000-\u001f]*[=+\-@]/;

/** Prefix a single quote when a cell could be evaluated as a formula by Excel/Sheets. */
export function neutralizeCsvFormula(raw: string): string {
  if (raw.length === 0) return raw;
  if (raw.startsWith("\t") || raw.startsWith("\r") || FORMULA_LEADER.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

export function escapeCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  // Finite numbers are data, not text: a legitimate negative amount must stay numeric.
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : neutralizeCsvFormula(String(value));
  return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function serializeCsvRow(cells: readonly CsvCell[]): string {
  return cells.map(escapeCsvCell).join(",");
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly CsvCell[])[],
  options: { bom?: boolean } = {},
): string {
  const lines = [serializeCsvRow(headers), ...rows.map(serializeCsvRow)];
  return `${options.bom ? "\uFEFF" : ""}${lines.join("\r\n")}\r\n`;
}
