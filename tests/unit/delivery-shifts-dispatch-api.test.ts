import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
let beforeUpdate: ((table: string) => void) | null = null;

interface QState {
  table: string;
  filters: Array<(r: Row) => boolean>;
  patch?: Row;
}

function execute(state: QState) {
  const matched = (store[state.table] ?? []).filter((r) => state.filters.every((f) => f(r)));
  if (state.patch) {
    for (const r of matched) Object.assign(r, state.patch);
  }
  return matched.map((r) => ({ ...r }));
}

function builder(table: string) {
  const state: QState = { table, filters: [] };
  const q = {
    select: () => q,
    update: (patch: Row) => ((state.patch = patch), q),
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    in: (col: string, vs: unknown[]) => (state.filters.push((r) => vs.includes(r[col])), q),
    maybeSingle: () => {
      if (state.patch) beforeUpdate?.(table);
      return Promise.resolve({ data: execute(state)[0] ?? null, error: null });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: execute(state), error: null }).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({ getAdminClient: () => ({ from: builder }) }));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));

import { GET as shiftsGET } from '@/app/api/delivery/shifts/route';
import { POST as dispatchPOST } from '@/app/api/delivery/orders/dispatch/route';
import { computePodGpsDistanceMeters } from '@/server/domain/delivery.service';
import { HttpError } from '@/server/http/errors';
import { addIstDays, formatIstDate } from '@/shared/utils/istTime';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SLOT = '11111111-1111-4111-8111-111111111111';
const SLOT2 = '11111111-1111-4111-8111-222222222222';
const oid = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const TODAY = formatIstDate();
const PAST = addIstDays(TODAY, -1);

let currentSession: Row = {};
const sessionFor = (role: string, userId = ME) => ({ sessionId: 's', userId, role, phone: '+919876543210', fullName: 'A' });
const json = async (res: Response) => (await res.json()) as Record<string, any>;

function order(n: number, over: Row = {}): Row {
  return {
    id: oid(n), user_id: `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`, order_number: `EG-26KAB${n}`,
    status: 'ASSIGNED', delivery_date: TODAY, slot_id: SLOT, payment_mode: 'COD', payment_status: 'PENDING',
    total_amount_paise: 10000, cod_settlement_id: null, delivered_at: null, failure_reason: null,
    pod_storage_path: null, pod_uploaded_at: null, pod_gps_distance_m: null, route_sequence: n,
    handover_mode: 'DOORSTEP_DROP', assigned_partner_id: ME, version: 1, updated_at: '2026-12-24T00:00:00Z',
    address_snapshot: { city: 'Hyderabad', pincode: '500001', flat_floor: '4B', lat: 17.4 + n * 0.001, lng: 78.4 + n * 0.001 },
    ...over,
  };
}

