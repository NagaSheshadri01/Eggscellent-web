import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};

interface QState {
  table: string;
  filters: Array<(r: Row) => boolean>;
  orders: Array<{ col: string; asc: boolean }>;
  max?: number;
}

function run(state: QState, mode: 'many' | 'maybe') {
  let matched = (store[state.table] ?? []).filter((r) => state.filters.every((f) => f(r)));
  for (const { col, asc } of [...state.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const x = a[col] as string | number;
      const y = b[col] as string | number;
      return (x === y ? 0 : x > y ? 1 : -1) * (asc ? 1 : -1);
    });
  }
  if (state.max !== undefined) matched = matched.slice(0, state.max);
  matched = matched.map((r) => ({ ...r }));
  return mode === 'many' ? { data: matched, error: null } : { data: matched[0] ?? null, error: null };
}

function builder(table: string) {
  const state: QState = { table, filters: [], orders: [] };
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    in: (col: string, vs: unknown[]) => (state.filters.push((r) => vs.includes(r[col])), q),
    or: (expr: string) => {
      const m = /^created_at\.lt\.(.+?),and\(created_at\.eq\.(.+?),id\.lt\.(.+?)\)$/.exec(expr);
      if (!m) throw new Error(`unsupported or(): ${expr}`);
      const [, ts, , id] = m as unknown as [string, string, string, string];
      state.filters.push((r) => r.created_at < ts || (r.created_at === ts && r.id < id));
      return q;
    },
    order: (col: string, o?: { ascending?: boolean }) => (state.orders.push({ col, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((state.max = n), q),
    maybeSingle: () => Promise.resolve(run(state, 'maybe')),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(run(state, 'many')).then(res, rej),
  };
  return q;
}

const createSignedUrl = vi.fn();
const storageFrom = vi.fn(() => ({ createSignedUrl }));
vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({ from: builder, storage: { from: storageFrom } }),
}));

let currentSession: Row = {};
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));

const logError = vi.fn();
vi.mock('@/server/http/redact', () => ({ logError: (...a: unknown[]) => logError(...a), logInfo: vi.fn() }));

import { GET as ordersGET } from '@/app/api/orders/route';
import { GET as billGET } from '@/app/api/orders/[id]/bill/route';
import { GET as podGET } from '@/app/api/orders/[id]/pod/route';
import { HttpError } from '@/server/http/errors';
import { filterBillableOrderItems, normalizePodObjectPath } from '@/server/domain/orders.service';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SLOT = '11111111-1111-4111-8111-111111111111';
const O1 = '33333333-3333-4333-8333-000000000001';
const O2 = '33333333-3333-4333-8333-000000000002';
const O3 = '33333333-3333-4333-8333-000000000003';
const OB = '33333333-3333-4333-8333-0000000000bb';

const sessionFor = (role: string, userId = ME) => ({ sessionId: 's', userId, role, phone: '+919876543210', fullName: 'A' });
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (path: string) => new Request(`${ORIGIN}${path}`);

