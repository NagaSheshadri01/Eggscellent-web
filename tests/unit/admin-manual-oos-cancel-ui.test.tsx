import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdminOrdersClient, AdminOrdersTable } from '@/components/admin/AdminOrdersClient';
import type { AdminOrderRow, AdminOrdersData } from '@/components/admin/AdminOrdersClient';
import { ManualOrderModal } from '@/components/admin/ManualOrderModal';
import type { ManualLookupResponse } from '@/components/admin/ManualOrderModal';
import { OrderCancelModal, OrderOosModal } from '@/components/admin/OrderOosCancelModals';

const slots = [{ id: 's-1', name: 'Morning' }];

const order = (over: Record<string, unknown> = {}): AdminOrderRow =>
  ({
    id: 'o-1',
    order_number: 'EG-26KABCD',
    invoice_number: null,
    source: 'ADMIN',
    order_type: 'ONE_TIME',
    version: 3,
    status: 'CONFIRMED',
    delivery_date: '2026-12-25',
    route_sequence: null,
    payment_mode: 'COD',
    payment_status: 'PENDING',
    total_amount_paise: 12500,
    address_snapshot: { flat_floor: 'Flat 4B', building_street: 'Rose Apartments', pincode: '500001' },
    customer: { id: 'u-1', full_name: 'Asha Rao', phone: '+919876543210' },
    assigned_partner: null,
    slot: { id: 's-1', name: 'Morning' },
    items: [
      {
        variant_id: 'v-1',
        product_name_snapshot: 'Farm Eggs',
        variant_label_snapshot: 'Tray of 30',
        quantity: 5,
        oos_refunded_qty: 2,
        net_quantity: 3,
      },
    ],
    has_pod: false,
    gps_review_flagged: false,
    has_bill: false,
    ...over,
  }) as unknown as AdminOrderRow;

const manual = (role: 'OPERATIONS_STAFF' | 'SUPER_ADMIN', initialLookup: ManualLookupResponse | null = null) =>
  renderToStaticMarkup(
    createElement(ManualOrderModal, {
      actorRole: role,
      slots,
      defaultDateIst: '2026-12-25',
      initialCatalog: [],
      initialLookup,
      onClose: () => undefined,
      onCreated: () => undefined,
    }),
  );

describe('ManualOrderModal', () => {
  it('OPERATIONS_STAFF: COD only, no fee override, no WALLET/ONLINE_PG', () => {
    const html = manual('OPERATIONS_STAFF');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Operations Staff: COD with standard delivery fee only');
    expect(html).not.toContain('PAID_OFFLINE');
    expect(html).not.toContain('waive_delivery_fee');
    expect(html).not.toContain('₹0 override');
    expect(html).not.toContain('WALLET');
    expect(html).not.toContain('ONLINE_PG');
  });

  it('SUPER_ADMIN: COD + PAID_OFFLINE + fee override, no WALLET/ONLINE_PG', () => {
    const html = manual('SUPER_ADMIN');
    expect(html).toContain('>COD<');
    expect(html).toContain('PAID_OFFLINE');
    expect(html).toContain('waive_delivery_fee');
    expect(html).toContain('Waive delivery fee (₹0 override)');
    expect(html).not.toContain('WALLET');
    expect(html).not.toContain('ONLINE_PG');
  });

  it('renders the duplicate Date+Slot warning with existing order numbers', () => {
    const html = manual('OPERATIONS_STAFF', {
      phone: '+919876543210',
      customer: null,
      addresses: [],
      has_duplicate: true,
      duplicate_orders: [{ id: 'o-9', order_number: 'EG-26KDUPL' }],
    } as unknown as ManualLookupResponse);
    expect(html).toContain('Customer already has an active order for this date and slot');
    expect(html).toContain('EG-26KDUPL');
  });

  it('shows inline address inputs for unregistered callers', () => {
    const html = manual('OPERATIONS_STAFF');
    expect(html).toContain('Flat / floor');
    expect(html).toContain('Building / street');
    expect(html).toContain('auto-upserted atomically');
  });
});