const getReq = (qs = '') => new Request(`${ORIGIN}/api/delivery/shifts${qs}`);
const postReq = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/delivery/orders/dispatch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  beforeUpdate = null;
  currentSession = sessionFor('DELIVERY_PARTNER');
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (currentSession.role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(currentSession.role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return currentSession;
  });
  for (const k of Object.keys(store)) delete store[k];
  store.delivery_slots = [
    { id: SLOT, name: 'Morning', slot_type: 'MORNING', window_start: '06:00', window_end: '08:00', is_express: false, is_active: true, sort_order: 1 },
    { id: SLOT2, name: 'Evening', slot_type: 'EVENING', window_start: '17:00', window_end: '19:00', is_express: false, is_active: true, sort_order: 2 },
  ];
  store.service_zones = [{ id: 'z', hub_lat: 17.39, hub_lng: 78.39, is_active: true }];
  store.users = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`, phone: `+91987654321${n}` }));
  store.order_items = [
    { id: 'i1', order_id: oid(1), product_name_snapshot: 'Eggs', variant_label_snapshot: '12 pack', quantity: 3, oos_refunded_qty: 1 },
    { id: 'i2', order_id: oid(1), product_name_snapshot: 'Gone', variant_label_snapshot: '6 pack', quantity: 2, oos_refunded_qty: 2 },
    { id: 'i3', order_id: oid(3), product_name_snapshot: 'Eggs', variant_label_snapshot: '30 tray', quantity: 1, oos_refunded_qty: 0 },
  ];
  store.orders = [
    order(1),
    order(2, { status: 'OUT_FOR_DELIVERY', version: 4 }),
    order(3, { status: 'DELIVERED', delivered_at: '2026-12-24T05:00:00Z', total_amount_paise: 25000, pod_storage_path: 'x/y' }),
    order(4, { status: 'FAILED_UNDELIVERED', failure_reason: 'no one home', payment_mode: 'WALLET' }),
    order(5, { status: 'DISPUTED_HOLD', payment_mode: 'ONLINE_PG' }),
    order(6, { assigned_partner_id: OTHER }),
    order(7, { status: 'DELIVERED', payment_mode: 'COD', cod_settlement_id: 'settled', total_amount_paise: 5000 }),
  ];
});

describe('GET /api/delivery/shifts', () => {
  it('applies the PRD-012 PII matrix and COD summary', async () => {
    const res = await shiftsGET(getReq());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.today_ist).toBe(TODAY);
    const byId = new Map<string, Row>(body.orders.map((o: Row) => [o.id, o]));
    expect(byId.has(oid(6))).toBe(false);

    for (const n of [1, 2]) {
      const o = byId.get(oid(n))!;
      expect(o.customer_phone).toMatch(/^\+91/);
      expect(o.address_snapshot).toMatchObject({ flat_floor: '4B' });
      expect(o.navigate_url).toContain('google.com/maps');
    }
    expect(byId.get(oid(1))!.items.map((i: Row) => i.net_quantity)).toEqual([2]);
    for (const n of [3, 4, 5, 7]) {
      const o = byId.get(oid(n))!;
      expect(o.customer_phone).toBeNull();
      expect(o.address_snapshot).toBeNull();
      expect(o.navigate_url).toBeNull();
      expect(o).toHaveProperty('order_number');
      expect(o).toHaveProperty('payment_mode');
      expect(o).toHaveProperty('total_amount_paise');
    }
    expect(byId.get(oid(3))!.has_pod).toBe(true);
    expect(body.cod_summary).toEqual({
      delivered_cod_count: 2,
      delivered_cod_total_paise: 30000,
      unsettled_cod_count: 1,
      unsettled_cod_total_paise: 25000,
      pending_cod_count: 2,
      pending_cod_total_paise: 20000,
      open_order_count: 2,
    });
    expect(body.slots.map((s: Row) => s.id)).toEqual([SLOT, SLOT2]);
  });

  it('hides past-day terminal orders but keeps active ones', async () => {
    for (const o of store.orders!) o.delivery_date = PAST;
    const body = await json(await shiftsGET(getReq(`?date=${PAST}`)));
    expect(body.date).toBe(PAST);
    expect(body.orders.map((o: Row) => o.id)).toEqual([oid(1), oid(2)]);
  });

  it('filters by slot_id', async () => {
    store.orders![0]!.slot_id = SLOT2;
    const body = await json(await shiftsGET(getReq(`?slot_id=${SLOT2}`)));
    expect(body.orders.map((o: Row) => o.id)).toEqual([oid(1)]);
  });

  it('sorts by route_sequence and chunks routes <= 9 stops', async () => {
    store.orders = Array.from({ length: 12 }, (_, i) => order(i + 1, { route_sequence: 12 - i }));
    const body = await json(await shiftsGET(getReq()));
    expect(body.orders.map((o: Row) => o.route_sequence)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(body.route_chunks).toHaveLength(2);
    for (const c of body.route_chunks) expect(c.stopIds.length).toBeLessThanOrEqual(9);
  });

  it('falls back to nearest-neighbour when route_sequence is null', async () => {
    store.orders = [
      order(1, { route_sequence: null, address_snapshot: { lat: 17.5, lng: 78.5 } }),
      order(2, { route_sequence: null, address_snapshot: { lat: 17.391, lng: 78.391 } }),
    ];
    const body = await json(await shiftsGET(getReq()));
    expect(body.orders.map((o: Row) => o.id)).toEqual([oid(2), oid(1)]);
    expect(body.orders.map((o: Row) => o.route_sequence)).toEqual([1, 2]);
  });

  it('enforces auth and validation', async () => {
    currentSession = sessionFor('NONE');
    expect((await shiftsGET(getReq())).status).toBe(401);
    for (const role of ['CUSTOMER', 'OPERATIONS_STAFF', 'SUPER_ADMIN']) {
      currentSession = sessionFor(role);
      expect((await shiftsGET(getReq())).status).toBe(403);
    }
    currentSession = sessionFor('DELIVERY_PARTNER');
    for (const qs of ['?date=2026-02-30', '?date=nope', '?slot_id=bad', '?x=1']) {
      const res = await shiftsGET(getReq(qs));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('POST /api/delivery/orders/dispatch', () => {
  it('dispatches bulk ASSIGNED orders and bumps version', async () => {
    store.orders = [order(1), order(2)];
    const res = await dispatchPOST(postReq({ order_ids: [oid(1), oid(2)] }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ dispatched_order_ids: [oid(1), oid(2)], already_dispatched_ids: [], count: 2 });
    expect(store.orders!.map((o) => [o.status, o.version])).toEqual([['OUT_FOR_DELIVERY', 2], ['OUT_FOR_DELIVERY', 2]]);
  });

  it('dispatches a single order and is idempotent for OUT_FOR_DELIVERY', async () => {
    const first = await json(await dispatchPOST(postReq({ order_ids: [oid(1)] })));
    expect(first.dispatched_order_ids).toEqual([oid(1)]);
    const again = await json(await dispatchPOST(postReq({ order_ids: [oid(1), oid(2)] })));
    expect(again).toEqual({ dispatched_order_ids: [], already_dispatched_ids: [oid(1), oid(2)], count: 2 });
    expect(store.orders![0]!.version).toBe(2);
    expect(store.orders![1]!.version).toBe(4);
  });

  it('returns 403 ASSIGNMENT_REVOKED for other-partner or missing orders', async () => {
    for (const ids of [[oid(6)], [oid(1), oid(99)]]) {
      const res = await dispatchPOST(postReq({ order_ids: ids }));
      expect(res.status).toBe(403);
      expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');
    }
    expect(store.orders![0]!.status).toBe('ASSIGNED');
  });

  it('returns 403 when a force reassign races the conditional update', async () => {
    beforeUpdate = () => {
      store.orders![0]!.assigned_partner_id = OTHER;
    };
    const res = await dispatchPOST(postReq({ order_ids: [oid(1)] }));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');
  });

  it('returns 409 ALREADY_DELIVERED / INVALID_ORDER_STATE', async () => {
    let res = await dispatchPOST(postReq({ order_ids: [oid(3)] }));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ALREADY_DELIVERED');
    res = await dispatchPOST(postReq({ order_ids: [oid(4)] }));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('INVALID_ORDER_STATE');
  });

  it('rejects CSRF, wrong role, oversize and invalid bodies', async () => {
    let res = await dispatchPOST(postReq({ order_ids: [oid(1)] }, { origin: 'https://evil.test' }));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ORIGIN_MISMATCH');

    currentSession = sessionFor('CUSTOMER');
    expect((await dispatchPOST(postReq({ order_ids: [oid(1)] }))).status).toBe(403);
    currentSession = sessionFor('DELIVERY_PARTNER');

    res = await dispatchPOST(postReq({ order_ids: [oid(1)], pad: 'x'.repeat(17 * 1024) }));
    expect(res.status).toBe(413);
    expect((await json(res)).error.code).toBe('PAYLOAD_TOO_LARGE');

    for (const body of [{ order_ids: [] }, { order_ids: [oid(1)], extra: 1 }, { order_ids: ['nope'] }, {}]) {
      res = await dispatchPOST(postReq(body));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('computePodGpsDistanceMeters', () => {
  it('returns null for Null Island and missing coordinates', () => {
    const none = { distance_m: null, review_flagged: false };
    expect(computePodGpsDistanceMeters(17.4, 78.4, 0, 0)).toEqual(none);
    expect(computePodGpsDistanceMeters(0, 0, 17.4, 78.4)).toEqual(none);
    expect(computePodGpsDistanceMeters(17.4, 78.4, undefined, undefined)).toEqual(none);
    expect(computePodGpsDistanceMeters(null, null, 17.4, 78.4)).toEqual(none);
    expect(computePodGpsDistanceMeters(17.4, 78.4, Number.NaN, 78.4)).toEqual(none);
  });

  it('flags only beyond 250 m', () => {
    const near = computePodGpsDistanceMeters(17.4, 78.4, 17.4005, 78.4);
    expect(near.distance_m).toBeGreaterThan(0);
    expect(near.distance_m).toBeLessThanOrEqual(250);
    expect(near.review_flagged).toBe(false);
    expect(computePodGpsDistanceMeters(17.4, 78.4, 17.4, 78.4)).toEqual({ distance_m: 0, review_flagged: false });
    const far = computePodGpsDistanceMeters(17.4, 78.4, 17.403, 78.4);
    expect(far.distance_m).toBeGreaterThan(250);
    expect(far.review_flagged).toBe(true);
  });
});
