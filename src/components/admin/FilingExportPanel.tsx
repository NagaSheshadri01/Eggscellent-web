'use client';

import { useState } from 'react';
import { formatInr } from '@/shared/utils/money';

export interface AdminFilingSummary {
  from_date: string;
  to_date: string;
  mode: 'GST' | 'ITR4';
  place_of_supply: string;
  gstr1_table_8: {
    exempt_total_paise: number;
    taxable_total_paise: number;
    cgst_total_paise: number;
    sgst_total_paise: number;
  };
  gstr1_table_12: { hsn_code: string; total_packs: number; total_value_paise: number };
  gstr1_table_13: {
    first_invoice_number: string | null;
    last_invoice_number: string | null;
    total_issued: number;
    cancelled_count: number;
  };
  itr4_turnover: {
    gross_delivered_paise: number;
    digital_paise: number;
    cash_paise: number;
    cash_percentage: number;
  };
}

export interface FilingSlotOption {
  id: string;
  name: string;
}

export const MAX_GSTR1_SPAN_DAYS = 92 as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export function buildShiftSheetExportUrl(deliveryDate: string, slotId?: string): string {
  const qs = new URLSearchParams({ delivery_date: deliveryDate });
  if (slotId) qs.set('slot_id', slotId);
  return `/api/admin/orders/shift-sheet?${qs.toString()}`;
}

export function buildGstr1ExportUrl(fromDate: string, toDate: string): string {
  return `/api/admin/orders/gstr1-export?${new URLSearchParams({ from_date: fromDate, to_date: toDate }).toString()}`;
}

export function buildFilingSummaryUrl(fromDate: string, toDate: string, mode: 'GST' | 'ITR4'): string {
  return `/api/admin/orders/filing-summary?${new URLSearchParams({ from_date: fromDate, to_date: toDate, mode }).toString()}`;
}

/** Inclusive day count between two YYYY-MM-DD dates; 0 when invalid or reversed. */
export function countInclusiveIstDays(fromDate: string, toDate: string): number {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(fromDate) || !re.test(toDate)) return 0;
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  return Math.round((to - from) / DAY_MS) + 1;
}

export function fyStartFor(dateIst: string): string {
  const year = Number(dateIst.slice(0, 4));
  const month = Number(dateIst.slice(5, 7));
  return `${month >= 4 ? year : year - 1}-04-01`;
}

function fyEndFor(dateIst: string): string {
  return `${Number(fyStartFor(dateIst).slice(0, 4)) + 1}-03-31`;
}

const field = 'mt-1 rounded-md border border-line bg-white px-2 py-1 text-sm font-normal';
const linkBtn = 'inline-block rounded-md bg-forest px-4 py-2 text-sm font-bold text-white';
const card = 'rounded-md border border-line bg-white p-3 text-sm';

export function FilingSummaryCards({ summary }: { summary: AdminFilingSummary }) {
  const t8 = summary.gstr1_table_8;
  const t12 = summary.gstr1_table_12;
  const t13 = summary.gstr1_table_13;
  const itr = summary.itr4_turnover;
  return (
    <section aria-label="GST and ITR-4 SQL summary" className="space-y-2">
      <p className="text-sm font-bold">
        Place of Supply: {summary.place_of_supply} · {summary.from_date} → {summary.to_date} ({summary.mode})
      </p>
      <div className="grid gap-2 md:grid-cols-2">
        <div className={card}>
          <h3 className="font-bold">GSTR-1 Table 8 &amp; GSTR-3B 3.1(c) (B2C Exempt)</h3>
          <p>Exempt: {formatInr(t8.exempt_total_paise)}</p>
          <p className="text-xs text-muted">
            Taxable {formatInr(t8.taxable_total_paise)} · CGST {formatInr(t8.cgst_total_paise)} · SGST{' '}
            {formatInr(t8.sgst_total_paise)}
          </p>
        </div>
        <div className={card}>
          <h3 className="font-bold">GSTR-1 Table 12 (B2C HSN {t12.hsn_code})</h3>
          <p>{t12.total_packs} packs</p>
          <p>{formatInr(t12.total_value_paise)}</p>
        </div>
        <div className={card}>
          <h3 className="font-bold">GSTR-1 Table 13 (Documents Issued)</h3>
          <p>
            {t13.first_invoice_number && t13.last_invoice_number
              ? `${t13.first_invoice_number} to ${t13.last_invoice_number}`
              : 'None'}
          </p>
          <p>
            {t13.total_issued} issued · {t13.cancelled_count} cancelled
          </p>
        </div>
        <div className={card}>
          <h3 className="font-bold">ITR-4 Turnover Split (Digital vs. Cash)</h3>
          <p>Gross: {formatInr(itr.gross_delivered_paise)}</p>
          <p>Digital (WALLET + ONLINE_PG): {formatInr(itr.digital_paise)}</p>
          <p>Cash (COD + PAID_OFFLINE): {formatInr(itr.cash_paise)}</p>
          <p>
            Cash share: {itr.cash_percentage}%{' '}
            <span className="text-xs text-muted">(5% cash-receipt threshold)</span>
          </p>
        </div>
      </div>
    </section>
  );
}