function order(over: Row): Row {
  return {
    id: O1, user_id: ME, order_number: 'EG-26KABCD', invoice_number: 'EG/2026-27/00001', order_type: 'ONE_TIME',
    source: 'WEB', delivery_date: '2026-12-24', delivered_at: '2026-12-24T05:00:00Z', created_at: '2026-12-20T00:00:00Z',
    status: 'DELIVERED', payment_mode: 'WALLET', payment_status: 'PAID', handover_mode: 'DOORSTEP_DROP',
    subtotal_paise: 1000, delivery_fee_paise: 0, exempt_total_paise: 1000, taxable_total_paise: 0,
    cgst_total_paise: 0, sgst_total_paise: 0, total_amount_paise: 1000,
    address_snapshot: { city: 'Hyderabad', pincode: '500001' }, slot_id: SLOT, store_legal_profile_id: 7,
    assigned_partner_id: 'p', route_sequence: 3, cod_settlement_id: null, pod_gps_distance_m: 12,
    pod_storage_path: 'pod-photos/2026-12-24/x', pod_purged_at: null, pod_uploaded_at: '2026-12-24T05:00:00Z', pod_source: 'RIDER',
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  currentSession = sessionFor('CUSTOMER');
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (!allowed.includes(currentSession.role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return currentSession;
  });
  for (const k of Object.keys(store)) delete store[k];
  store.delivery_slots = [{ id: SLOT, name: 'Morning', slot_type: 'MORNING', window_start: '06:00', window_end: '08:00', is_express: false, cutoff_time: 'x' }];
  store.orders = [order({ id: O1 }), order({ id: O2, created_at: '2026-12-21T00:00:00Z', status: 'CONFIRMED', invoice_number: null, pod_storage_path: null }), order({ id: OB, user_id: OTHER })];
  store.order_items = [
    { id: 'i1', order_id: O1, quantity: 3, oos_refunded_qty: 1, product_name_snapshot: 'Eggs' },
    { id: 'i2', order_id: O1, quantity: 2, oos_refunded_qty: 2, product_name_snapshot: 'Gone' },
    { id: 'i3', order_id: OB, quantity: 1, oos_refunded_qty: 0, product_name_snapshot: 'Other' },
  ];
  store.store_legal_profiles = [
    { id: 7, legal_name: 'Frozen Co', trade_name: 'Eggscellent', gstin: 'G', fssai_number: 'F', address_text: 'A', state_code: '36', effective_from: 'x', created_by: null },
    { id: 8, legal_name: 'Latest Co', trade_name: 'L', gstin: 'G2', fssai_number: 'F2', address_text: 'B', state_code: '36', effective_from: 'y', created_by: null },
  ];
  createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.test/x' }, error: null });
});

describe('helpers', () => {
  it('normalizes POD paths', () => {
    expect(normalizePodObjectPath('pod-photos/2026-12-24/abc')).toBe('2026-12-24/abc');
    expect(normalizePodObjectPath('/2026-12-24/abc')).toBe('2026-12-24/abc');
    expect(normalizePodObjectPath('2026-12-24/abc')).toBe('2026-12-24/abc');
  });
  it('filters zero-net lines', () => {
    const out = filterBillableOrderItems([{ quantity: 3, oos_refunded_qty: 1 }, { quantity: 2, oos_refunded_qty: 2 }]);
    expect(out).toEqual([{ quantity: 3, oos_refunded_qty: 1, net_quantity: 2 }]);
  });
});

