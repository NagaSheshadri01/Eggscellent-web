'use client';

import { useRef, useState } from 'react';
import type { AdminOrderRow } from '@/components/admin/AdminOrdersClient';
import { formatInr } from '@/shared/utils/money';

type ModalOrder = Pick<AdminOrderRow, 'id' | 'order_number' | 'payment_mode' | 'total_amount_paise' | 'version' | 'status' | 'items'>;

const input = 'mt-1 rounded-md border border-line px-2 py-2 text-sm font-normal';

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

/** One key per distinct payload: reused on retry, regenerated when the payload changes. */
function useIdempotencyKey() {
  const ref = useRef<{ sig: string; key: string } | null>(null);
  return (sig: string): string => {
    if (!ref.current || ref.current.sig !== sig) ref.current = { sig, key: newKey() };
    return ref.current.key;
  };
}

interface ApiError {
  status: number;
  code: string;
  message: string;
}

async function post(url: string, body: unknown): Promise<ApiError | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const parsed = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    return { status: res.status, code: parsed?.error?.code ?? 'ERROR', message: parsed?.error?.message ?? 'Request failed.' };
  } catch {
    return { status: 0, code: 'NETWORK', message: 'Network error. Please retry.' };
  }
}

interface OosLine {
  variant_id: string;
  label: string;
  remaining: number;
}

function oosLines(order: ModalOrder): OosLine[] {
  const lines: OosLine[] = [];
  for (const raw of order.items) {
    const i = raw as Record<string, unknown>;
    const qty = typeof i.quantity === 'number' ? i.quantity : typeof i.net_quantity === 'number' ? i.net_quantity : 0;
    const refunded = typeof i.oos_refunded_qty === 'number' ? i.oos_refunded_qty : 0;
    const remaining = qty - refunded;
    if (remaining > 0) {
      lines.push({
        variant_id: String(i.variant_id ?? ''),
        label: `${String(i.product_name_snapshot ?? '')} ${String(i.variant_label_snapshot ?? '')}`.trim(),
        remaining,
      });
    }
  }
  return lines;
}

function Shell({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-md bg-white p-5 shadow-popover"
      >
        <h2 id={id} className="font-display text-lg font-extrabold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

function Summary({ order, showStatus }: { order: ModalOrder; showStatus?: boolean }) {
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt className="font-bold">Order</dt>
      <dd>{order.order_number}</dd>
      {showStatus ? (
        <>
          <dt className="font-bold">Status</dt>
          <dd>{order.status}</dd>
        </>
      ) : null}
      <dt className="font-bold">Payment</dt>
      <dd>{order.payment_mode}</dd>
      <dt className="font-bold">Total</dt>
      <dd>{formatInr(order.total_amount_paise)}</dd>
    </dl>
  );
}

function Footer({
  error,
  stale,
  onStale,
  onClose,
  onSubmit,
  disabled,
  submitting,
  label,
}: {
  error: string | null;
  stale: boolean;
  onStale: () => void;
  onClose: () => void;
  onSubmit: () => void;
  disabled: boolean;
  submitting: boolean;
  label: string;
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="mt-3 rounded-md bg-locked p-3 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {stale ? (
          <button type="button" onClick={onStale} className="rounded-md border border-cutoff px-3 py-2 text-sm font-bold text-cutoff">
            Refresh orders
          </button>
        ) : null}
        <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-2 text-sm font-bold">
          Close
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled || submitting}
          className="rounded-md bg-forest px-3 py-2 text-sm font-bold text-white disabled:bg-disabled"
        >
          {submitting ? 'Submitting…' : label}
        </button>
      </div>
    </>
  );
}

