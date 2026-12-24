'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Database } from '@/shared/types/database.types';
import { formatIstDate, formatIstTime } from '@/shared/utils/istTime';
import { formatInr } from '@/shared/utils/money';

type Enums = Database['public']['Enums'];
export type OrderStatus = Enums['order_status_enum'];

export interface OrderItemView {
  id: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  quantity: number;
  oos_refunded_qty: number;
  net_quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface OrderView {
  id: string;
  order_number: string;
  invoice_number: string | null;
  order_type: Enums['order_type_enum'];
  delivery_date: string;
  status: OrderStatus;
  payment_mode: Enums['payment_mode_enum'];
  payment_status: Enums['payment_status_enum'];
  handover_mode: Enums['handover_enum'];
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_amount_paise: number;
  slot: { name: string; window_start: string; window_end: string; is_express: boolean } | null;
  items: OrderItemView[];
  has_bill: boolean;
  has_pod: boolean;
  pod_purged: boolean;
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Awaiting Payment',
  CONFIRMED: 'Confirmed',
  ASSIGNED: 'Assigned to Rider',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  DISPUTED_HOLD: 'Under Review',
  CANCELLED: 'Cancelled',
  FAILED_UNDELIVERED: 'Undelivered',
  EXPIRED: 'Expired',
};

const PAYMENT_MODE_LABELS: Record<Enums['payment_mode_enum'], string> = {
  WALLET: 'Wallet',
  ONLINE_PG: 'Online Payment',
  COD: 'Cash on Delivery',
  PAID_OFFLINE: 'Paid Offline',
};

const PAYMENT_STATUS_LABELS: Record<Enums['payment_status_enum'], string> = {
  PENDING_PAYMENT: 'Payment Pending',
  PENDING_COD: 'Pay on Delivery',
  LOCKED: 'Held in Wallet',
  PAID: 'Paid',
  PAID_COD: 'Paid (COD)',
  DISPUTED_HOLD: 'Under Review',
  REFUNDED: 'Refunded',
  PARTIALLY_REFUNDED: 'Partially Refunded',
  FAILED: 'Failed',
};

function hhmm(t: string): string {
  return t.slice(0, 5);
}

export function formatIstDeliveryDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? dateStr : formatIstDate(d);
}