describe('GET /api/orders', () => {
  it('returns customer orders only with items, slot, flags and no internals', async () => {
    const res = await ordersGET(req('/api/orders'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.next_cursor).toBeNull();
    expect(body.orders.map((o: Row) => o.id)).toEqual([O2, O1]);
    const o1 = body.orders[1];
    expect(o1.has_bill).toBe(true);
    expect(o1.has_pod).toBe(true);
    expect(o1.pod_purged).toBe(false);
    expect(o1.slot).toMatchObject({ id: SLOT, name: 'Morning' });
    expect(o1.items.map((i: Row) => i.net_quantity)).toEqual([2, 0]);
    expect(body.orders[0].has_bill).toBe(false);
    expect(body.orders[0].has_pod).toBe(false);
    for (const k of ['pod_storage_path', 'assigned_partner_id', 'route_sequence', 'cod_settlement_id', 'pod_gps_distance_m']) {
      expect(o1).not.toHaveProperty(k);
    }
  });

  it('paginates with an opaque cursor', async () => {
    const first = await json(await ordersGET(req('/api/orders?limit=1')));
    expect(first.orders).toHaveLength(1);
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = await json(await ordersGET(req(`/api/orders?limit=1&cursor=${first.next_cursor}`)));
    expect(second.orders[0].id).toBe(O1);
    expect(second.next_cursor).toBeNull();
  });

  it('validates limit and cursor', async () => {
    for (const qs of ['?limit=0', '?limit=101', '?cursor=%25%25bad', `?cursor=${Buffer.from('nope').toString('base64url')}`]) {
      const res = await ordersGET(req(`/api/orders${qs}`));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('rejects unauthenticated and non-customer', async () => {
    requireApiRole.mockRejectedValueOnce(new HttpError(401, 'UNAUTHENTICATED', 'x'));
    expect((await ordersGET(req('/api/orders'))).status).toBe(401);
    currentSession = sessionFor('OPERATIONS_STAFF');
    expect((await ordersGET(req('/api/orders'))).status).toBe(403);
  });
});

describe('GET /api/orders/[id]/bill', () => {
  it('returns frozen-profile bill for own delivered order', async () => {
    const res = await billGET(req(`/api/orders/${O1}/bill`), ctx(O1));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { bill } = await json(res);
    expect(bill.place_of_supply).toBe('36-Telangana');
    expect(bill.legal_profile.legal_name).toBe('Frozen Co');
    expect(bill.items).toHaveLength(1);
    expect(bill.items[0].net_quantity).toBe(2);
    expect(bill.invoice_number).toBe('EG/2026-27/00001');
  });

  it('409 when not delivered or no invoice', async () => {
    for (const over of [{ status: 'CONFIRMED' }, { status: 'OUT_FOR_DELIVERY' }, { invoice_number: null }]) {
      store.orders = [order({ id: O1, ...over })];
      const res = await billGET(req(`/api/orders/${O1}/bill`), ctx(O1));
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('BILL_NOT_AVAILABLE');
    }
  });

  it('404 for another customer order (IDOR)', async () => {
    const res = await billGET(req(`/api/orders/${OB}/bill`), ctx(OB));
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('NOT_FOUND');
  });

  it('staff and super admin can read any bill; rider forbidden; bad uuid 400', async () => {
    for (const role of ['OPERATIONS_STAFF', 'SUPER_ADMIN']) {
      currentSession = sessionFor(role, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
      expect((await billGET(req(`/api/orders/${O1}/bill`), ctx(O1))).status).toBe(200);
    }
    currentSession = sessionFor('DELIVERY_PARTNER');
    expect((await billGET(req(`/api/orders/${O1}/bill`), ctx(O1))).status).toBe(403);
    currentSession = sessionFor('CUSTOMER');
    expect((await billGET(req('/api/orders/nope/bill'), ctx('nope'))).status).toBe(400);
  });

  it('500 (no fallback) when frozen legal profile row is missing', async () => {
    store.orders = [order({ id: O1, store_legal_profile_id: 99 })];
    const res = await billGET(req(`/api/orders/${O1}/bill`), ctx(O1));
    expect(res.status).toBe(500);
    expect(logError).toHaveBeenCalled();
  });
});

describe('GET /api/orders/[id]/pod', () => {
  it('signs a 300s URL for both stored path shapes', async () => {
    for (const [path, expected] of [
      ['pod-photos/2026-12-24/x', '2026-12-24/x'],
      ['2026-12-24/x', '2026-12-24/x'],
    ] as const) {
      store.orders = [order({ id: O1, pod_storage_path: path })];
      const res = await podGET(req(`/api/orders/${O1}/pod`), ctx(O1));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const body = await json(res);
      expect(body).toMatchObject({ order_id: O1, signed_url: 'https://signed.test/x', expires_in_seconds: 300, pod_source: 'RIDER' });
      expect(storageFrom).toHaveBeenLastCalledWith('pod-photos');
      expect(createSignedUrl).toHaveBeenLastCalledWith(expected, 300);
    }
  });

  it('IDOR 404, missing path 404, purged 410, rider 403, bad uuid 400', async () => {
    expect((await podGET(req(`/api/orders/${OB}/pod`), ctx(OB))).status).toBe(404);
    store.orders = [order({ id: O1, pod_storage_path: null })];
    const missing = await podGET(req(`/api/orders/${O1}/pod`), ctx(O1));
    expect(missing.status).toBe(404);
    expect((await json(missing)).error.code).toBe('POD_NOT_FOUND');
    store.orders = [order({ id: O1, pod_purged_at: '2027-01-30T00:00:00Z' })];
    const purged = await podGET(req(`/api/orders/${O1}/pod`), ctx(O1));
    expect(purged.status).toBe(410);
    expect((await json(purged)).error.code).toBe('POD_PURGED');
    currentSession = sessionFor('DELIVERY_PARTNER');
    expect((await podGET(req(`/api/orders/${O1}/pod`), ctx(O1))).status).toBe(403);
    currentSession = sessionFor('CUSTOMER');
    expect((await podGET(req('/api/orders/zzz/pod'), ctx('zzz'))).status).toBe(400);
  });

  it('502 STORAGE_ERROR when signing fails', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const res = await podGET(req(`/api/orders/${O1}/pod`), ctx(O1));
    expect(res.status).toBe(502);
    expect((await json(res)).error.code).toBe('STORAGE_ERROR');
    expect(logError).toHaveBeenCalled();
  });
});
