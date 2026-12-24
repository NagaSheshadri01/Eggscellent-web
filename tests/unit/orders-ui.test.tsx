import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BillOfSupplyView, type OrderBillOfSupply } from '@/components/storefront/BillOfSupplyView';
import { OrderHistoryCard, OrdersClient, type OrderView } from '@/components/storefront/OrdersClient';
import { formatInr } from '@/shared/utils/money';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';

const bill = {
  order_id: ORDER_ID,
  order_number: 'EG-26KABCD',
  invoice_number: 'EG/2627/00001',
  delivery_date: '2026-12-25',
  delivered_at: '2026-12-25T01:30:00.000Z',
  place_of_supply: '36-Telangana',
  payment_mode: 'WALLET',
  payment_status: 'PAID',
  handover_mode: 'DOORSTEP_DROP',
  address_snapshot: {
    recipient_name: 'Asha Rao',
    flat_floor: '4B',
    building_street: 'Green Towers',
    landmark: '',
    city: 'Hyderabad',
    pincode: '500081',
    state: 'Telangana',
  },
  legal_profile: {
    id: 1,
    legal_name: 'A unit of Sahasra Group',
    trade_name: 'Eggscellent',
    gstin: '36ABCDE1234F1Z5',
    fssai_number: '12345678901234',
    address_text: 'Hub 7, Madhapur, Hyderabad',
    state_code: '36',
    effective_from: '2026-04-01',
  },
  items: [
    {
      id: 'i1',
      order_id: ORDER_ID,
      variant_id: 'v1',
      product_name_snapshot: 'Farm Eggs',
      variant_label_snapshot: 'Tray of 30',
      hsn_code_snapshot: '0407',
      mrp_paise_snapshot: 25000,
      unit_price_paise: 23000,
      quantity: 5,
      oos_refunded_qty: 2,
      net_quantity: 3,
      line_total_paise: 69000,
      taxable_amount_paise: 0,
      exempt_amount_paise: 69000,
      cgst_amount_paise: 0,
      sgst_amount_paise: 0,
      gst_rate_bps_snapshot: 0,
      batch_number_snapshot: 'B1',
      net_quantity_snapshot: '30',
    },
    {
      id: 'i2',
      order_id: ORDER_ID,
      variant_id: 'v2',
      product_name_snapshot: 'Hidden Zero Item',
      variant_label_snapshot: 'Box',
      hsn_code_snapshot: '0407',
      mrp_paise_snapshot: 1000,
      unit_price_paise: 900,
      quantity: 1,
      oos_refunded_qty: 1,
      net_quantity: 0,
      line_total_paise: 0,
      taxable_amount_paise: 0,
      exempt_amount_paise: 0,
      cgst_amount_paise: 0,
      sgst_amount_paise: 0,
      gst_rate_bps_snapshot: 0,
      batch_number_snapshot: 'B1',
      net_quantity_snapshot: '6',
    },
  ],
  subtotal_paise: 69000,
  delivery_fee_paise: 2500,
  exempt_total_paise: 71500,
  taxable_total_paise: 0,
  cgst_total_paise: 0,
  sgst_total_paise: 0,
  total_amount_paise: 71500,
} as unknown as OrderBillOfSupply;

function makeOrder(overrides: Partial<OrderView> = {}): OrderView {
  return {
    id: ORDER_ID,
    order_number: 'EG-26KABCD',
    invoice_number: 'EG/2627/00001',
    order_type: 'ONE_TIME',
    delivery_date: '2026-12-25',
    status: 'DELIVERED',
    payment_mode: 'WALLET',
    payment_status: 'PAID',
    handover_mode: 'DOORSTEP_DROP',
    subtotal_paise: 69000,
    delivery_fee_paise: 2500,
    total_amount_paise: 71500,
    slot: { name: 'Morning', window_start: '06:00:00', window_end: '08:00:00', is_express: true },
    items: [
      {
        id: 'i1',
        product_name_snapshot: 'Farm Eggs',
        variant_label_snapshot: 'Tray of 30',
        quantity: 5,
        oos_refunded_qty: 2,
        net_quantity: 3,
        unit_price_paise: 23000,
        line_total_paise: 69000,
      },
    ],
    has_bill: true,
    has_pod: true,
    pod_purged: false,
    ...overrides,
  };
}

