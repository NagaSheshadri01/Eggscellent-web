'use client';

import { useRef, useState } from 'react';
import type { listAdminDisputes } from '@/server/domain/admin-financial-ops.service';
import { ManualWalletModal, parseInrToPaise } from '@/components/admin/ManualWalletModal';
import { formatInr, paiseToRupeesString } from '@/shared/utils/money';

export type AdminDisputesData = Awaited<ReturnType<typeof listAdminDisputes>>;
export type DisputeOrder = AdminDisputesData['disputes'][number];

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

const input = 'mt-1 rounded-md border border-line px-2 py-2 text-sm font-normal';

export function DisputeOrderCard({
  order,
  onResolved,
  onStale,
  onOpenWallet,
}: {
  order: DisputeOrder;
  onResolved?: (order: DisputeOrder, summary: string) => void;
  onStale?: () => void;
  onOpenWallet?: (order: DisputeOrder) => void;
}) {
  const total = order.total_amount_paise;
  const [deduction, setDeduction] = useState('0');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  const deductionPaise = parseInrToPaise(deduction);
  const validDeduction = deductionPaise !== null && deductionPaise >= 0 && deductionPaise <= total;
  const valid = validDeduction && note.trim().length >= 3;
  const shownDeduction = validDeduction ? deductionPaise : 0;
  const refund = Math.max(0, total - shownDeduction);

  const presets: ReadonlyArray<{ label: string; paise: number }> = [
    { label: '₹0 (Full Refund)', paise: 0 },
    { label: '50% Deduction', paise: Math.floor(total / 2) },
    { label: '100% Deduction', paise: total },
  ];

  async function submit() {
    if (!valid || deductionPaise === null) return;
    setSubmitting(true);
    setError(null);
    const payload = { deduction_paise: deductionPaise, note: note.trim() };
    const sig = JSON.stringify(payload);
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    try {
      const res = await fetch(`/api/admin/disputes/${order.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ...payload, idempotency_key: keyRef.current.key }),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { payment_status?: string } | null;
        onResolved?.(
          order,
          `${order.order_number} resolved: deduction ${formatInr(deductionPaise)}, customer refund ${formatInr(
            Math.max(0, total - deductionPaise),
          )}${body?.payment_status ? `, payment status ${body.payment_status}` : ''}.`,
        );
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (res.status === 409 && body?.error?.code === 'INVALID_ORDER_STATE') {
        onStale?.();
        return;
      }
      setError(body?.error?.message ?? 'Could not resolve this dispute.');
    } catch {
      setError('Network error while resolving the dispute.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="space-y-3 rounded-md border border-line bg-white p-4" aria-label={`Dispute ${order.order_number}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-extrabold">{order.order_number}</h2>
          <p className="text-xs text-muted">
            {order.delivery_date} · {order.slot?.name ?? '—'} · {order.payment_mode} · {order.payment_status}
          </p>
        </div>
        <div className="text-right text-sm">
          <p className="font-semibold">{order.customer?.full_name ?? '—'}</p>
          <p className="text-xs text-muted">{order.customer?.phone ?? ''}</p>
          <p className="text-xs text-muted">
            Rider: {order.partner?.full_name ?? '—'} {order.partner?.phone ?? ''}
          </p>
        </div>
      </header>

      <section aria-label="Rider fault" className="rounded-md bg-locked p-3 text-sm">
        <p>
          <span className="font-bold">Fault:</span> {order.failure_fault ?? '—'}
        </p>
        <p>
          <span className="font-bold">Rider note:</span> {order.failure_reason ?? '—'}
        </p>
      </section>

      <section aria-label="GPS and POD" className="space-y-2 text-sm">
        {order.gps_review_flagged ? (
          <p className="inline-block rounded-md bg-pale-yellow px-2 py-1 text-xs font-bold text-cutoff">
            GPS &gt; 250m — Review Required
            {order.pod_gps_distance_m !== null && order.pod_gps_distance_m !== undefined ? ` (${order.pod_gps_distance_m} m)` : ''}
          </p>
        ) : null}
        {order.pod_signed_url ? (
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={order.pod_signed_url}
              alt={`Proof of Delivery for ${order.order_number}`}
              className="max-h-64 rounded-md border border-line"
            />
            <a href={order.pod_signed_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-bold underline">
              Open Full POD (5m link)
            </a>
          </div>
        ) : order.pod_purged ? (
          <p className="text-muted">POD photo purged after 30-day retention.</p>
        ) : !order.has_pod ? (
          <p className="text-muted">No POD photo uploaded by rider.</p>
        ) : null}
      </section>

      <section aria-label="Order items">
        <ul className="text-sm">
          {order.items.map((i, idx) => {
            const it = i as unknown as {
              product_name_snapshot: string;
              variant_label_snapshot: string;
              net_quantity: number;
              line_total_paise: number;
            };
            return (
              <li key={idx} className="flex justify-between gap-2">
                <span>
                  {it.net_quantity} × {it.product_name_snapshot} {it.variant_label_snapshot}
                </span>
                <span>{formatInr(it.line_total_paise)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-sm font-bold">
          Post-OOS Order Total (Max Deduction): {formatInr(total)}
        </p>
      </section>

      <section aria-label="Resolution" className="space-y-2 rounded-md border border-line p-3">
        <label className="flex flex-col text-xs font-bold">
          Deduction (₹, 0 – {paiseToRupeesString(total)})
          <input
            type="text"
            inputMode="decimal"
            value={deduction}
            onChange={(e) => setDeduction(e.target.value)}
            className={input}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => setDeduction(paiseToRupeesString(p.paise))}
              className="rounded-md border border-line px-3 py-1 text-xs font-bold"
            >
              {p.label}
            </button>
          ))}
        </div>
        {!validDeduction ? (
          <p className="text-xs font-semibold text-cutoff">Deduction must be between ₹0 and {formatInr(total)}.</p>
        ) : null}
        <p className="text-sm">
          Deduction: <span className="font-bold">{formatInr(shownDeduction)}</span> · Customer Refund:{' '}
          <span className="font-bold">{formatInr(refund)}</span>
        </p>
        <label className="flex flex-col text-xs font-bold">
          Resolution note (required, min 3 characters)
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} className={input} />
        </label>
        {error ? (
          <p role="alert" className="text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || submitting}
            className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:bg-disabled"
          >
            Resolve Dispute
          </button>
          <button
            type="button"
            onClick={() => onOpenWallet?.(order)}
            className="rounded-md border border-line px-4 py-2 text-sm font-bold"
          >
            Adjust Customer Wallet
          </button>
        </div>
      </section>
    </article>
  );
}

export function DisputesClient({ initialData }: { initialData: AdminDisputesData }) {
  const [disputes, setDisputes] = useState<DisputeOrder[]>(initialData.disputes);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const [walletOrder, setWalletOrder] = useState<DisputeOrder | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/disputes?limit=50', { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? 'Could not refresh the queue.');
        return;
      }
      const next = (await res.json()) as AdminDisputesData;
      setDisputes(next.disputes);
    } catch {
      setError('Network error while refreshing the queue.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="font-display text-2xl font-extrabold">Disputed Hold Resolution Queue</h1>
          <span className="rounded-md bg-pale-yellow px-2 py-0.5 text-sm font-bold" aria-label="Open disputes">
            {disputes.length}
          </span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setWalletOrder(null);
              setWalletOpen(true);
            }}
            className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
          >
            Manual Wallet Adjust
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-md bg-forest px-3 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            Refresh Queue
          </button>
        </div>
      </div>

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

      {disputes.length === 0 ? (
        <p className="rounded-md border border-line bg-white p-6 text-sm text-muted">
          No disputed orders are awaiting resolution.
        </p>
      ) : (
        <div className="space-y-4">
          {disputes.map((d) => (
            <DisputeOrderCard
              key={d.id}
              order={d}
              onResolved={(o, summary) => {
                setDisputes((prev) => prev.filter((x) => x.id !== o.id));
                setNotice(summary);
              }}
              onStale={() => {
                setNotice('This order is no longer in DISPUTED_HOLD. Queue refreshed.');
                void refresh();
              }}
              onOpenWallet={(o) => {
                setWalletOrder(o);
                setWalletOpen(true);
              }}
            />
          ))}
        </div>
      )}

      {walletOpen ? (
        <ManualWalletModal
          initialUserId={walletOrder?.customer?.id}
          initialPhone={walletOrder?.customer?.phone}
          onClose={() => setWalletOpen(false)}
        />
      ) : null}
    </main>
  );
}

export default DisputesClient;
