'use client';

import { useCallback, useState } from 'react';
import type { getDeliveryPartnerShift } from '@/server/domain/delivery.service';
import { formatInr } from '@/shared/utils/money';
import { newIdempotencyKey, PodCaptureSheet, readErrorEnvelope, type PodOrder } from './PodCaptureSheet';

export type DeliveryShift = Awaited<ReturnType<typeof getDeliveryPartnerShift>>;
export type DeliveryOrder = PodOrder;

const touch = 'inline-flex min-h-11 min-w-11 items-center justify-center';
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const card = 'rounded-md border border-line bg-white p-3';

const isActive = (status: string) => status === 'ASSIGNED' || status === 'OUT_FOR_DELIVERY';

export function removeRevokedOrderFromShift(shift: DeliveryShift, orderId: string): DeliveryShift {
  const removed = shift.orders.find((o) => o.id === orderId);
  if (!removed) return shift;
  const wasActive = isActive(removed.status);
  return {
    ...shift,
    orders: shift.orders.filter((o) => o.id !== orderId),
    cod_summary: {
      ...shift.cod_summary,
      open_order_count: wasActive ? Math.max(0, shift.cod_summary.open_order_count - 1) : shift.cod_summary.open_order_count,
      pending_cod_count:
        wasActive && removed.payment_mode === 'COD'
          ? Math.max(0, shift.cod_summary.pending_cod_count - 1)
          : shift.cod_summary.pending_cod_count,
      pending_cod_total_paise:
        wasActive && removed.payment_mode === 'COD'
          ? Math.max(0, shift.cod_summary.pending_cod_total_paise - removed.total_amount_paise)
          : shift.cod_summary.pending_cod_total_paise,
    },
  };
}

export function HubCodSummaryCard({ summary }: { summary: DeliveryShift['cod_summary'] }) {
  return (
    <section aria-label="Hub COD summary" className={`${card} grid gap-2`}>
      <div className="rounded-sm bg-pale-yellow px-3 py-2">
        <p className="text-xs font-bold text-muted">Unsettled COD to hand over</p>
        <p className="font-display text-xl font-extrabold text-forest">{formatInr(summary.unsettled_cod_total_paise)}</p>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-sm bg-pale-green px-2 py-2">
          <dt className="text-muted">Delivered COD</dt>
          <dd className="font-bold text-forest">{formatInr(summary.delivered_cod_total_paise)}</dd>
          <dd className="text-muted">{summary.delivered_cod_count} orders</dd>
        </div>
        <div className="rounded-sm bg-pale-green px-2 py-2">
          <dt className="text-muted">Pending COD</dt>
          <dd className="font-bold text-forest">{formatInr(summary.pending_cod_total_paise)}</dd>
          <dd className="text-muted">{summary.pending_cod_count} orders</dd>
        </div>
        <div className="rounded-sm bg-pale-green px-2 py-2">
          <dt className="text-muted">Open Stops</dt>
          <dd className="font-bold text-forest">{summary.open_order_count}</dd>
        </div>
      </dl>
    </section>
  );
}