export function formatIstStamp(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatIstDate(d)} ${formatIstTime(d).slice(0, 5)} IST`;
}

interface PodState {
  loading: boolean;
  url: string | null;
  error: string | null;
  open: boolean;
}

export interface OrderHistoryCardProps {
  order: OrderView;
  pod?: PodState;
  onViewPod?: (orderId: string) => void;
  onHidePod?: (orderId: string) => void;
}

export function OrderHistoryCard({ order, pod, onViewPod, onHidePod }: OrderHistoryCardProps) {
  const orderTypeLabel = order.order_type === 'MORNING_SUBSCRIPTION' ? 'Morning Subscription' : 'One-Time';
  const handoverLabel = order.handover_mode === 'DOORSTEP_DROP' ? 'Doorstep Drop' : 'Hand-to-Hand';
  return (
    <article className="rounded-[16px] border border-line bg-white p-4" data-order-id={order.id}>
      <header className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-extrabold text-forest">{order.order_number}</h2>
          <p className="text-xs text-muted">{orderTypeLabel}</p>
        </div>
        <span className="rounded-[16px] bg-pale-green px-3 py-1 text-xs font-bold text-forest">
          {STATUS_LABELS[order.status]}
        </span>
      </header>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div>
          <dt className="text-muted">Delivery Date</dt>
          <dd className="font-semibold text-forest">{formatIstDeliveryDate(order.delivery_date)}</dd>
        </div>
        <div>
          <dt className="text-muted">Slot</dt>
          <dd className="font-semibold text-forest">
            {order.slot ? `${order.slot.name} (${hhmm(order.slot.window_start)}–${hhmm(order.slot.window_end)})` : '—'}
            {order.slot?.is_express ? (
              <span className="ml-1 rounded-[16px] bg-pale-yellow px-2 py-0.5 text-[10px] font-bold">Express</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Handover</dt>
          <dd className="font-semibold text-forest">{handoverLabel}</dd>
        </div>
        <div>
          <dt className="text-muted">Payment</dt>
          <dd className="font-semibold text-forest">
            {PAYMENT_MODE_LABELS[order.payment_mode]} · {PAYMENT_STATUS_LABELS[order.payment_status]}
          </dd>
        </div>
      </dl>

      <ul className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
        {order.items.map((item) => (
          <li key={item.id} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-forest">
                {item.product_name_snapshot} · {item.variant_label_snapshot}
              </span>
              <span className="font-semibold text-forest">{formatInr(item.line_total_paise)}</span>
            </div>
            <p className="text-xs text-muted">
              {item.net_quantity} × {formatInr(item.unit_price_paise)}
            </p>
            {item.oos_refunded_qty > 0 ? (
              <p className="text-xs font-semibold text-cutoff">
                {item.oos_refunded_qty} out of stock — refunded
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      <dl className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted">Subtotal</dt>
          <dd>{formatInr(order.subtotal_paise)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Delivery Fee</dt>
          <dd>{formatInr(order.delivery_fee_paise)}</dd>
        </div>
        <div className="flex justify-between font-extrabold text-forest">
          <dt>Total</dt>
          <dd>{formatInr(order.total_amount_paise)}</dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-col gap-2">
        {order.has_bill ? (
          <Link
            href={`/orders/${order.id}/bill`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[19px] bg-forest px-4 text-sm font-bold text-white"
          >
            Print / Save Bill of Supply
          </Link>
        ) : (
          <p className="text-xs text-muted">Bill available after delivery</p>
        )}

        {order.has_pod ? (
          <>
            {pod?.open && pod.url ? (
              <div className="flex flex-col gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pod.url} alt={`Proof of delivery for ${order.order_number}`} className="w-full rounded-[12px]" />
                <p className="text-xs text-muted">Link valid for 5 minutes</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onHidePod?.(order.id)}
                    className="min-h-[44px] min-w-[44px] flex-1 rounded-[19px] border border-line px-3 text-sm font-semibold text-forest"
                  >
                    Hide Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewPod?.(order.id)}
                    className="min-h-[44px] min-w-[44px] flex-1 rounded-[19px] border border-line px-3 text-sm font-semibold text-forest"
                  >
                    Refresh Link
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={pod?.loading}
                onClick={() => onViewPod?.(order.id)}
                className="min-h-[44px] min-w-[44px] rounded-[19px] border border-forest px-4 text-sm font-bold text-forest disabled:opacity-60"
              >
                {pod?.loading ? 'Loading…' : 'View Proof of Delivery'}
              </button>
            )}
            {pod?.error ? (
              <p role="alert" className="rounded-[12px] bg-locked p-2 text-xs font-semibold text-cutoff">
                {pod.error}
              </p>
            ) : null}
          </>
        ) : null}
        {order.pod_purged ? (
          <p className="text-xs text-muted">Proof of Delivery photo expired (30-day retention)</p>
        ) : null}
      </div>
    </article>
  );
}

interface OrdersResponse {
  orders: OrderView[];
  next_cursor: string | null;
}

const POD_ERRORS: Record<number, string> = {
  410: 'This Proof of Delivery photo has expired (30-day retention).',
  404: 'Proof of Delivery photo is not available for this order.',
  502: 'We could not generate the photo link right now. Please try again.',
};

export function OrdersClient() {
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pods, setPods] = useState<Record<string, PodState>>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    void (async () => {
      try {
        const res = await fetch('/api/orders', { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error('load');
        const body = (await res.json()) as OrdersResponse;
        setOrders(body.orders);
        setNextCursor(body.next_cursor);
        setError(null);
      } catch {
        if (controller.signal.aborted) return;
        setError('We could not load your orders. Please try again.');
      }
    })();
    return () => controller.abort();
  }, []);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/orders?cursor=${encodeURIComponent(nextCursor)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('more');
      const body = (await res.json()) as OrdersResponse;
      setOrders((prev) => [...(prev ?? []), ...body.orders]);
      setNextCursor(body.next_cursor);
    } catch {
      setError('We could not load more orders.');
    } finally {
      setLoadingMore(false);
    }
  };

  const viewPod = useCallback(async (orderId: string) => {
    setPods((p) => ({ ...p, [orderId]: { loading: true, url: p[orderId]?.url ?? null, error: null, open: p[orderId]?.open ?? false } }));
    try {
      const res = await fetch(`/api/orders/${orderId}/pod`, { cache: 'no-store' });
      if (!res.ok) {
        setPods((p) => ({
          ...p,
          [orderId]: { loading: false, url: null, open: false, error: POD_ERRORS[res.status] ?? 'Unable to load the photo.' },
        }));
        return;
      }
      const body = (await res.json()) as { signed_url: string };
      setPods((p) => ({ ...p, [orderId]: { loading: false, url: body.signed_url, open: true, error: null } }));
    } catch {
      setPods((p) => ({
        ...p,
        [orderId]: { loading: false, url: null, open: false, error: 'Unable to load the photo.' },
      }));
    }
  }, []);

  const hidePod = useCallback((orderId: string) => {
    setPods((p) => ({ ...p, [orderId]: { loading: false, url: null, error: null, open: false } }));
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-xl font-extrabold text-forest">My Orders</h1>
      {error ? (
        <p role="alert" className="rounded-[16px] border border-line bg-locked p-3 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {orders === null && !error ? <p className="text-sm text-muted">Loading your orders…</p> : null}
      {orders !== null && orders.length === 0 ? (
        <div className="rounded-[16px] border border-line bg-white p-4 text-center">
          <p className="text-sm text-muted">You have not placed any orders yet.</p>
          <Link
            href="/"
            className="mt-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[19px] bg-forest px-4 text-sm font-bold text-white"
          >
            Browse Fresh Eggs
          </Link>
        </div>
      ) : null}
      {orders?.map((order) => (
        <OrderHistoryCard key={order.id} order={order} pod={pods[order.id]} onViewPod={viewPod} onHidePod={hidePod} />
      ))}
      {nextCursor ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="min-h-[44px] rounded-[19px] border border-forest px-4 text-sm font-bold text-forest disabled:opacity-60"
        >
          {loadingMore ? 'Loading…' : 'Load More'}
        </button>
      ) : null}
    </div>
  );
}
