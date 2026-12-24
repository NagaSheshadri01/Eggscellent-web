import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: null as { role: string; fullName: string } | null,
  listActiveDeliveryPartners: vi.fn(),
  slotRows: [] as unknown[],
  adminClientCalls: 0,
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!h.session || !allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-orders.service', () => ({
  listActiveDeliveryPartners: h.listActiveDeliveryPartners,
}));
vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => {
    h.adminClientCalls += 1;
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.order = () => Promise.resolve({ data: h.slotRows, error: null });
    return { from: () => chain };
  },
}));

import AdminCodShiftsPage from '@/app/admin/cod-shifts/page';
import {
  CodShiftsClient,
  OpenShiftOrdersBlocker,
  SettlementWavesTable,
  ShiftCodSettlementCard,
} from '@/components/admin/CodShiftsClient';
import type { ShiftCodOverview } from '@/components/admin/CodShiftsClient';
import {
  FilingExportPanel,
  FilingSummaryCards,
  buildFilingSummaryUrl,
  buildGstr1ExportUrl,
  buildShiftSheetExportUrl,
  countInclusiveIstDays,
} from '@/components/admin/FilingExportPanel';
import type { AdminFilingSummary } from '@/components/admin/FilingExportPanel';

const partners = [{ id: 'p-1', full_name: 'Ravi Rider' }];
const slots = [{ id: 's-1', name: 'Morning', slot_type: 'STANDARD', window_start: '06:00', window_end: '09:00' }];

const overview = (over: Record<string, unknown> = {}): ShiftCodOverview =>
  ({
    partner: { id: 'p-1', full_name: 'Ravi Rider', phone: '+919000000001', is_active: true },
    slot: slots[0],
    shift_date: '2026-12-24',
    can_settle: true,
    open_order_count: 0,
    open_orders: [],
    unsettled_cod_count: 2,
    unsettled_cod_total_paise: 37500,
    unsettled_cod_orders: [
      { id: 'o-1', order_number: 'EG-26KAAAA', invoice_number: 'EG/2026-27/00001', total_amount_paise: 12500, delivered_at: '2026-12-24T05:00:00Z' },
      { id: 'o-2', order_number: 'EG-26KBBBB', invoice_number: null, total_amount_paise: 25000, delivered_at: '2026-12-24T05:30:00Z' },
    ],
    settlement_waves: [],
    ...over,
  }) as unknown as ShiftCodOverview;

const openOrders: ShiftCodOverview['open_orders'] = [
  { id: 'x-1', order_number: 'EG-26KOPEN', status: 'OUT_FOR_DELIVERY' as const, payment_mode: 'COD' as const, total_amount_paise: 9900, version: 2 },
];

const renderCard = (o: ShiftCodOverview, status: 'RECONCILED' | 'SHORTFALL' = 'RECONCILED', note = '') =>
  renderToStaticMarkup(
    <ShiftCodSettlementCard
      overview={o}
      collected="375.00"
      status={status}
      shortfallNote={note}
    />,
  );

beforeEach(() => {
  h.session = null;
  h.listActiveDeliveryPartners.mockReset();
  h.listActiveDeliveryPartners.mockResolvedValue(partners);
  h.slotRows = slots.map((s) => ({ ...s, sort_order: 1 }));
  h.adminClientCalls = 0;
});