export function MultiStopRouteBar({
  chunks,
  assignedCount,
  busy,
  onDispatchAll,
}: {
  chunks: DeliveryShift['route_chunks'];
  assignedCount: number;
  busy?: boolean;
  onDispatchAll?: () => void;
}) {
  if (assignedCount === 0 && chunks.length === 0) return null;
  return (
    <section aria-label="Route" className={`${card} grid gap-2`}>
      {assignedCount > 0 ? (
        <button
          type="button"
          disabled={busy}
          onClick={onDispatchAll}
          className={`${touch} w-full rounded-pill bg-forest px-4 text-sm font-extrabold text-white disabled:opacity-60 ${focus}`}
        >
          Start Shift / Dispatch All ({assignedCount})
        </button>
      ) : null}
      {chunks.length > 0 ? (
        <div>
          <p className="text-xs text-muted">Multi-stop navigation (Google Maps allows up to 9 stops per batch)</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {chunks.map((chunk) => (
              <a
                key={chunk.url}
                href={chunk.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${touch} rounded-md border border-forest px-3 text-sm font-bold text-forest ${focus}`}
              >
                {chunk.label}
              </a>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function addressLines(snapshot: unknown) {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : '');
  return {
    recipient: str('recipient_name'),
    flat: str('flat_floor'),
    street: str('building_street'),
    landmark: str('landmark'),
  };
}

export function DeliveryStopCard({
  order,
  busy,
  onStart,
  onOpenPod,
  onOpenFailure,
}: {
  order: DeliveryOrder;
  busy?: boolean;
  onStart?: (orderId: string) => void;
  onOpenPod?: (orderId: string) => void;
  onOpenFailure?: (orderId: string) => void;
}) {
  const addr = addressLines(order.address_snapshot);
  const isCod = order.payment_mode === 'COD';
  return (
    <article className={`${card} grid gap-2`} aria-label={`Stop ${order.route_sequence ?? ''} ${order.order_number}`}>
      <header className="flex flex-wrap items-center gap-2">
        {order.route_sequence !== null ? (
          <span className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-full bg-forest px-2 text-sm font-extrabold text-white">
            #{order.route_sequence}
          </span>
        ) : null}
        <span className="font-display text-base font-extrabold text-forest">{order.order_number}</span>
        <span className="rounded-sm bg-pale-green px-2 py-1 text-xs font-bold text-forest">{order.status.replaceAll('_', ' ')}</span>
        {order.handover_mode ? (
          <span className="rounded-sm bg-pale-yellow px-2 py-1 text-xs font-bold text-forest">{order.handover_mode}</span>
        ) : null}
      </header>
      <div className="text-sm text-forest">
        <p className="font-bold">{addr.recipient}</p>
        <p>{[addr.flat, addr.street].filter(Boolean).join(', ')}</p>
        {addr.landmark ? <p className="text-muted">Landmark: {addr.landmark}</p> : null}
      </div>
      <ul className="text-sm text-forest">
        {order.items.map((item) => (
          <li key={item.id}>
            {item.net_quantity} × {item.product_name} ({item.variant_label})
          </li>
        ))}
      </ul>
      {isCod ? (
        <p className="rounded-md bg-gold px-3 py-2 text-base font-extrabold text-forest">Collect COD {formatInr(order.total_amount_paise)}</p>
      ) : (
        <p className="rounded-md bg-pale-green px-3 py-2 text-sm font-extrabold text-forest">PREPAID</p>
      )}
      <div className="flex flex-wrap gap-2">
        {order.customer_phone ? (
          <a href={`tel:${order.customer_phone}`} className={`${touch} rounded-md border border-line px-3 text-sm font-bold text-forest ${focus}`}>
            Call
          </a>
        ) : null}
        {order.navigate_url ? (
          <a
            href={order.navigate_url}
            target="_blank"
            rel="noopener noreferrer"
            className={`${touch} rounded-md border border-line px-3 text-sm font-bold text-forest ${focus}`}
          >
            Navigate
          </a>
        ) : null}
      </div>
      {order.status === 'ASSIGNED' ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => onStart?.(order.id)}
          className={`${touch} w-full rounded-pill bg-forest px-4 text-sm font-bold text-white disabled:opacity-60 ${focus}`}
        >
          Start Delivery
        </button>
      ) : null}
      {order.status === 'OUT_FOR_DELIVERY' ? (
        <div className="grid gap-2">
          {order.has_pod ? <span className="rounded-sm bg-pale-green px-2 py-1 text-xs font-bold text-forest">POD Uploaded</span> : null}
          <button
            type="button"
            onClick={() => onOpenPod?.(order.id)}
            className={`${touch} w-full rounded-pill bg-gold px-4 text-sm font-extrabold text-forest ${focus}`}
          >
            Photo POD &amp; Deliver
          </button>
          <button
            type="button"
            onClick={() => onOpenFailure?.(order.id)}
            className={`${touch} w-full rounded-pill border border-cutoff px-4 text-sm font-bold text-cutoff ${focus}`}
          >
            Doorstep Failure
          </button>
        </div>
      ) : null}
    </article>
  );
}

export function ClosedOrderTallyCard({ order }: { order: DeliveryOrder }) {
  const isCod = order.payment_mode === 'COD';
  return (
    <article className={`${card} grid gap-1 text-sm text-forest`} aria-label={`Closed order ${order.order_number}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display font-extrabold">{order.order_number}</span>
        <span className="rounded-sm bg-skipped px-2 py-1 text-xs font-bold">{order.status.replaceAll('_', ' ')}</span>
      </div>
      <p>
        {order.payment_mode} · {formatInr(order.total_amount_paise)}
      </p>
      {isCod && order.status === 'DELIVERED' ? (
        <span className="w-fit rounded-sm bg-pale-yellow px-2 py-1 text-xs font-bold">
          {order.cod_settlement_id === null ? 'COD unsettled' : 'COD settled'}
        </span>
      ) : null}
      {order.failure_reason ? <p className="text-muted">Reason: {order.failure_reason}</p> : null}
    </article>
  );
}

export const FAILURE_NOTE_MIN = 3;

export function validateFailureInput(fault: 'COMPANY' | 'CUSTOMER', note: string): string | null {
  if (fault === 'CUSTOMER' && note.trim().length < FAILURE_NOTE_MIN) {
    return `Add a note of at least ${FAILURE_NOTE_MIN} characters for a customer-fault failure.`;
  }
  return null;
}

export function DoorstepFailureSheet({
  order,
  busy,
  error,
  onClose,
  onSubmit,
  onUploadPodFirst,
}: {
  order: DeliveryOrder;
  busy?: boolean;
  error?: string | null;
  onClose?: () => void;
  onSubmit?: (input: { fault: 'COMPANY' | 'CUSTOMER'; reason: string }) => void;
  onUploadPodFirst?: (orderId: string) => void;
}) {
  const [fault, setFault] = useState<'COMPANY' | 'CUSTOMER'>('COMPANY');
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const customerOutcome = order.payment_mode === 'COD' ? 'FAILED_UNDELIVERED' : 'DISPUTED_HOLD';

  function submit() {
    const problem = validateFailureInput(fault, note);
    setLocalError(problem);
    if (problem) return;
    onSubmit?.({ fault, reason: note.trim() });
  }

  const shownError = localError ?? error ?? null;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Doorstep failure for ${order.order_number}`} className="fixed inset-0 z-30 flex items-end bg-forest/40">
      <div className="max-h-[92vh] w-full min-w-[320px] overflow-y-auto rounded-t-lg border border-line bg-white p-4 shadow-popover">
        <h2 className="font-display text-lg font-extrabold text-forest">Doorstep Failure · {order.order_number}</h2>
        <fieldset className="mt-3 grid gap-2">
          <legend className="text-sm font-bold text-forest">Whose fault?</legend>
          <label className={`${touch} justify-start gap-2 rounded-md border px-3 py-2 text-sm ${fault === 'COMPANY' ? 'border-forest bg-pale-green' : 'border-line'}`}>
            <input type="radio" name="fault" value="COMPANY" checked={fault === 'COMPANY'} onChange={() => setFault('COMPANY')} />
            <span>
              <strong>Company Fault</strong> — damaged cartons / hub error. 100% auto-refund; order becomes FAILED_UNDELIVERED.
            </span>
          </label>
          <label className={`${touch} justify-start gap-2 rounded-md border px-3 py-2 text-sm ${fault === 'CUSTOMER' ? 'border-forest bg-pale-green' : 'border-line'}`}>
            <input type="radio" name="fault" value="CUSTOMER" checked={fault === 'CUSTOMER'} onChange={() => setFault('CUSTOMER')} />
            <span>
              <strong>Customer Fault</strong> — unreachable / refused / wrong flat. Order becomes {customerOutcome}.
            </span>
          </label>
        </fieldset>
        {fault === 'CUSTOMER' ? (
          <div className="mt-3 grid gap-2">
            <label className="text-sm font-bold text-forest" htmlFor={`fail-note-${order.id}`}>
              Note (required, at least {FAILURE_NOTE_MIN} characters)
            </label>
            <textarea
              id={`fail-note-${order.id}`}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              className="min-h-20 rounded-md border border-line p-2 text-sm"
            />
            <button
              type="button"
              onClick={() => onUploadPodFirst?.(order.id)}
              className={`${touch} rounded-md border border-line px-3 text-sm font-bold text-forest ${focus}`}
            >
              Upload POD photo first (optional)
            </button>
          </div>
        ) : null}
        {shownError ? (
          <p role="alert" className="mt-3 rounded-md bg-locked px-3 py-2 text-sm text-cutoff">
            {shownError}
          </p>
        ) : null}
        <div className="mt-4 grid gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            className={`${touch} w-full rounded-pill bg-cutoff px-4 text-sm font-extrabold text-white disabled:opacity-60 ${focus}`}
          >
            Submit Failure
          </button>
          <button type="button" onClick={onClose} className={`${touch} w-full rounded-pill border border-line px-4 text-sm font-bold text-forest ${focus}`}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export function DeliveryShiftClient({ initialShift, partnerName }: { initialShift: DeliveryShift; partnerName: string }) {
  const [shift, setShift] = useState<DeliveryShift>(initialShift);
  const [date, setDate] = useState(initialShift.date);
  const [slotId, setSlotId] = useState(initialShift.slot_id ?? '');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [failError, setFailError] = useState<string | null>(null);
  const [podOrderId, setPodOrderId] = useState<string | null>(null);
  const [failOrderId, setFailOrderId] = useState<string | null>(null);
  const [failKey, setFailKey] = useState<{ orderId: string; key: string } | null>(null);

  const load = useCallback(async (d: string, s: string) => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ date: d });
      if (s) qs.set('slot_id', s);
      const res = await fetch(`/api/delivery/shifts?${qs.toString()}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        setBanner((await readErrorEnvelope(res)).message);
        return;
      }
      setShift((await res.json()) as DeliveryShift);
    } catch {
      setBanner('Could not refresh the shift. Check your connection.');
    } finally {
      setBusy(false);
    }
  }, []);

  const handleRevoked = useCallback(
    (orderId: string) => {
      setShift((cur) => removeRevokedOrderFromShift(cur, orderId));
      setPodOrderId(null);
      setFailOrderId(null);
      setBanner('An order is no longer assigned to you and was removed from your shift.');
      void load(date, slotId);
    },
    [load, date, slotId],
  );

  async function mutate(url: string, body: unknown, orderId?: string): Promise<Response | null> {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 403) {
        const env = await readErrorEnvelope(res.clone());
        if (env.code === 'ASSIGNMENT_REVOKED') {
          if (orderId) handleRevoked(orderId);
          else {
            setBanner('One or more orders are no longer assigned to you.');
            void load(date, slotId);
          }
          return null;
        }
      }
      return res;
    } catch {
      setBanner('Network error. Please retry.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function dispatch(orderIds: string[], single?: string) {
    const res = await mutate('/api/delivery/orders/dispatch', { order_ids: orderIds }, single);
    if (!res) return;
    if (!res.ok) setBanner((await readErrorEnvelope(res)).message);
    else setBanner(null);
    if (res.ok || res.status === 409) await load(date, slotId);
  }

  async function submitFailure(order: DeliveryOrder, input: { fault: 'COMPANY' | 'CUSTOMER'; reason: string }) {
    const key = failKey?.orderId === order.id ? failKey.key : newIdempotencyKey();
    setFailKey({ orderId: order.id, key });
    setFailError(null);
    const body: Record<string, string> = { fault: input.fault, idempotency_key: key };
    if (input.reason) body.reason = input.reason;
    const res = await mutate(`/api/delivery/orders/${order.id}/fail`, body, order.id);
    if (!res) return;
    if (!res.ok) {
      const env = await readErrorEnvelope(res.clone());
      if (res.status === 409 && (env.code === 'INVALID_ORDER_STATE' || env.code === 'ALREADY_DELIVERED')) {
        setFailOrderId(null);
        setFailKey(null);
        setBanner('Order status has already changed — refreshed your shift.');
        await load(date, slotId);
        return;
      }
      setFailError(env.message);
      return;
    }
    setFailOrderId(null);
    setFailKey(null);
    await load(date, slotId);
  }

  async function signOut() {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Navigate regardless; the session cookie is cleared server-side when reachable.
    }
    window.location.assign('/login');
  }

  const active = shift.orders.filter((o) => isActive(o.status));
  const closed = shift.orders.filter((o) => !isActive(o.status));
  const assigned = active.filter((o) => o.status === 'ASSIGNED');
  const podOrder = shift.orders.find((o) => o.id === podOrderId) ?? null;
  const failOrder = shift.orders.find((o) => o.id === failOrderId) ?? null;

  return (
    <div className="grid min-w-[320px] gap-3">
      <header className="flex items-center justify-between gap-2">
        <h1 className="font-display text-xl font-extrabold text-forest">Hello, {partnerName}</h1>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void load(date, slotId)} className={`${touch} rounded-md border border-line bg-white px-3 text-sm font-bold text-forest disabled:opacity-60 ${focus}`}>
            Refresh
          </button>
          <button type="button" onClick={() => void signOut()} className={`${touch} rounded-md border border-line bg-white px-3 text-sm font-bold text-forest ${focus}`}>
            Sign Out
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-xs font-bold text-muted">
          Date
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              if (e.target.value) void load(e.target.value, slotId);
            }}
            className="min-h-11 rounded-md border border-line bg-white px-2 text-sm text-forest"
          />
        </label>
        <label className="grid gap-1 text-xs font-bold text-muted">
          Slot
          <select
            value={slotId}
            onChange={(e) => {
              setSlotId(e.target.value);
              void load(date, e.target.value);
            }}
            className="min-h-11 rounded-md border border-line bg-white px-2 text-sm text-forest"
          >
            <option value="">All Slots</option>
            {shift.slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {banner ? (
        <p role="alert" className="rounded-md bg-locked px-3 py-2 text-sm font-bold text-cutoff">
          {banner}
        </p>
      ) : null}

      <HubCodSummaryCard summary={shift.cod_summary} />
      <MultiStopRouteBar
        chunks={shift.route_chunks}
        assignedCount={assigned.length}
        busy={busy}
        onDispatchAll={() => void dispatch(assigned.map((o) => o.id))}
      />

      <section aria-label="Active stops" className="grid gap-3">
        {active.length === 0 ? <p className="text-sm text-muted">No open stops for this shift.</p> : null}
        {active.map((order) => (
          <DeliveryStopCard
            key={order.id}
            order={order}
            busy={busy}
            onStart={(id) => void dispatch([id], id)}
            onOpenPod={setPodOrderId}
            onOpenFailure={(id) => {
              setFailError(null);
              setFailOrderId(id);
            }}
          />
        ))}
      </section>

      {closed.length > 0 ? (
        <section aria-label="Closed orders" className="grid gap-2">
          <h2 className="font-display text-base font-extrabold text-forest">Completed / Closed</h2>
          {closed.map((order) => (
            <ClosedOrderTallyCard key={order.id} order={order} />
          ))}
        </section>
      ) : null}

      {podOrder ? (
        <PodCaptureSheet
          order={podOrder}
          onClose={() => setPodOrderId(null)}
          onPodUploaded={() => void load(date, slotId)}
          onDelivered={() => {
            setPodOrderId(null);
            void load(date, slotId);
          }}
          onAssignmentRevoked={handleRevoked}
        />
      ) : null}
      {failOrder ? (
        <DoorstepFailureSheet
          order={failOrder}
          busy={busy}
          error={failError}
          onClose={() => setFailOrderId(null)}
          onSubmit={(input) => void submitFailure(failOrder, input)}
          onUploadPodFirst={(id) => {
            setFailOrderId(null);
            setPodOrderId(id);
          }}
        />
      ) : null}
    </div>
  );
}
