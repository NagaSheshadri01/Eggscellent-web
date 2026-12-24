import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { userId: 'cust-1', role: 'CUSTOMER', fullName: 'Cust' } as { userId: string; role: string; fullName: string },
  shiftCalls: 0,
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: async (roles: readonly string[]) => {
    if (!roles.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  },
}));
vi.mock('@/server/domain/delivery.service', () => ({
  getDeliveryPartnerShift: async () => {
    h.shiftCalls += 1;
    return {};
  },
}));

import DeliveryPage from '@/app/delivery/page';
import {
  ClosedOrderTallyCard,
  DeliveryShiftClient,
  DeliveryStopCard,
  DoorstepFailureSheet,
  HubCodSummaryCard,
  MultiStopRouteBar,
  removeRevokedOrderFromShift,
  validateFailureInput,
  type DeliveryOrder,
  type DeliveryShift,
} from '@/components/delivery/DeliveryShiftClient';
import { compressPodImage, PodCaptureSheet, readOptionalBrowserGps } from '@/components/delivery/PodCaptureSheet';

const baseOrder = {
  id: '11111111-1111-4111-8111-111111111111',
  order_number: 'EG-26KABCD',
  status: 'ASSIGNED',
  delivery_date: '2026-12-25',
  slot_id: 's1',
  payment_mode: 'COD',
  payment_status: 'PENDING',
  total_amount_paise: 25050,
  cod_settlement_id: null,
  delivered_at: null,
  failure_reason: null,
  has_pod: false,
  route_sequence: 3,
  items: [{ id: 'i1', product_name: 'Farm Eggs', variant_label: 'Tray of 30', net_quantity: 2 }],
  version: 1,
  customer_phone: '+919876543210',
  address_snapshot: { recipient_name: 'Asha Rao', flat_floor: '4B', building_street: 'Green Towers', landmark: 'Near Temple' },
  handover_mode: 'DOORSTEP_DROP',
  pod_uploaded_at: null,
  pod_gps_distance_m: null,
  gps_review_flagged: false,
  navigate_url: 'https://www.google.com/maps/dir/?api=1&destination=17.4,78.4',
} as unknown as DeliveryOrder;

const closed = (status: string, extra: Record<string, unknown> = {}) =>
  ({
    ...baseOrder,
    id: `closed-${status}`,
    status,
    customer_phone: null,
    address_snapshot: null,
    navigate_url: null,
    handover_mode: undefined,
    ...extra,
  }) as unknown as DeliveryOrder;

const shift = (orders: DeliveryOrder[], chunks: DeliveryShift['route_chunks'] = []): DeliveryShift =>
  ({
    date: '2026-12-25',
    today_ist: '2026-12-25',
    slot_id: null,
    slots: [{ id: 's1', name: 'Morning' }],
    hub: null,
    orders,
    route_chunks: chunks,
    cod_summary: {
      delivered_cod_count: 2,
      delivered_cod_total_paise: 120000,
      unsettled_cod_count: 1,
      unsettled_cod_total_paise: 45050,
      pending_cod_count: 1,
      pending_cod_total_paise: 25050,
      open_order_count: orders.filter((o) => ['ASSIGNED', 'OUT_FOR_DELIVERY'].includes(o.status)).length,
    },
  }) as unknown as DeliveryShift;

