'use client';

import { useState } from 'react';
import type { listAdminOrders } from '@/server/domain/admin-orders.service';

type Data = Awaited<ReturnType<typeof listAdminOrders>>;
export type ForceReassignOrder = Data['orders'][number];
export type ForceReassignPartner = Data['delivery_partners'][number];

export function ForceReassignModal({
  order,
  deliveryPartners,
  onClose,
  onSuccess,
  onStaleConflict,
}: {
  order: ForceReassignOrder;
  deliveryPartners: readonly ForceReassignPartner[];
  onClose: () => void;
  onSuccess: () => void;
  onStaleConflict: () => void;
}) {
  const targets = deliveryPartners.filter((p) => p.is_active && p.id !== order.assigned_partner_id);
  const [partnerId, setPartnerId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/orders/force-reassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          partner_id: partnerId,
          order_id: order.id,
          expected_version: order.version,
          force_reassign: true,
        }),
      });
      if (res.ok) {
        onSuccess();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      const code = body?.error?.code;
      if (res.status === 409 && (code === 'STALE_ORDER_VERSION' || code === 'ALREADY_DELIVERED')) {
        setStale(true);
        setError(
          code === 'ALREADY_DELIVERED'
            ? 'This order was already delivered. Refresh the orders to load the latest state before retrying.'
            : 'This order changed since you loaded it. Refresh the orders to load the latest version before retrying.',
        );
        return;
      }
      setError(body?.error?.message ?? 'Force reassign failed.');
    } catch {
      setError('Network error while reassigning.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="force-reassign-title"
        className="w-full max-w-md rounded-md bg-white p-5 shadow-popover"
      >
        <h2 id="force-reassign-title" className="font-display text-lg font-extrabold">
          Force Reassign Order
        </h2>
        <p role="note" className="mt-3 rounded-md bg-locked p-3 text-sm font-semibold text-cutoff">
          Reassigning an OUT_FOR_DELIVERY order immediately revokes the current rider&apos;s access (0s revocation) and
          writes a security audit entry.
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="font-bold">Order</dt>
          <dd>{order.order_number}</dd>
          <dt className="font-bold">Current rider</dt>
          <dd>{order.assigned_partner?.full_name ?? 'Unassigned'}</dd>
          <dt className="font-bold">Version</dt>
          <dd>v{order.version}</dd>
        </dl>
        <label className="mt-3 flex flex-col text-xs font-bold">
          New delivery partner
          <select
            value={partnerId}
            onChange={(e) => setPartnerId(e.target.value)}
            disabled={targets.length === 0}
            className="mt-1 rounded-md border border-line px-2 py-2 text-sm font-normal"
          >
            <option value="">{targets.length === 0 ? 'No other active partner' : 'Select partner…'}</option>
            {targets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1" />
          <span>I confirm this order is OUT FOR DELIVERY and I want to force-reassign it to the selected partner.</span>
        </label>
        {error ? (
          <div role="alert" className="mt-3 text-sm font-semibold text-cutoff">
            <p>{error}</p>
            {stale ? (
              <button
                type="button"
                onClick={onStaleConflict}
                className="mt-2 rounded-md border border-line px-3 py-1 text-sm font-bold text-forest"
              >
                Refresh orders
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-line px-4 py-2 text-sm font-bold">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!confirmed || partnerId === '' || submitting}
            className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:bg-disabled"
          >
            {submitting ? 'Reassigning…' : 'Force Reassign'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ForceReassignModal;
