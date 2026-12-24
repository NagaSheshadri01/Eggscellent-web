'use client';

import { useRef, useState } from 'react';
import type { getShiftCodOverview } from '@/server/domain/export.service';
import { parseInrToPaise } from '@/components/admin/ManualWalletModal';
import { formatInr } from '@/shared/utils/money';

export type ShiftCodOverview = Awaited<ReturnType<typeof getShiftCodOverview>>;

export interface CodPartnerOption {
  id: string;
  full_name: string;
}
export interface CodSlotOption {
  id: string;
  name: string;
}

const field = 'mt-1 rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-bold uppercase text-muted';
const td = 'px-3 py-2 align-top text-sm';

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

export function OpenShiftOrdersBlocker({ orders }: { orders: ShiftCodOverview['open_orders'] }) {
  return (
    <div role="alert" className="rounded-md border-2 border-red-700 bg-red-600 p-3 text-sm font-bold text-white">
      <p>
        Hub COD settlement is blocked until every order in this (Partner, Date, Slot) shift reaches a terminal state.
      </p>
      {orders.length > 0 ? (
        <ul className="mt-2 space-y-1 font-semibold">
          {orders.map((o) => (
            <li key={o.id}>
              {o.order_number} · {o.status} · {o.payment_mode} · {formatInr(o.total_amount_paise)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function SettlementWavesTable({ waves }: { waves: ShiftCodOverview['settlement_waves'] }) {
  if (waves.length === 0) {
    return (
      <p className="rounded-md border border-line bg-white p-4 text-sm text-muted">
        No settlement waves recorded yet for this shift.
      </p>
    );
  }
  const ordered = [...waves].reverse();
  const numberById = new Map(ordered.map((w, i) => [w.id, i + 1]));
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-white">
      <table className="w-full min-w-[720px] border-collapse">
        <thead>
          <tr className="border-b border-line">
            <th className={th}>Wave #</th>
            <th className={th}>Settled at</th>
            <th className={th}>Status</th>
            <th className={th}>Calculated COD</th>
            <th className={th}>Collected COD</th>
            <th className={th}>Shortfall note</th>
            <th className={th}>Settled by</th>
          </tr>
        </thead>
        <tbody>
          {waves.map((w) => (
            <tr key={w.id} className="border-b border-line">
              <td className={td}>Wave #{numberById.get(w.id)}</td>
              <td className={td}>{w.settled_at}</td>
              <td className={td}>
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                    w.status === 'SHORTFALL' ? 'bg-pale-yellow text-cutoff' : 'bg-pale-green'
                  }`}
                >
                  {w.status}
                </span>
              </td>
              <td className={td}>{formatInr(w.calculated_cod_paise)}</td>
              <td className={td}>{formatInr(w.collected_cod_paise)}</td>
              <td className={td}>{w.shortfall_note ?? '—'}</td>
              <td className={td}>{w.settled_by_name ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ShiftCodSettlementCard({
  overview,
  collected,
  onCollectedChange,
  status,
  onStatusChange,
  shortfallNote,
  onShortfallNoteChange,
  onSubmit,
  submitting = false,
}: {
  overview: ShiftCodOverview;
  collected: string;
  onCollectedChange?: (value: string) => void;
  status: 'RECONCILED' | 'SHORTFALL';
  onStatusChange?: (value: 'RECONCILED' | 'SHORTFALL') => void;
  shortfallNote: string;
  onShortfallNoteChange?: (value: string) => void;
  onSubmit?: () => void;
  submitting?: boolean;
}) {
  const unsettled = overview.unsettled_cod_total_paise;
  const collectedPaise = parseInrToPaise(collected);
  const shortfall = collectedPaise === null ? null : Math.max(0, unsettled - collectedPaise);
  const noteOk = status !== 'SHORTFALL' || shortfallNote.trim().length >= 3;
  const canSubmit = overview.can_settle && collectedPaise !== null && noteOk && !submitting;
  return (
    <section aria-label="Unsettled COD" className="space-y-3 rounded-md border border-line bg-white p-3">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p className="rounded-md bg-pale-green p-2">
          Unsettled DELIVERED COD: <span className="font-bold">{formatInr(unsettled)}</span>
        </p>
        <p className="rounded-md bg-pale-green p-2">
          Unsettled orders: <span className="font-bold">{overview.unsettled_cod_count}</span>
        </p>
      </div>

      {overview.unsettled_cod_orders.length > 0 ? (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Order</th>
                <th className={th}>Invoice</th>
                <th className={th}>Amount</th>
                <th className={th}>Delivered at</th>
              </tr>
            </thead>
            <tbody>
              {overview.unsettled_cod_orders.map((o) => (
                <tr key={o.id} className="border-b border-line">
                  <td className={td}>{o.order_number}</td>
                  <td className={td}>{o.invoice_number ?? '—'}</td>
                  <td className={td}>{formatInr(o.total_amount_paise)}</td>
                  <td className={td}>{o.delivered_at ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No unsettled DELIVERED COD orders for this shift.</p>
      )}

      <p className="text-xs text-muted">
        Multi-wave shift: once this wave closes, any later Express or Manual orders for the same shift can be settled
        cleanly in a subsequent wave.
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-xs font-bold">
          Cash Collected (₹)
          <input
            type="text"
            inputMode="decimal"
            value={collected}
            onChange={(e) => onCollectedChange?.(e.target.value)}
            className={field}
          />
        </label>
        <button
          type="button"
          onClick={() => onCollectedChange?.((unsettled / 100).toFixed(2))}
          className="rounded-md border border-line px-3 py-2 text-sm font-bold"
        >
          Match Exact COD Sum
        </button>
      </div>
      {collected.trim() !== '' && collectedPaise === null ? (
        <p className="text-xs font-semibold text-cutoff">Enter a valid amount with at most 2 decimals.</p>
      ) : null}

      <div role="radiogroup" aria-label="Settlement status" className="flex flex-wrap gap-4 text-sm font-bold">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="cod-status"
            value="RECONCILED"
            checked={status === 'RECONCILED'}
            onChange={() => onStatusChange?.('RECONCILED')}
          />
          RECONCILED — Cash Collected / Done
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="cod-status"
            value="SHORTFALL"
            checked={status === 'SHORTFALL'}
            onChange={() => onStatusChange?.('SHORTFALL')}
          />
          SHORTFALL
        </label>
      </div>

      {status === 'SHORTFALL' ? (
        <div className="space-y-2">
          <p className="rounded-md bg-pale-yellow p-2 text-sm font-semibold text-cutoff">
            Shortfall: {formatInr(shortfall ?? 0)}
          </p>
          <label className="flex flex-col text-xs font-bold">
            Shortfall note (required, min 3 characters)
            <textarea
              value={shortfallNote}
              onChange={(e) => onShortfallNoteChange?.(e.target.value)}
              rows={2}
              maxLength={500}
              className={field}
            />
          </label>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => onSubmit?.()}
        disabled={!canSubmit}
        className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:bg-disabled"
      >
        {submitting ? 'Settling…' : 'Settle COD Wave'}
      </button>
    </section>
  );
}

async function readError(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return { code: body?.error?.code ?? 'ERROR', message: body?.error?.message ?? 'Request failed.' };
}

export function CodShiftsClient({
  deliveryPartners,
  slots,
  defaultDateIst,
  initialOverview = null,
}: {
  deliveryPartners: readonly CodPartnerOption[];
  slots: readonly CodSlotOption[];
  defaultDateIst: string;
  initialOverview?: ShiftCodOverview | null;
}) {
  const [partnerId, setPartnerId] = useState(initialOverview?.partner.id ?? deliveryPartners[0]?.id ?? '');
  const [shiftDate, setShiftDate] = useState(initialOverview?.shift_date ?? defaultDateIst);
  const [slotId, setSlotId] = useState(initialOverview?.slot.id ?? slots[0]?.id ?? '');
  const [overview, setOverview] = useState<ShiftCodOverview | null>(initialOverview);
  const [collected, setCollected] = useState(
    initialOverview ? (initialOverview.unsettled_cod_total_paise / 100).toFixed(2) : '',
  );
  const [status, setStatus] = useState<'RECONCILED' | 'SHORTFALL'>('RECONCILED');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  async function load(): Promise<void> {
    if (!partnerId || !slotId || !shiftDate) {
      setError('Select a partner, date, and slot.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ partner_id: partnerId, shift_date: shiftDate, slot_id: slotId });
      const res = await fetch(`/api/admin/cod-shifts?${qs.toString()}`, { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) {
        setError((await readError(res)).message);
        return;
      }
      const next = (await res.json()) as ShiftCodOverview;
      setOverview(next);
      setBlocked(false);
      setCollected((next.unsettled_cod_total_paise / 100).toFixed(2));
    } catch {
      setError('Network error while loading shift COD.');
    } finally {
      setLoading(false);
    }
  }

  async function submit(): Promise<void> {
    const collectedPaise = parseInrToPaise(collected);
    if (!overview || collectedPaise === null) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const payload = {
      partner_id: partnerId,
      shift_date: shiftDate,
      slot_id: slotId,
      collected_paise: collectedPaise,
      status,
      shortfall_note: status === 'SHORTFALL' ? note.trim() : undefined,
    };
    const sig = JSON.stringify(payload);
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    try {
      const res = await fetch('/api/admin/cod-shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ...payload, idempotency_key: keyRef.current.key }),
      });
      if (res.status === 201) {
        setNotice(`Settled ${formatInr(collectedPaise)} (${status}).`);
        setNote('');
        setStatus('RECONCILED');
        await load();
        return;
      }
      const err = await readError(res);
      if (res.status === 409 && err.code === 'OPEN_SHIFT_ORDERS') {
        setBlocked(true);
        setError(err.message);
        await load();
        setBlocked(true);
      } else {
        setError(err.message);
      }
    } catch {
      setError('Network error while settling COD.');
    } finally {
      setSubmitting(false);
    }
  }

  const showBlocker = blocked || (overview?.open_order_count ?? 0) > 0;

  return (
    <main className="space-y-4">
      <h1 className="font-display text-2xl font-extrabold">Shift COD Settlement</h1>

      <form
        className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="flex flex-col text-xs font-bold">
          Partner
          <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)} className={field}>
            {deliveryPartners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs font-bold">
          Shift date
          <input type="date" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col text-xs font-bold">
          Slot
          <select value={slotId} onChange={(e) => setSlotId(e.target.value)} className={field}>
            {slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={loading} className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
          {loading ? 'Loading…' : 'Load Shift COD'}
        </button>
      </form>

      {error ? (
        <p role="alert" className="rounded-md bg-locked p-3 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-md bg-pale-green p-3 text-sm font-semibold">
          {notice}
        </p>
      ) : null}

      {showBlocker ? <OpenShiftOrdersBlocker orders={overview?.open_orders ?? []} /> : null}

      {overview ? (
        <>
          <ShiftCodSettlementCard
            overview={overview}
            collected={collected}
            onCollectedChange={setCollected}
            status={status}
            onStatusChange={setStatus}
            shortfallNote={note}
            onShortfallNoteChange={setNote}
            onSubmit={() => void submit()}
            submitting={submitting}
          />
          <h2 className="font-display text-lg font-extrabold">Settlement Wave History</h2>
          <SettlementWavesTable waves={overview.settlement_waves} />
        </>
      ) : (
        <p className="rounded-md border border-line bg-white p-4 text-sm text-muted">
          Choose a partner, date, and slot, then load the shift COD.
        </p>
      )}
    </main>
  );
}

export default CodShiftsClient;