describe('BillOfSupplyView', () => {
  const html = renderToStaticMarkup(<BillOfSupplyView bill={bill} />);

  it('renders the frozen legal header and metadata', () => {
    for (const s of ['Eggscellent', 'A unit of Sahasra Group', '36ABCDE1234F1Z5', '12345678901234', 'Hub 7, Madhapur, Hyderabad', 'Telangana', 'State Code: 36', 'BILL OF SUPPLY', 'EG/2627/00001', 'EG-26KABCD', 'Place of Supply:</span> 36-Telangana', 'Asha Rao', '4B, Green Towers']) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain('Landmark');
  });

  it('renders net delivered quantities, HSN, MRP, rate and totals; omits zero-net lines', () => {
    expect(html).toContain('0407');
    expect(html).toContain(formatInr(25000));
    expect(html).toContain(formatInr(23000));
    expect(html).toContain('<td class="text-right">3</td>');
    expect(html).not.toContain('Hidden Zero Item');
    expect(html).toContain(formatInr(2500));
    expect(html).toContain(formatInr(71500));
    expect(html).toContain('Computer-generated Bill of Supply');
  });

  it('keeps the print action inside .no-print', () => {
    const bar = html.slice(html.indexOf('no-print'), html.indexOf('bill-of-supply-sheet'));
    expect(bar).toContain('Print / Save Bill of Supply');
    expect(bar).toContain('Back to Orders');
  });
});

describe('print stylesheet', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  const printStart = css.indexOf('@media print {');
  const printBlock = css.slice(printStart, css.indexOf('@media print and', printStart));
  it('does not hide the bill sheet header/footer with bare header/footer rules', () => {
    expect(printStart).toBeGreaterThan(-1);
    const selectors = printBlock.slice(printBlock.indexOf('{') + 1, printBlock.indexOf('display: none')).split(',').map((s) => s.replace('{', '').trim());
    expect(selectors).not.toContain('header');
    expect(selectors).not.toContain('footer');
    expect(selectors).not.toContain('nav');
    expect(selectors).toContain('header:not(.bill-of-supply-sheet *)');
    expect(selectors).toContain('footer:not(.bill-of-supply-sheet *)');
    expect(selectors).toContain('.no-print');
  });
});

describe('OrderHistoryCard', () => {
  it('shows bill link, POD button, Express pill and OOS note for a delivered order', () => {
    const html = renderToStaticMarkup(<OrderHistoryCard order={makeOrder()} />);
    expect(html).toContain(`href="/orders/${ORDER_ID}/bill"`);
    expect(html).toContain('Print / Save Bill of Supply');
    expect(html).toContain('View Proof of Delivery');
    expect(html).toContain('Express');
    expect(html).toContain('2 out of stock');
    expect(html).toContain('Delivered');
  });

  it('omits the bill link for in-progress orders', () => {
    const html = renderToStaticMarkup(
      <OrderHistoryCard order={makeOrder({ status: 'CONFIRMED', has_bill: false, has_pod: false, invoice_number: null })} />,
    );
    expect(html).not.toContain('/bill');
    expect(html).not.toContain('Print / Save Bill of Supply');
    expect(html).toContain('Bill available after delivery');
  });

  it('shows retention notice for purged POD', () => {
    const html = renderToStaticMarkup(<OrderHistoryCard order={makeOrder({ has_pod: false, pod_purged: true })} />);
    expect(html).toContain('30-day retention');
    expect(html).not.toContain('View Proof of Delivery');
  });
});

describe('OrdersClient', () => {
  it('renders outside a browser with no forbidden strings', () => {
    const html = renderToStaticMarkup(<OrdersClient />);
    for (const s of ['% Off', 'Sale', 'Organic', '/admin', '/delivery']) expect(html).not.toContain(s);
  });
});