export function FilingExportPanel({
  actorRole,
  slots,
  defaultDateIst,
  initialSummary = null,
}: {
  actorRole: 'OPERATIONS_STAFF' | 'SUPER_ADMIN';
  slots: readonly FilingSlotOption[];
  defaultDateIst: string;
  initialSummary?: AdminFilingSummary | null;
}) {
  const [deliveryDate, setDeliveryDate] = useState(defaultDateIst);
  const [slotId, setSlotId] = useState('');
  const [mode, setMode] = useState<'GST' | 'ITR4'>(initialSummary?.mode ?? 'GST');
  const [fromDate, setFromDate] = useState(initialSummary?.from_date ?? `${defaultDateIst.slice(0, 8)}01`);
  const [toDate, setToDate] = useState(initialSummary?.to_date ?? defaultDateIst);
  const [summary, setSummary] = useState<AdminFilingSummary | null>(initialSummary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const span = countInclusiveIstDays(fromDate, toDate);
  const csvOk = fromDate <= toDate && span > 0 && span <= MAX_GSTR1_SPAN_DAYS;

  async function loadSummary(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(buildFilingSummaryUrl(fromDate, toDate, mode), {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? 'Failed to load the filing summary.');
        return;
      }
      setSummary((await res.json()) as AdminFilingSummary);
    } catch {
      setError('Network error while loading the filing summary.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label="Exports and GST/ITR-4" className="space-y-4 rounded-md border border-line bg-pale-green p-3">
      <div className="space-y-2">
        <h2 className="font-display text-lg font-extrabold">Morning Shift Sheet</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-xs font-bold">
            Delivery date
            <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className={field} />
          </label>
          <label className="flex flex-col text-xs font-bold">
            Slot
            <select value={slotId} onChange={(e) => setSlotId(e.target.value)} className={field}>
              <option value="">All Slots</option>
              {slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <a href={buildShiftSheetExportUrl(deliveryDate, slotId || undefined)} download className={linkBtn}>
            Download Morning Shift Sheet CSV
          </a>
        </div>
        <p className="text-xs text-muted">Runs the Phase 1–4 on-demand SQL CSV export for the chosen shift.</p>
      </div>

      {actorRole === 'SUPER_ADMIN' ? (
        <div className="space-y-2">
          <h2 className="font-display text-lg font-extrabold">GST / ITR-4 Filing</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div role="radiogroup" aria-label="Filing mode" className="flex gap-3 text-sm font-bold">
              <label className="flex items-center gap-1">
                <input type="radio" name="filing-mode" checked={mode === 'GST'} onChange={() => setMode('GST')} />
                GST (≤ 92 days)
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" name="filing-mode" checked={mode === 'ITR4'} onChange={() => setMode('ITR4')} />
                ITR-4 (Financial Year)
              </label>
            </div>
            <label className="flex flex-col text-xs font-bold">
              From
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={field} />
            </label>
            <label className="flex flex-col text-xs font-bold">
              To
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={field} />
            </label>
            {mode === 'ITR4' ? (
              <button
                type="button"
                onClick={() => {
                  setFromDate(fyStartFor(defaultDateIst));
                  setToDate(fyEndFor(defaultDateIst));
                }}
                className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
              >
                Current FY (Apr–Mar)
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void loadSummary()}
              disabled={loading}
              className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
            >
              {loading ? 'Loading…' : 'Load 4-Line SQL Summary'}
            </button>
          </div>

          {error ? (
            <p role="alert" className="rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
              {error}
            </p>
          ) : null}
          {summary ? <FilingSummaryCards summary={summary} /> : null}

          <div className="space-y-1">
            {csvOk ? (
              <a href={buildGstr1ExportUrl(fromDate, toDate)} download className={linkBtn}>
                Download 14-Col GSTR-1 CSV
              </a>
            ) : (
              <>
                <span
                  aria-disabled="true"
                  className="inline-block cursor-not-allowed rounded-md bg-disabled px-4 py-2 text-sm font-bold text-white"
                >
                  Download 14-Col GSTR-1 CSV
                </span>
                {span > MAX_GSTR1_SPAN_DAYS ? (
                  <p className="text-xs font-semibold text-cutoff">
                    GSTR-1 CSV is limited to 92 days per export; narrow the date range to download.
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default FilingExportPanel;
