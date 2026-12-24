import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { role: 'CUSTOMER', fullName: 'Test Operator' } as { role: string; fullName: string },
  listAdminOrders: vi.fn(),
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-orders.service', () => ({ listAdminOrders: h.listAdminOrders }));

import AdminLayout from '@/app/admin/layout';
import AdminOrdersPage from '@/app/admin/orders/page';
import {
  ADMIN_ORDER_TABS,
  AdminOrdersClient,
  AdminOrdersTable,
  buildAdminOrdersQueryString,
} from '@/components/admin/AdminOrdersClient';
import type { AdminOrderRow, AdminOrdersData } from '@/components/admin/AdminOrdersClient';
import { ForceReassignModal } from '@/components/admin/ForceReassignModal';
import { PackingSummaryTable } from '@/components/admin/PackingSummaryPanel';

const baseOrder = (over: Record<string, unknown>): AdminOrderRow =>
  ({
    id: 'o-1',
    order_number: 'EG-26KABCD',
    invoice_number: null,
    source: 'WEB',
    order_type: 'ONE_TIME',
    version: 3,
    status: 'CONFIRMED',
    delivery_date: '2026-12-25',
    route_sequence: null,
    payment_mode: 'COD',
    payment_status: 'PENDING',
    total_amount_paise: 12500,
    address_snapshot: { flat_no: 'A-101', pincode: '500001' },
    customer: { id: 'u-1', full_name: 'Asha Rao', phone: '+919876543210' },
    assigned_partner: null,
    slot: { id: 's-1', name: 'Morning' },
    items: [
      {
        product_name_snapshot: 'Farm Eggs',
        variant_label_snapshot: 'Tray of 30',
        net_quantity: 2,
        oos_refunded_qty: 0,
      },
    ],
    has_pod: false,
    gps_review_flagged: false,
    has_bill: false,
    ...over,
  }) as unknown as AdminOrderRow;

const partners = [
  { id: 'p-1', full_name: 'Ravi Rider', phone: '+919000000001', is_active: true },
  { id: 'p-2', full_name: 'Sita Rider', phone: '+919000000002', is_active: true },
];

const data = (orders: AdminOrderRow[]): AdminOrdersData =>
  ({
    orders,
    next_cursor: null,
    has_more: false,
    limit: 25,
    delivery_partners: partners,
    slots: [{ id: 's-1', name: 'Morning', slot_type: 'STANDARD', window_start: '06:00', window_end: '09:00' }],
  }) as unknown as AdminOrdersData;

beforeEach(() => {
  h.session = { role: 'CUSTOMER', fullName: 'Test Operator' };
  h.listAdminOrders.mockReset();
});