describe('DeliveryStopCard', () => {
  it('renders an ASSIGNED COD stop with all fields', () => {
    const html = renderToStaticMarkup(<DeliveryStopCard order={baseOrder} />);
    expect(html).toContain('#3');
    expect(html).toContain('EG-26KABCD');
    expect(html).toContain('Asha Rao');
    expect(html).toContain('4B, Green Towers');
    expect(html).toContain('Near Temple');
    expect(html).toContain('href="tel:+919876543210"');
    expect(html).toContain('DOORSTEP_DROP');
    expect(html).toContain('2 × Farm Eggs (Tray of 30)');
    expect(html).toContain('Collect COD ₹250.50');
    expect(html).not.toContain('PREPAID');
    expect(html).toMatch(/href="https:\/\/www\.google\.com\/maps[^"]*"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(html).toContain('Start Delivery');
    expect(html).not.toContain('Photo POD');
  });

  it('renders an OUT_FOR_DELIVERY prepaid stop with POD pill and actions', () => {
    const order = { ...baseOrder, status: 'OUT_FOR_DELIVERY', payment_mode: 'WALLET', has_pod: true, handover_mode: 'HAND_TO_HAND' } as DeliveryOrder;
    const html = renderToStaticMarkup(<DeliveryStopCard order={order} />);
    expect(html).toContain('PREPAID');
    expect(html).toContain('HAND_TO_HAND');
    expect(html).toContain('POD Uploaded');
    expect(html).toContain('Photo POD &amp; Deliver');
    expect(html).toContain('Doorstep Failure');
    expect(html).not.toContain('Start Delivery');
  });
});

describe('ClosedOrderTallyCard', () => {
  it.each(['DELIVERED', 'DISPUTED_HOLD', 'FAILED_UNDELIVERED'])('renders %s without PII or links', (status) => {
    const html = renderToStaticMarkup(
      <ClosedOrderTallyCard order={closed(status, { failure_reason: status === 'DELIVERED' ? null : 'Refused' })} />,
    );
    expect(html).toContain('EG-26KABCD');
    expect(html).toContain(status.replaceAll('_', ' '));
    expect(html).toContain('COD');
    expect(html).toContain('₹250.50');
    expect(html).not.toContain('tel:');
    expect(html).not.toContain('google.com/maps');
    expect(html).not.toContain('Asha');
  });
});

describe('MultiStopRouteBar', () => {
  const chunks = [
    { label: 'Stops 1–9', startStop: 1, endStop: 9, stopIds: [], url: 'https://www.google.com/maps/dir/?api=1&destination=1,1' },
    { label: 'Stops 10–18', startStop: 10, endStop: 18, stopIds: [], url: 'https://www.google.com/maps/dir/?api=1&destination=2,2' },
  ] as DeliveryShift['route_chunks'];

  it('renders chunk links', () => {
    const html = renderToStaticMarkup(<MultiStopRouteBar chunks={chunks} assignedCount={0} />);
    expect(html).toContain('Stops 1–9');
    expect(html).toContain('Stops 10–18');
    for (const c of chunks) expect(html).toContain(`href="${c.url.replaceAll("&", "&amp;")}"`);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
    expect(html).toContain('9 stops');
  });

  it('renders nothing when there are no chunks or assigned orders', () => {
    expect(renderToStaticMarkup(<MultiStopRouteBar chunks={[]} assignedCount={0} />)).toBe('');
  });
});

describe('DeliveryShiftClient initial markup', () => {
  it('shows Dispatch All, no bulk-complete, no admin links, exact COD totals', () => {
    const html = renderToStaticMarkup(<DeliveryShiftClient initialShift={shift([baseOrder, closed('DELIVERED')])} partnerName="Ravi" />);
    expect(html).toContain('Start Shift / Dispatch All (1)');
    expect(html).not.toMatch(/mark all|deliver all|complete all/i);
    expect(html).not.toContain('/admin');
    expect(html).toContain('₹450.50');
    expect(html).toContain('₹1,200');
    expect(html).toContain('₹250.50');
    expect(html).toContain('Sign Out');
    expect(html).toContain('All Slots');
    expect(html).toContain('Completed / Closed');
  });

  it('HubCodSummaryCard formats totals', () => {
    const html = renderToStaticMarkup(<HubCodSummaryCard summary={shift([]).cod_summary} />);
    expect(html).toContain('₹450.50');
    expect(html).toContain('2 orders');
  });
});

