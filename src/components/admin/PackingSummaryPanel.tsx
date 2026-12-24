'use client';

import { useState } from 'react';
import type { listAdminOrders } from '@/server/domain/admin-orders.service';

type SlotOption = Awaited<ReturnType<typeof listAdminOrders>>['slots'][number];

export interface PackingSummaryItem {
  variant_id: string;
  product_name: string;
  variant_label: string;
  net_quantity: string | number | null;
  batch_number: string | null;
  total_packs: number;
  unassigned_packs: number;
  assigned_packs: number;
  out_for_delivery_packs: number;
  order_count: number;
}

export interface PackingSummary {
  delivery_date: string;
  slot: { id: string; name: string };
  order_counts: { total: number; confirmed: number; assigned: number; out_for_delivery: number };
  total_packs: number;
  items: PackingSummaryItem[];
}

const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-bold uppercase text-muted';
const td = 'px-3 py-2 align-top text-sm';

export function PackingSummaryTable({ summary }: { summary: PackingSummary }) {
  const c = summary.order_counts;
  const pills: Array<[string, number]> = [
    ['Total', c.total],
    ['Unassigned', c.confirmed],
    ['Assigned', c.assigned],
    ['Out for Delivery', c.out_for_delivery],
  ];
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        {pills.map(([label, n]) => (
          <span key={label} className="rounded-md bg-pale-green px-3 py-1 text-xs font-bold">
            {label}: {n}
          </span>
        ))}
        <span className="rounded-md bg-pale-yellow px-3 py-1 text-xs font-bold">Total Packs: {summary.total_packs}</span>
      </div>
      {summary.items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No active orders to pack for this date and slot.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Product</th>
                <th className={th}>Variant</th>
                <th className={th}>Net Qty</th>
                <th className={th}>Batch #</th>
                <th className={th}>Unassigned</th>
                <th className={th}>Assigned</th>
                <th className={th}>Out for Delivery</th>
                <th className={th}>Orders</th>
                <th className={th}>Total Packs</th>
              </tr>
            </thead>
            <tbody>
              {summary.items.map((i) => (
                <tr key={`${i.variant_id}:${i.batch_number ?? ''}`} className="border-b border-line">
                  <td className={td}>{i.product_name}</td>
                  <td className={td}>{i.variant_label}</td>
                  <td className={td}>{i.net_quantity ?? '—'}</td>
                  <td className={td}>{i.batch_number ?? '—'}</td>
                  <td className={td}>{i.unassigned_packs}</td>
                  <td className={td}>{i.assigned_packs}</td>
                  <td className={td}>{i.out_for_delivery_packs}</td>
                  <td className={td}>{i.order_count}</td>
                  <td className={`${td} font-bold`}>{i.total_packs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function PackingSummaryPanel({
  slots,
  defaultDateIst,
  initialSummary,
}: {
  slots: readonly SlotOption[];
  defaultDateIst: string;
  initialSummary?: PackingSummary | null;
}) {
  const [date, setDate] = useState(defaultDateIst);
  const [slotId, setSlotId] = useState(slots[0]?.id ?? '');
  const [summary, setSummary] = useState<PackingSummary | null>(initialSummary ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!date || !slotId) {
      setError('Choose a delivery date and slot.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ delivery_date: date, slot_id: slotId });
      const res = await fetch(`/api/admin/orders/packing-summary?${qs.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setError('Could not load the packing summary.');
        return;
      }
      setSummary((await res.json()) as PackingSummary);
    } catch {
      setError('Network error while loading the packing summary.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label="SQL Packing Summary" className="rounded-md border border-line bg-white p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-xs font-bold">
          Delivery date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 rounded-md border border-line px-2 py-1 text-sm font-normal"
          />
        </label>
        <label className="flex flex-col text-xs font-bold">
          Slot
          <select
            value={slotId}
            onChange={(e) => setSlotId(e.target.value)}
            className="mt-1 rounded-md border border-line px-2 py-1 text-sm font-normal"
          >
            {slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white hover:bg-forest-hover disabled:opacity-60"
        >
          {loading ? 'Loading…' : 'Load SQL Packing Summary'}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {summary ? <PackingSummaryTable summary={summary} /> : null}
    </section>
  );
}

export default PackingSummaryPanel;