describe('AdminLayout', () => {
  const render = async () => renderToStaticMarkup(await AdminLayout({ children: createElement('div', null, 'child') }));

  it('OPERATIONS_STAFF sees Orders + Shift COD but not Disputes', async () => {
    h.session = { role: 'OPERATIONS_STAFF', fullName: 'Ops Olive' };
    const html = await render();
    expect(html).toContain('Eggscellent Control Room');
    expect(html).toContain('Operations Staff');
    expect(html).toContain('Ops Olive');
    expect(html).toContain('href="/admin/orders"');
    expect(html).toContain('href="/admin/cod-shifts"');
    expect(html).not.toContain('/admin/disputes');
    expect(html).not.toContain('/delivery');
  });

  it('SUPER_ADMIN also sees Disputes', async () => {
    h.session = { role: 'SUPER_ADMIN', fullName: 'Boss' };
    const html = await render();
    expect(html).toContain('Super Admin');
    expect(html).toContain('href="/admin/orders"');
    expect(html).toContain('href="/admin/cod-shifts"');
    expect(html).toContain('href="/admin/disputes"');
  });

  it.each(['CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound()', async (role) => {
    h.session = { role, fullName: 'x' };
    await expect(render()).rejects.toBe(h.notFoundSentinel);
  });
});

describe('AdminOrdersPage', () => {
  it('throws notFound() for CUSTOMER before listAdminOrders runs', async () => {
    await expect(AdminOrdersPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listAdminOrders).not.toHaveBeenCalled();
  });

  it('loads the UNASSIGNED tab for staff', async () => {
    h.session = { role: 'OPERATIONS_STAFF', fullName: 'Ops' };
    h.listAdminOrders.mockResolvedValue(data([]));
    await AdminOrdersPage();
    expect(h.listAdminOrders).toHaveBeenCalledWith({ tab: 'UNASSIGNED', limit: 25 });
  });
});

describe('buildAdminOrdersQueryString', () => {
  it('serializes set params and omits empty ones', () => {
    const qs = new URLSearchParams(
      buildAdminOrdersQueryString({
        tab: 'ALL',
        q: ' EG-26 ',
        delivery_date: '',
        slot_id: 's-1',
        payment_mode: 'COD',
        limit: 50,
        cursor: 'abc',
      }),
    );
    expect(Object.fromEntries(qs)).toEqual({
      tab: 'ALL',
      q: 'EG-26',
      slot_id: 's-1',
      payment_mode: 'COD',
      limit: '50',
      cursor: 'abc',
    });
  });

  it('returns an empty string when nothing is set', () => {
    expect(buildAdminOrdersQueryString({ q: '', cursor: null })).toBe('');
  });
});

describe('AdminOrdersTable / AdminOrdersClient', () => {
  const rows = [
    baseOrder({ id: 'o-1', status: 'CONFIRMED' }),
    baseOrder({ id: 'o-2', order_number: 'EG-26KWXYZ', status: 'ASSIGNED' }),
    baseOrder({
      id: 'o-3',
      order_number: 'EG-26KOUT1',
      status: 'OUT_FOR_DELIVERY',
      gps_review_flagged: true,
      has_pod: true,
      assigned_partner: partners[0],
    }),
    baseOrder({
      id: 'o-4',
      order_number: 'EG-26KDEL1',
      status: 'DELIVERED',
      has_bill: true,
      invoice_number: 'EG/2026-27/00001',
    }),
    baseOrder({ id: 'o-5', order_number: 'EG-26KDEL2', status: 'DELIVERED', has_bill: false }),
  ];

  it('renders sticky header, scroll wrapper, and conditional actions', () => {
    const html = renderToStaticMarkup(<AdminOrdersTable orders={rows} />);
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('sticky top-0 z-10');
    expect(html.match(/Bill of Supply/g)).toHaveLength(1);
    expect(html).toContain('href="/orders/o-4/bill"');
    expect(html).not.toContain('/orders/o-5/bill');
    expect(html.match(/Force Reassign/g)).toHaveLength(1);
    expect(html).toContain('GPS &gt; 250m');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toContain('/delivery');
  });

  it('shows OOS note and formatted money', () => {
    const html = renderToStaticMarkup(
      <AdminOrdersTable
        orders={[
          baseOrder({
            items: [{ product_name_snapshot: 'Eggs', variant_label_snapshot: '6', net_quantity: 1, oos_refunded_qty: 2 }],
          }),
        ]}
      />,
    );
    expect(html).toContain('2 OOS refunded');
    expect(html).toContain('₹125.00');
  });

  it('client renders all 8 tabs and bulk toolbar on UNASSIGNED', () => {
    const html = renderToStaticMarkup(
      <AdminOrdersClient initialData={data(rows)} initialTab="UNASSIGNED" todayIst="2026-12-24" actorRole="SUPER_ADMIN" />,
    );
    expect(ADMIN_ORDER_TABS).toHaveLength(8);
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(8);
    expect(html).toContain('All Orders Search');
    expect(html).toContain('Assign Selected (0)');
    expect(html).toContain('Sign Out');
    expect(html).not.toContain('/delivery');
  });

  it('client hides bulk toolbar on non-bulk tabs', () => {
    const html = renderToStaticMarkup(
      <AdminOrdersClient initialData={data(rows)} initialTab="DELIVERED" todayIst="2026-12-24" actorRole="OPERATIONS_STAFF" />,
    );
    expect(html).not.toContain('Assign Selected');
  });
});

describe('PackingSummaryTable', () => {
  const summary = {
    delivery_date: '2026-12-25',
    slot: { id: 's-1', name: 'Morning' },
    order_counts: { total: 6, confirmed: 3, assigned: 2, out_for_delivery: 1 },
    total_packs: 14,
    items: [
      {
        variant_id: 'v-1',
        product_name: 'Farm Eggs',
        variant_label: 'Tray of 30',
        net_quantity: 30,
        batch_number: 'B-2026-77',
        total_packs: 14,
        unassigned_packs: 7,
        assigned_packs: 4,
        out_for_delivery_packs: 3,
        order_count: 6,
      },
    ],
  };

  it('renders SQL totals and batch number', () => {
    const html = renderToStaticMarkup(<PackingSummaryTable summary={summary} />);
    expect(html).toContain('B-2026-77');
    expect(html).toContain('Total Packs: 14');
    expect(html).toContain('Unassigned: 3');
    expect(html).toContain('Out for Delivery: 1');
    expect(html).toContain('<td class="px-3 py-2 align-top text-sm font-bold">14</td>');
  });

  it('renders an empty state', () => {
    const html = renderToStaticMarkup(<PackingSummaryTable summary={{ ...summary, items: [], total_packs: 0 }} />);
    expect(html).toContain('No active orders to pack');
    expect(html).not.toContain('<table');
  });
});

describe('ForceReassignModal', () => {
  const order = baseOrder({ id: 'o-3', order_number: 'EG-26KOUT1', status: 'OUT_FOR_DELIVERY', version: 7, assigned_partner_id: 'p-1', assigned_partner: partners[0] });
  const noop = () => undefined;

  it('renders warning, summary, confirmation, and disabled submit', () => {
    const html = renderToStaticMarkup(
      <ForceReassignModal order={order} deliveryPartners={partners} onClose={noop} onSuccess={noop} onStaleConflict={noop} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('0s revocation');
    expect(html).toContain('EG-26KOUT1');
    expect(html).toContain('v7');
    expect(html).toContain('I confirm this order is OUT FOR DELIVERY');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Force Reassign<\/button>/);
    expect(html).not.toContain('Ravi Rider</option>');
    expect(html).toContain('Sita Rider</option>');
  });
});