describe('OrderOosModal', () => {
  const html = renderToStaticMarkup(
    createElement(OrderOosModal, { order: order(), onClose: () => undefined, onStaleConflict: () => undefined }),
  );
  it('renders net quantities, select-all, and the warning', () => {
    expect(html).toContain('role="dialog"');
    expect(html).toContain('remaining 3');
    expect(html).toContain('max="3"');
    expect(html).toContain('Select All Remaining (Total OOS)');
    expect(html).toContain('NEVER restore one_time_stock_count');
    expect(html).toContain('auto-promotes to');
    expect(html).toContain('EG-26KABCD');
  });
  it('disables submit while reason/qty are empty', () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm OOS<\/button>/);
  });
});

describe('OrderCancelModal', () => {
  const html = renderToStaticMarkup(
    createElement(OrderCancelModal, { order: order(), onClose: () => undefined, onStaleConflict: () => undefined }),
  );
  it('renders reason, restore_stock checkbox, disabled submit', () => {
    expect(html).toContain('role="dialog"');
    expect(html).toContain('<textarea');
    expect(html).toContain('restore_stock');
    expect(html).toContain('Restore One-Time stock count (if deducted)');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Cancel Order<\/button>/);
  });
});

describe('AdminOrdersTable / AdminOrdersClient actions', () => {
  const table = (role: string | undefined, status: string) =>
    renderToStaticMarkup(createElement(AdminOrdersTable, { orders: [order({ status })], actorRole: role }));
  const actions = (h: string) => ({ oos: h.includes('>OOS<'), cancel: h.includes('>Cancel<') });

  it('SUPER_ADMIN gets OOS + Cancel on CONFIRMED/ASSIGNED', () => {
    expect(actions(table('SUPER_ADMIN', 'CONFIRMED'))).toEqual({ oos: true, cancel: true });
    expect(actions(table('SUPER_ADMIN', 'ASSIGNED'))).toEqual({ oos: true, cancel: true });
  });
  it('SUPER_ADMIN gets OOS but no Cancel on OUT_FOR_DELIVERY / DISPUTED_HOLD', () => {
    expect(actions(table('SUPER_ADMIN', 'OUT_FOR_DELIVERY'))).toEqual({ oos: true, cancel: false });
    expect(actions(table('SUPER_ADMIN', 'DISPUTED_HOLD'))).toEqual({ oos: true, cancel: false });
  });
  it('omits both on DELIVERED/CANCELLED and for OPERATIONS_STAFF', () => {
    expect(actions(table('SUPER_ADMIN', 'DELIVERED'))).toEqual({ oos: false, cancel: false });
    expect(actions(table('SUPER_ADMIN', 'CANCELLED'))).toEqual({ oos: false, cancel: false });
    expect(actions(table('OPERATIONS_STAFF', 'CONFIRMED'))).toEqual({ oos: false, cancel: false });
    expect(actions(table(undefined, 'CONFIRMED'))).toEqual({ oos: false, cancel: false });
  });
  it('renders flat_floor and building_street in the Customer column', () => {
    expect(table('SUPER_ADMIN', 'CONFIRMED')).toContain('Flat 4B, Rose Apartments · 500001');
  });
  it('renders New Manual Order for both roles', () => {
    const data = { orders: [order()], next_cursor: null, has_more: false, limit: 25, delivery_partners: [], slots } as unknown as AdminOrdersData;
    for (const role of ['OPERATIONS_STAFF', 'SUPER_ADMIN']) {
      const h = renderToStaticMarkup(
        createElement(AdminOrdersClient, { initialData: data, initialTab: 'ALL', todayIst: '2026-12-25', actorRole: role }),
      );
      expect(h).toContain('New Manual Order');
    }
  });
});