describe('AdminCodShiftsPage', () => {
  it.each(['CUSTOMER', 'DELIVERY_PARTNER', null])('%s gets notFound() before any data access', async (role) => {
    h.session = role ? { role, fullName: 'x' } : null;
    await expect(AdminCodShiftsPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listActiveDeliveryPartners).not.toHaveBeenCalled();
    expect(h.adminClientCalls).toBe(0);
  });

  it.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'])('%s renders CodShiftsClient', async (role) => {
    h.session = { role, fullName: 'x' };
    const el = await AdminCodShiftsPage();
    expect(h.listActiveDeliveryPartners).toHaveBeenCalledTimes(1);
    expect(el.type).toBe(CodShiftsClient);
    expect(el.props.deliveryPartners).toEqual(partners);
    expect(el.props.slots).toHaveLength(1);
    expect(el.props.slots[0]).not.toHaveProperty('sort_order');
    expect(el.props.defaultDateIst).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('CodShiftsClient', () => {
  it('renders the selector bar and Load button without an overview', () => {
    const html = renderToStaticMarkup(
      <CodShiftsClient deliveryPartners={partners} slots={slots} defaultDateIst="2026-12-24" />,
    );
    expect(html).toContain('Load Shift COD');
    expect(html).toContain('Ravi Rider');
    expect(html).toContain('value="2026-12-24"');
    expect(html).not.toContain('role="alert"');
  });

  it('shows blocker and disabled submit when open orders exist', () => {
    const o = overview({ can_settle: false, open_order_count: 1, open_orders: openOrders });
    const html = renderToStaticMarkup(
      <CodShiftsClient deliveryPartners={partners} slots={slots} defaultDateIst="2026-12-24" initialOverview={o} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('EG-26KOPEN');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
  });

  it('enables settlement when no open orders and unsettled COD exists', () => {
    const html = renderToStaticMarkup(
      <CodShiftsClient deliveryPartners={partners} slots={slots} defaultDateIst="2026-12-24" initialOverview={overview()} />,
    );
    expect(html).not.toContain('Hub COD settlement is blocked');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
    expect(html).toContain('value="375.00"');
  });
});

describe('OpenShiftOrdersBlocker', () => {
  it('lists blocking orders with status, mode and amount', () => {
    const html = renderToStaticMarkup(<OpenShiftOrdersBlocker orders={openOrders} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('EG-26KOPEN · OUT_FOR_DELIVERY · COD · ₹99.00');
    expect(html).toContain('terminal state');
  });
});

describe('ShiftCodSettlementCard', () => {
  it('shows exact COD sum, count, itemized orders and controls', () => {
    const html = renderCard(overview());
    expect(html).toContain('₹375.00');
    expect(html).toContain('EG/2026-27/00001');
    expect(html).toContain('₹125.00');
    expect(html).toContain('Match Exact COD Sum');
    expect(html).toContain('RECONCILED');
    expect(html).toContain('SHORTFALL');
    expect(html).toContain('subsequent wave');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
  });

  it('disables submit when there is nothing unsettled', () => {
    const html = renderCard(overview({ can_settle: false, unsettled_cod_count: 0, unsettled_cod_total_paise: 0, unsettled_cod_orders: [] }));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
  });

  it('SHORTFALL requires a note of at least 3 chars and shows the delta', () => {
    const short = renderToStaticMarkup(
      <ShiftCodSettlementCard overview={overview()} collected="300.00" status="SHORTFALL" shortfallNote="ab" />,
    );
    expect(short).toContain('Shortfall: ₹75.00');
    expect(short).toContain('<textarea');
    expect(short).toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
    const ok = renderToStaticMarkup(
      <ShiftCodSettlementCard overview={overview()} collected="300.00" status="SHORTFALL" shortfallNote="abc" />,
    );
    expect(ok).not.toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
  });

  it('disables submit for an invalid amount', () => {
    const html = renderToStaticMarkup(
      <ShiftCodSettlementCard overview={overview()} collected="12.345" status="RECONCILED" shortfallNote="" />,
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Settle COD Wave<\/button>/);
  });
});

describe('SettlementWavesTable', () => {
  it('renders an empty state', () => {
    const html = renderToStaticMarkup(<SettlementWavesTable waves={[]} />);
    expect(html).toContain('No settlement waves');
    expect(html).not.toContain('<table');
  });

  it('renders RECONCILED and SHORTFALL waves', () => {
    const waves = [
      { id: 'w-2', status: 'SHORTFALL', calculated_cod_paise: 20000, collected_cod_paise: 15000, shortfall_note: 'Rider short by 50', settled_by_name: 'Ops Olive', settled_at: '2026-12-24T09:00:00Z' },
      { id: 'w-1', status: 'RECONCILED', calculated_cod_paise: 37500, collected_cod_paise: 37500, shortfall_note: null, settled_by_name: 'Boss', settled_at: '2026-12-24T06:00:00Z' },
    ] as unknown as ShiftCodOverview['settlement_waves'];
    const html = renderToStaticMarkup(<SettlementWavesTable waves={waves} />);
    expect(html).toContain('Wave #1');
    expect(html).toContain('Wave #2');
    expect(html).toContain('RECONCILED');
    expect(html).toContain('SHORTFALL');
    expect(html).toContain('Rider short by 50');
    expect(html).toContain('Ops Olive');
    expect(html).toContain('₹375.00');
  });
});

describe('URL & day-span helpers', () => {
  it('buildShiftSheetExportUrl', () => {
    expect(buildShiftSheetExportUrl('2026-12-24')).toBe('/api/admin/orders/shift-sheet?delivery_date=2026-12-24');
    expect(buildShiftSheetExportUrl('2026-12-24', 's-1')).toBe(
      '/api/admin/orders/shift-sheet?delivery_date=2026-12-24&slot_id=s-1',
    );
  });
  it('buildGstr1ExportUrl', () => {
    expect(buildGstr1ExportUrl('2026-12-01', '2026-12-24')).toBe(
      '/api/admin/orders/gstr1-export?from_date=2026-12-01&to_date=2026-12-24',
    );
  });
  it('buildFilingSummaryUrl', () => {
    expect(buildFilingSummaryUrl('2026-04-01', '2027-03-31', 'ITR4')).toBe(
      '/api/admin/orders/filing-summary?from_date=2026-04-01&to_date=2027-03-31&mode=ITR4',
    );
  });
  it('countInclusiveIstDays', () => {
    expect(countInclusiveIstDays('2026-12-24', '2026-12-24')).toBe(1);
    expect(countInclusiveIstDays('2026-12-01', '2026-12-31')).toBe(31);
    expect(countInclusiveIstDays('2026-04-01', '2027-03-31')).toBe(365);
    expect(countInclusiveIstDays('2026-12-25', '2026-12-24')).toBe(0);
    expect(countInclusiveIstDays('bad', '2026-12-24')).toBe(0);
  });
});

const summary: AdminFilingSummary = {
  from_date: '2026-12-01',
  to_date: '2026-12-24',
  mode: 'GST',
  place_of_supply: '36-Telangana',
  gstr1_table_8: { exempt_total_paise: 1234500, taxable_total_paise: 0, cgst_total_paise: 0, sgst_total_paise: 0 },
  gstr1_table_12: { hsn_code: '0407', total_packs: 321, total_value_paise: 1234500 },
  gstr1_table_13: { first_invoice_number: 'EG/2026-27/00001', last_invoice_number: 'EG/2026-27/00099', total_issued: 99, cancelled_count: 0 },
  itr4_turnover: { gross_delivered_paise: 1234500, digital_paise: 1000000, cash_paise: 234500, cash_percentage: 19 },
};

describe('FilingSummaryCards', () => {
  it('renders all 4 statutory lines and place of supply', () => {
    const html = renderToStaticMarkup(<FilingSummaryCards summary={summary} />);
    expect(html).toContain('36-Telangana');
    expect(html).toContain('Table 8');
    expect(html).toContain('3.1(c)');
    expect(html).toContain('₹12,345.00');
    expect(html).toContain('0407');
    expect(html).toContain('321 packs');
    expect(html).toContain('EG/2026-27/00001 to EG/2026-27/00099');
    expect(html).toContain('99 issued');
    expect(html).toContain('0 cancelled');
    expect(html).toContain('Digital');
    expect(html).toContain('₹10,000.00');
    expect(html).toContain('₹2,345.00');
    expect(html).toContain('19%');
  });

  it('renders None when no invoices were issued', () => {
    const html = renderToStaticMarkup(
      <FilingSummaryCards
        summary={{ ...summary, gstr1_table_13: { first_invoice_number: null, last_invoice_number: null, total_issued: 0, cancelled_count: 0 } }}
      />,
    );
    expect(html).toContain('None');
  });
});

describe('FilingExportPanel RBAC', () => {
  it('OPERATIONS_STAFF sees only the Morning Shift Sheet download', () => {
    const html = renderToStaticMarkup(
      <FilingExportPanel actorRole="OPERATIONS_STAFF" slots={slots} defaultDateIst="2026-12-24" initialSummary={summary} />,
    );
    expect(html).toContain('/api/admin/orders/shift-sheet');
    expect(html).toContain('Download Morning Shift Sheet CSV');
    expect(html).toContain('All Slots');
    expect(html).not.toContain('/api/admin/orders/filing-summary');
    expect(html).not.toContain('/api/admin/orders/gstr1-export');
    expect(html).not.toContain('Load 4-Line SQL Summary');
    expect(html).not.toContain('36-Telangana');
    expect(html).not.toContain('GSTR-1');
  });

  it('SUPER_ADMIN sees shift sheet, controls, summary cards and the enabled CSV link', () => {
    const html = renderToStaticMarkup(
      <FilingExportPanel actorRole="SUPER_ADMIN" slots={slots} defaultDateIst="2026-12-24" initialSummary={summary} />,
    );
    expect(html).toContain('/api/admin/orders/shift-sheet');
    expect(html).toContain('Load 4-Line SQL Summary');
    expect(html).toContain('36-Telangana');
    expect(html).toContain('href="/api/admin/orders/gstr1-export?from_date=2026-12-01&amp;to_date=2026-12-24"');
    expect(html).toContain('Download 14-Col GSTR-1 CSV');
    expect(html).not.toContain('limited to 92 days');
  });

  it('SUPER_ADMIN gets a disabled CSV and notice when the span exceeds 92 days', () => {
    const long: AdminFilingSummary = { ...summary, mode: 'ITR4', from_date: '2026-04-01', to_date: '2027-03-31' };
    const html = renderToStaticMarkup(
      <FilingExportPanel actorRole="SUPER_ADMIN" slots={slots} defaultDateIst="2026-12-24" initialSummary={long} />,
    );
    expect(html).toContain('GSTR-1 CSV is limited to 92 days per export; narrow the date range to download.');
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('/api/admin/orders/gstr1-export');
    expect(html).toContain('Current FY (Apr–Mar)');
  });
});