export function OrderOosModal({
  order,
  onClose,
  onSuccess,
  onStaleConflict,
}: {
  order: ModalOrder;
  onClose: () => void;
  onSuccess?: () => void;
  onStaleConflict: () => void;
}) {
  const lines = oosLines(order);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const keyFor = useIdempotencyKey();

  const items = lines.filter((l) => (qty[l.variant_id] ?? 0) > 0).map((l) => ({ variant_id: l.variant_id, oos_qty: qty[l.variant_id] ?? 0 }));
  const valid = reason.trim().length >= 3 && items.length > 0;

  function setLineQty(line: OosLine, raw: string) {
    const n = Math.floor(Number(raw));
    setQty((q) => ({ ...q, [line.variant_id]: Number.isFinite(n) ? Math.min(Math.max(n, 0), line.remaining) : 0 }));
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    const body = {
      items,
      reason: reason.trim(),
      expected_version: order.version,
      idempotency_key: keyFor(JSON.stringify({ items, reason: reason.trim(), v: order.version })),
    };
    const err = await post(`/api/admin/orders/${order.id}/oos`, body);
    setSubmitting(false);
    if (!err) {
      (onSuccess ?? onStaleConflict)();
      return;
    }
    if (err.status === 409 && (err.code === 'STALE_ORDER_VERSION' || err.code === 'ALREADY_DELIVERED')) {
      setStale(true);
      setError(`${err.message} Refresh the orders to load the latest state before retrying.`);
      return;
    }
    setError(err.message);
  }

  return (
    <Shell id="order-oos-title" title="Mark Out of Stock">
      <p role="note" className="mt-3 rounded-md bg-pale-yellow p-3 text-sm font-semibold">
        OOS refunds NEVER restore one_time_stock_count. Reducing remaining quantity across all items to 0 auto-promotes to
        Total OOS (CANCELLED) and refunds remaining subtotal + delivery fee.
      </p>
      <Summary order={order} />
      <ul className="mt-3 space-y-2">
        {lines.map((l) => (
          <li key={l.variant_id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {l.label} <span className="text-muted">(remaining {l.remaining})</span>
            </span>
            <input
              type="number"
              min={0}
              max={l.remaining}
              step={1}
              aria-label={`OOS quantity for ${l.label}`}
              value={qty[l.variant_id] ?? 0}
              onChange={(e) => setLineQty(l, e.target.value)}
              className={`${input} w-20`}
            />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => setQty(Object.fromEntries(lines.map((l) => [l.variant_id, l.remaining])))}
        className="mt-2 rounded-md border border-line px-3 py-1 text-xs font-bold"
      >
        Select All Remaining (Total OOS)
      </button>
      <label className="mt-3 flex flex-col text-xs font-bold">
        Reason (required, min 3 characters)
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className={input} />
      </label>
      <Footer
        error={error}
        stale={stale}
        onStale={onStaleConflict}
        onClose={onClose}
        onSubmit={() => void submit()}
        disabled={!valid}
        submitting={submitting}
        label="Confirm OOS"
      />
    </Shell>
  );
}

export function OrderCancelModal({
  order,
  onClose,
  onSuccess,
  onStaleConflict,
}: {
  order: ModalOrder;
  onClose: () => void;
  onSuccess?: () => void;
  onStaleConflict: () => void;
}) {
  const [reason, setReason] = useState('');
  const [restoreStock, setRestoreStock] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const keyFor = useIdempotencyKey();
  const valid = reason.trim().length >= 3;

  async function submit() {
    setSubmitting(true);
    setError(null);
    const body = {
      reason: reason.trim(),
      restore_stock: restoreStock,
      expected_version: order.version,
      idempotency_key: keyFor(JSON.stringify({ r: reason.trim(), s: restoreStock, v: order.version })),
    };
    const err = await post(`/api/admin/orders/${order.id}/cancel`, body);
    setSubmitting(false);
    if (!err) {
      (onSuccess ?? onStaleConflict)();
      return;
    }
    if (
      err.status === 409 &&
      (err.code === 'STALE_ORDER_VERSION' || err.code === 'ALREADY_DELIVERED' || err.code === 'INVALID_ORDER_STATE')
    ) {
      setStale(true);
      setError(`${err.message} Refresh the orders to load the latest state before retrying.`);
      return;
    }
    setError(err.message);
  }

  return (
    <Shell id="order-cancel-title" title="Cancel Order (Pre-Dispatch)">
      <Summary order={order} showStatus />
      <label className="mt-3 flex flex-col text-xs font-bold">
        Reason (required, min 3 characters)
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className={input} />
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" name="restore_stock" checked={restoreStock} onChange={(e) => setRestoreStock(e.target.checked)} />
        Restore One-Time stock count (if deducted)
      </label>
      <Footer
        error={error}
        stale={stale}
        onStale={onStaleConflict}
        onClose={onClose}
        onSubmit={() => void submit()}
        disabled={!valid}
        submitting={submitting}
        label="Cancel Order"
      />
    </Shell>
  );
}