describe('PodCaptureSheet', () => {
  it('has camera + gallery inputs and gates Confirm Delivered on hasPod', () => {
    const out = { ...baseOrder, status: 'OUT_FOR_DELIVERY' } as DeliveryOrder;
    const html = renderToStaticMarkup(<PodCaptureSheet order={out} onClose={() => {}} />);
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    expect(inputs.filter((i) => i.includes('capture="environment"'))).toHaveLength(1);
    expect(inputs.filter((i) => !i.includes('capture'))).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*>Confirm Delivered/);

    const withPod = renderToStaticMarkup(<PodCaptureSheet order={{ ...out, has_pod: true } as DeliveryOrder} onClose={() => {}} />);
    expect(withPod).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>Confirm Delivered/);
    expect(withPod).toContain('POD Uploaded');
  });

  it('compressPodImage disables web worker and caps size', async () => {
    const compressor = vi.fn(async () => new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }));
    const file = new File([new Uint8Array(10)], 'x.jpg', { type: 'image/jpeg' });
    const result = await compressPodImage(file, compressor);
    const opts = (compressor.mock.calls[0] as unknown as [File, Record<string, unknown>])[1];
    expect(opts.useWebWorker).toBe(false);
    expect(opts.maxSizeMB as number).toBeLessThanOrEqual(0.3);
    expect(result.size).toBe(1000);

    const huge = vi.fn(async () => new Blob([new Uint8Array(1024 * 1024 + 1)], { type: 'image/jpeg' }));
    await expect(compressPodImage(file, huge)).rejects.toThrow(/too large/i);
  });

  it('readOptionalBrowserGps returns null for Null Island, denial, and valid coords otherwise', async () => {
    const geo = (coords: { latitude: number; longitude: number } | null) => ({
      getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void, err?: () => void) => (coords ? ok({ coords }) : err?.()),
    });
    expect(await readOptionalBrowserGps(geo({ latitude: 0, longitude: 0 }))).toBeNull();
    expect(await readOptionalBrowserGps(geo(null))).toBeNull();
    expect(await readOptionalBrowserGps(geo({ latitude: 17.4, longitude: 78.4 }))).toEqual({ lat: 17.4, lng: 78.4 });
  });
});

describe('DoorstepFailureSheet', () => {
  it('renders both fault options and outcome disclosure', () => {
    const out = { ...baseOrder, status: 'OUT_FOR_DELIVERY' } as DeliveryOrder;
    const html = renderToStaticMarkup(<DoorstepFailureSheet order={out} />);
    expect(html).toContain('value="COMPANY"');
    expect(html).toContain('value="CUSTOMER"');
    expect(html).toContain('Company Fault');
    expect(html).toContain('Customer Fault');
    expect(html).toContain('FAILED_UNDELIVERED');
    const prepaid = renderToStaticMarkup(<DoorstepFailureSheet order={{ ...out, payment_mode: 'WALLET' } as DeliveryOrder} />);
    expect(prepaid).toContain('DISPUTED_HOLD');
  });

  it('enforces mandatory note for CUSTOMER fault', () => {
    expect(validateFailureInput('CUSTOMER', '  ab ')).not.toBeNull();
    expect(validateFailureInput('CUSTOMER', 'refused')).toBeNull();
    expect(validateFailureInput('COMPANY', '')).toBeNull();
  });
});

describe('removeRevokedOrderFromShift', () => {
  it('removes the order and decrements open_order_count', () => {
    const s = shift([baseOrder, closed('DELIVERED')]);
    const next = removeRevokedOrderFromShift(s, baseOrder.id);
    expect(next.orders.map((o) => o.id)).toEqual(['closed-DELIVERED']);
    expect(next.cod_summary.open_order_count).toBe(0);
    expect(removeRevokedOrderFromShift(s, 'missing')).toBe(s);
  });
});

describe('DeliveryPage stealth guard', () => {
  beforeEach(() => {
    h.shiftCalls = 0;
  });
  it('throws notFound for a CUSTOMER session before loading the shift', async () => {
    h.session = { userId: 'cust-1', role: 'CUSTOMER', fullName: 'Cust' };
    await expect(DeliveryPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.shiftCalls).toBe(0);
  });
});
