'use client';

import { useCallback, useState } from 'react';
import type { AdminOrderTab } from '@/shared/schemas/ops';
import type { listAdminOrders } from '@/server/domain/admin-orders.service';
import { formatInr } from '@/shared/utils/money';
import { FilingExportPanel } from '@/components/admin/FilingExportPanel';
import { ForceReassignModal } from '@/components/admin/ForceReassignModal';
import { PackingSummaryPanel } from '@/components/admin/PackingSummaryPanel';
import { ManualOrderModal } from '@/components/admin/ManualOrderModal';
import { ManualWalletModal } from '@/components/admin/ManualWalletModal';
import { OrderCancelModal, OrderOosModal } from '@/components/admin/OrderOosCancelModals';

export type AdminOrdersData = Awaited<ReturnType<typeof listAdminOrders>>;
export type AdminOrderRow = AdminOrdersData['orders'][number];

export const ADMIN_ORDER_TABS: ReadonlyArray<{ id: AdminOrderTab; label: string }> = [
  { id: 'UNASSIGNED', label: 'Unassigned' },
  { id: 'ASSIGNED', label: 'Assigned' },
  { id: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
  { id: 'DISPUTED_HOLD', label: 'Disputed Hold' },
  { id: 'DELIVERED', label: 'Delivered' },
  { id: 'PENDING_PAYMENT', label: 'Pending Payment' },
  { id: 'CANCELLED_FAILED', label: 'Cancelled / Failed' },
  { id: 'ALL', label: 'All Orders Search' },
];

export interface AdminOrderFilters {
  q?: string;
  delivery_date?: string;
  date_from?: string;
  date_to?: string;
  slot_id?: string;
  partner_id?: string;
  payment_mode?: string;
}

export interface AdminOrdersQueryParams extends AdminOrderFilters {
  tab?: string;
  limit?: number;
  cursor?: string | null;
}

export function buildAdminOrdersQueryString(params: AdminOrdersQueryParams): string {
  const out = new URLSearchParams();
  const keys = ['tab', 'q', 'delivery_date', 'date_from', 'date_to', 'slot_id', 'partner_id', 'payment_mode'] as const;
  for (const key of keys) {
    const value = params[key]?.trim();
    if (value) out.set(key, value);
  }
  if (params.limit !== undefined) out.set('limit', String(params.limit));
  if (params.cursor) out.set('cursor', params.cursor);
  return out.toString();
}

const BULK_TABS: ReadonlySet<AdminOrderTab> = new Set<AdminOrderTab>(['UNASSIGNED', 'ASSIGNED', 'ALL']);
const SELECTABLE_STATUSES: ReadonlySet<string> = new Set(['CONFIRMED', 'ASSIGNED']);

const th = 'sticky top-0 z-10 whitespace-nowrap bg-white px-3 py-2 text-left text-xs font-bold uppercase text-muted';
const td = 'px-3 py-2 align-top text-sm';
const field = 'mt-1 rounded-md border border-line bg-white px-2 py-1 text-sm font-normal';

function addressParts(snapshot: unknown): { flat: string; pincode: string } {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const structured = [str(s.flat_floor), str(s.building_street)].filter(Boolean).join(', ');
  return { flat: structured || str(s.flat_no) || str(s.flat) || str(s.line1), pincode: str(s.pincode) };
}

const OOS_STATUSES: ReadonlySet<string> = new Set(['CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'DISPUTED_HOLD']);
const CANCEL_STATUSES: ReadonlySet<string> = new Set(['CONFIRMED', 'ASSIGNED']);

interface ItemView {
  name: string;
  label: string;
  net: number;
  oos: number;
}

function itemViews(order: AdminOrderRow): ItemView[] {
  return order.items.map((raw) => {
    const i = raw as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === 'number' ? v : 0);
    return {
      name: String(i.product_name_snapshot ?? ''),
      label: String(i.variant_label_snapshot ?? ''),
      net: n(i.net_quantity),
      oos: n(i.oos_refunded_qty),
    };
  });
}

export function AdminOrdersTable({
  orders,
  selectedIds = [],
  onToggle,
  onForceReassign,
  actorRole,
  onOpenOos,
  onOpenCancel,
}: {
  actorRole?: string;
  onOpenOos?: (order: AdminOrderRow) => void;
  onOpenCancel?: (order: AdminOrderRow) => void;
  orders: readonly AdminOrderRow[];
  selectedIds?: readonly string[];
  onToggle?: (order: AdminOrderRow) => void;
  onForceReassign?: (order: AdminOrderRow) => void;
}) {
  if (orders.length === 0) {
    return <p className="rounded-md border border-line bg-white p-6 text-sm text-muted">No orders match these filters.</p>;
  }
  return (
    <div className="max-h-[70vh] overflow-x-auto overflow-y-auto rounded-md border border-line bg-white">
      <table className="w-full min-w-[1100px] border-collapse">
        <thead className="sticky top-0 z-10 bg-white">
          <tr className="border-b border-line">
            <th className={th}>
              <span className="sr-only">Select</span>
            </th>
            <th className={th}>Order</th>
            <th className={th}>Delivery</th>
            <th className={th}>Customer</th>
            <th className={th}>Items</th>
            <th className={th}>Payment</th>
            <th className={th}>Rider &amp; POD</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => {
            const addr = addressParts(o.address_snapshot);
            const selectable = SELECTABLE_STATUSES.has(o.status);
            return (
              <tr key={o.id} className="border-b border-line">
                <td className={td}>
                  {selectable ? (
                    <input
                      type="checkbox"
                      aria-label={`Select order ${o.order_number}`}
                      checked={selectedIds.includes(o.id)}
                      onChange={() => onToggle?.(o)}
                    />
                  ) : null}
                </td>
                <td className={td}>
                  <p className="font-bold">{o.order_number}</p>
                  {o.invoice_number ? <p className="text-xs text-muted">{o.invoice_number}</p> : null}
                  <p className="text-xs text-muted">
                    {o.source} · {o.order_type} · v{o.version}
                  </p>
                </td>
                <td className={td}>
                  <p>{o.delivery_date}</p>
                  <p className="text-xs text-muted">{o.slot?.name ?? '—'}</p>
                  {o.route_sequence !== null ? <p className="text-xs text-muted">Stop #{o.route_sequence}</p> : null}
                </td>
                <td className={td}>
                  <p className="font-semibold">{o.customer?.full_name ?? '—'}</p>
                  <p className="text-xs text-muted">{o.customer?.phone ?? ''}</p>
                  <p className="text-xs text-muted">{[addr.flat, addr.pincode].filter(Boolean).join(' · ')}</p>
                </td>
                <td className={td}>
                  <ul>
                    {itemViews(o).map((i, idx) => (
                      <li key={idx}>
                        {i.net} × {i.name} {i.label}
                        {i.oos > 0 ? <span className="ml-1 text-xs text-cutoff">({i.oos} OOS refunded)</span> : null}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className={td}>
                  <p>{o.payment_mode}</p>
                  <p className="text-xs text-muted">{o.payment_status}</p>
                  <p className="font-bold">{formatInr(o.total_amount_paise)}</p>
                </td>
                <td className={td}>
                  <p>{o.assigned_partner?.full_name ?? '—'}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {o.has_pod ? (
                      <span className="rounded-md bg-pale-green px-2 py-0.5 text-xs font-bold">POD</span>
                    ) : null}
                    {o.gps_review_flagged ? (
                      <span className="rounded-md bg-pale-yellow px-2 py-0.5 text-xs font-bold text-cutoff">GPS &gt; 250m</span>
                    ) : null}
                  </div>
                </td>
                <td className={td}>
                  <span className="rounded-md bg-pale-green px-2 py-0.5 text-xs font-bold">{o.status}</span>
                </td>
                <td className={td}>
                  <div className="flex flex-col items-start gap-1">
                    {o.status === 'OUT_FOR_DELIVERY' ? (
                      <button
                        type="button"
                        onClick={() => onForceReassign?.(o)}
                        className="rounded-md border border-cutoff px-2 py-1 text-xs font-bold text-cutoff"
                      >
                        Force Reassign
                      </button>
                    ) : null}
                    {actorRole === 'SUPER_ADMIN' && OOS_STATUSES.has(o.status) ? (
                      <button
                        type="button"
                        onClick={() => onOpenOos?.(o)}
                        className="rounded-md border border-line px-2 py-1 text-xs font-bold"
                      >
                        OOS
                      </button>
                    ) : null}
                    {actorRole === 'SUPER_ADMIN' && CANCEL_STATUSES.has(o.status) ? (
                      <button
                        type="button"
                        onClick={() => onOpenCancel?.(o)}
                        className="rounded-md border border-cutoff px-2 py-1 text-xs font-bold text-cutoff"
                      >
                        Cancel
                      </button>
                    ) : null}
                    {o.has_bill ? (
                      <a
                        href={`/orders/${o.id}/bill`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-bold underline"
                      >
                        Bill of Supply
                      </a>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const PAYMENT_MODES = ['WALLET', 'COD', 'ONLINE_PG', 'PAID_OFFLINE'] as const;
const PAGE_SIZES = [25, 50, 100] as const;

async function readError(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return { code: body?.error?.code ?? 'ERROR', message: body?.error?.message ?? 'Request failed.' };
}

export function AdminOrdersClient({
  initialData,
  initialTab,
  todayIst,
  actorRole,
}: {
  initialData: AdminOrdersData;
  initialTab: AdminOrderTab;
  todayIst: string;
  actorRole: string;
}) {
  const [data, setData] = useState<AdminOrdersData>(initialData);
  const [orders, setOrders] = useState<AdminOrderRow[]>(initialData.orders);
  const [nextCursor, setNextCursor] = useState<string | null>(initialData.next_cursor);
  const [hasMore, setHasMore] = useState(initialData.has_more);
  const [tab, setTab] = useState<AdminOrderTab>(initialTab);
  const [filters, setFilters] = useState<AdminOrderFilters>({});
  const [limit, setLimit] = useState<number>(initialData.limit);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkPartner, setBulkPartner] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reassigning, setReassigning] = useState<AdminOrderRow | null>(null);
  const [packingOpen, setPackingOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [oosOrder, setOosOrder] = useState<AdminOrderRow | null>(null);
  const [cancelOrder, setCancelOrder] = useState<AdminOrderRow | null>(null);

  const load = useCallback(
    async (nextTab: AdminOrderTab, nextFilters: AdminOrderFilters, nextLimit: number, cursor?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const qs = buildAdminOrdersQueryString({ ...nextFilters, tab: nextTab, limit: nextLimit, cursor });
        const res = await fetch(`/api/admin/orders?${qs}`, { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok) {
          setError((await readError(res)).message);
          return;
        }
        const next = (await res.json()) as AdminOrdersData;
        setData(next);
        setOrders((prev) => (cursor ? [...prev, ...next.orders] : next.orders));
        setNextCursor(next.next_cursor);
        setHasMore(next.has_more);
        if (!cursor) setSelected([]);
      } catch {
        setError('Network error while loading orders.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const refresh = () => load(tab, filters, limit);

  function selectTab(next: AdminOrderTab) {
    setTab(next);
    void load(next, filters, limit);
  }

  function clearFilters() {
    setFilters({});
    setLimit(25);
    void load(tab, {}, 25);
  }

  function toggle(order: AdminOrderRow) {
    setSelected((prev) => (prev.includes(order.id) ? prev.filter((id) => id !== order.id) : [...prev, order.id]));
  }

  async function assignSelected() {
    const chosen = orders.filter((o) => selected.includes(o.id));
    if (chosen.length === 0 || !bulkPartner) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/orders/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          partner_id: bulkPartner,
          assignments: chosen.map((o) => ({ order_id: o.id, expected_version: o.version })),
        }),
      });
      if (res.ok) {
        setNotice(`Assigned ${chosen.length} order(s).`);
      } else {
        const err = await readError(res);
        setError(
          err.code === 'STALE_ORDER_VERSION' || err.code === 'ALREADY_DELIVERED'
            ? `${err.message} The table has been refreshed.`
            : err.message,
        );
      }
    } catch {
      setError('Network error while assigning orders.');
    } finally {
      setLoading(false);
    }
    await load(tab, filters, limit);
  }

  async function signOut() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: '{}',
      });
    } finally {
      window.location.assign('/login');
    }
  }

  const setFilter = (key: keyof AdminOrderFilters, value: string) => setFilters((f) => ({ ...f, [key]: value }));

  return (
    <main className="space-y-4" data-actor-role={actorRole}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-extrabold">Order Pipeline</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
          >
            New Manual Order
          </button>
          {actorRole === 'SUPER_ADMIN' ? (
            <button
              type="button"
              onClick={() => setWalletOpen(true)}
              className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
            >
              Manual Wallet Adjust
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setPackingOpen((v) => !v)}
            aria-expanded={packingOpen}
            className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
          >
            Packing Summary
          </button>
          <button
            type="button"
            onClick={() => setExportsOpen((v) => !v)}
            aria-expanded={exportsOpen}
            className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold"
          >
            Exports &amp; GST/ITR-4
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-md border border-line bg-white px-3 py-2 text-sm font-bold disabled:opacity-60"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-md bg-forest px-3 py-2 text-sm font-bold text-white"
          >
            Sign Out
          </button>
        </div>
      </div>

      {packingOpen ? <PackingSummaryPanel slots={data.slots} defaultDateIst={todayIst} /> : null}
      {exportsOpen ? (
        <FilingExportPanel
          actorRole={actorRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'OPERATIONS_STAFF'}
          slots={data.slots}
          defaultDateIst={todayIst}
        />
      ) : null}

      <div role="tablist" aria-label="Order pipeline tabs" className="flex flex-wrap gap-1">
        {ADMIN_ORDER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => selectTab(t.id)}
            className={`rounded-md px-3 py-2 text-sm font-bold ${
              tab === t.id ? 'bg-forest text-white' : 'border border-line bg-white text-forest'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form
        className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load(tab, filters, limit);
        }}
      >
        <label className="flex flex-col text-xs font-bold">
          Search
          <input
            type="search"
            placeholder="Order #, invoice #, or phone"
            value={filters.q ?? ''}
            onChange={(e) => setFilter('q', e.target.value)}
            className={field}
          />
        </label>
        <label className="flex flex-col text-xs font-bold">
          Delivery date
          <input type="date" value={filters.delivery_date ?? ''} onChange={(e) => setFilter('delivery_date', e.target.value)} className={field} />
        </label>
        <label className="flex flex-col text-xs font-bold">
          From
          <input type="date" value={filters.date_from ?? ''} onChange={(e) => setFilter('date_from', e.target.value)} className={field} />
        </label>
        <label className="flex flex-col text-xs font-bold">
          To
          <input type="date" value={filters.date_to ?? ''} onChange={(e) => setFilter('date_to', e.target.value)} className={field} />
        </label>
        <label className="flex flex-col text-xs font-bold">
          Slot
          <select value={filters.slot_id ?? ''} onChange={(e) => setFilter('slot_id', e.target.value)} className={field}>
            <option value="">All slots</option>
            {data.slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs font-bold">
          Rider
          <select value={filters.partner_id ?? ''} onChange={(e) => setFilter('partner_id', e.target.value)} className={field}>
            <option value="">All riders</option>
            {data.delivery_partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs font-bold">
          Payment
          <select value={filters.payment_mode ?? ''} onChange={(e) => setFilter('payment_mode', e.target.value)} className={field}>
            <option value="">All modes</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs font-bold">
          Page size
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className={field}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={loading} className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
          Apply
        </button>
        <button type="button" onClick={clearFilters} className="rounded-md border border-line px-4 py-2 text-sm font-bold">
          Clear
        </button>
      </form>

      {BULK_TABS.has(tab) ? (
        <div className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-pale-green p-3">
          <label className="flex flex-col text-xs font-bold">
            Assign to rider
            <select value={bulkPartner} onChange={(e) => setBulkPartner(e.target.value)} className={field}>
              <option value="">Select rider…</option>
              {data.delivery_partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void assignSelected()}
            disabled={loading || selected.length === 0 || !bulkPartner}
            className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:bg-disabled"
          >
            Assign Selected ({selected.length})
          </button>
        </div>
      ) : null}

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

      <AdminOrdersTable orders={orders} selectedIds={selected} onToggle={toggle} onForceReassign={setReassigning}
        actorRole={actorRole}
        onOpenOos={setOosOrder}
        onOpenCancel={setCancelOrder}
      />

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted">Showing {orders.length} order(s)</span>
        {hasMore && nextCursor ? (
          <button
            type="button"
            onClick={() => void load(tab, filters, limit, nextCursor)}
            disabled={loading}
            className="rounded-md border border-line bg-white px-4 py-2 font-bold disabled:opacity-60"
          >
            Load More
          </button>
        ) : null}
      </div>

      {manualOpen ? (
        <ManualOrderModal
          actorRole={actorRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'OPERATIONS_STAFF'}
          slots={data.slots}
          defaultDateIst={todayIst}
          onClose={() => setManualOpen(false)}
          onCreated={() => {
            setManualOpen(false);
            setNotice('Manual order created.');
            void refresh();
          }}
        />
      ) : null}

      {walletOpen && actorRole === 'SUPER_ADMIN' ? <ManualWalletModal onClose={() => setWalletOpen(false)} /> : null}

      {oosOrder && actorRole === 'SUPER_ADMIN' ? (
        <OrderOosModal
          order={oosOrder}
          onClose={() => setOosOrder(null)}
          onSuccess={() => {
            setOosOrder(null);
            setNotice('OOS recorded.');
            void refresh();
          }}
          onStaleConflict={() => {
            setOosOrder(null);
            void refresh();
          }}
        />
      ) : null}

      {cancelOrder && actorRole === 'SUPER_ADMIN' ? (
        <OrderCancelModal
          order={cancelOrder}
          onClose={() => setCancelOrder(null)}
          onSuccess={() => {
            setCancelOrder(null);
            setNotice('Order cancelled.');
            void refresh();
          }}
          onStaleConflict={() => {
            setCancelOrder(null);
            void refresh();
          }}
        />
      ) : null}

      {reassigning ? (
        <ForceReassignModal
          order={reassigning}
          deliveryPartners={data.delivery_partners}
          onClose={() => setReassigning(null)}
          onSuccess={() => {
            setReassigning(null);
            setNotice('Order force-reassigned.');
            void refresh();
          }}
          onStaleConflict={() => {
            setReassigning(null);
            void refresh();
          }}
        />
      ) : null}
    </main>
  );
}

export default AdminOrdersClient;
