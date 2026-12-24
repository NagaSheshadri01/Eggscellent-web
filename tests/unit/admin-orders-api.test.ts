import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const rpcCalls: Array<{ fn: string; args: Row }> = [];
const orFilters: string[] = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function evalCond(cond: string, r: Row): boolean {
  if (cond.startsWith('and(')) return splitTop(cond.slice(4, -1)).every((c) => evalCond(c, r));
  const [col = '', op = '', ...rest] = cond.split('.');
  const val = rest.join('.');
  if (op === 'ilike') {
    const pat = val.replace(/\\([%_])/g, '$1').replace(/%/g, '');
    return String(r[col] ?? '').toLowerCase().includes(pat.toLowerCase());
  }
  if (op === 'in') return val.slice(1, -1).split(',').includes(String(r[col]));
  if (op === 'lt') return String(r[col]) < val;
  if (op === 'eq') return String(r[col]) === val;
  throw new Error(`unsupported or-condition: ${cond}`);
}

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const orders: Array<[string, boolean]> = [];
  let lim = Infinity;
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    gte: (c: string, v: string) => (filters.push((r) => r[c] >= v), q),
    lte: (c: string, v: string) => (filters.push((r) => r[c] <= v), q),
    ilike: (c: string, v: string) => (filters.push((r) => evalCond(`${c}.ilike.${v}`, r)), q),
    or: (expr: string) => {
      orFilters.push(expr);
      filters.push((r) => splitTop(expr).some((c) => evalCond(c, r)));
      return q;
    },
    order: (c: string, o: { ascending: boolean }) => (orders.push([c, o.ascending]), q),
    limit: (n: number) => ((lim = n), q),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
      let rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r))).map((r) => ({ ...r }));
      for (const [c, asc] of [...orders].reverse()) {
        rows = rows.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
      }
      return Promise.resolve({ data: rows.slice(0, lim), error: null }).then(res, rej);
    },
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: (fn: string, args: Row) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(rpcResult);
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));

import { GET as ordersGET } from '@/app/api/admin/orders/route';
import { GET as packingGET } from '@/app/api/admin/orders/packing-summary/route';
import { POST as assignPOST } from '@/app/api/admin/orders/assign/route';
import { POST as forcePOST } from '@/app/api/admin/orders/force-reassign/route';
import { ADMIN_ORDER_TAB_STATUSES, sanitizeSearchTerm } from '@/server/domain/admin-orders.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARTNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SLOT = '11111111-1111-4111-8111-111111111111';
const oid = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const uid = (n: number) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`;
const ALL_STATUSES = [
  'CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'DISPUTED_HOLD', 'DELIVERED', 'PENDING_PAYMENT', 'CANCELLED', 'FAILED_UNDELIVERED', 'EXPIRED',
];

let currentSession: Row = {};
const sessionFor = (role: string) => ({ sessionId: 's', userId: ADMIN, role, phone: '+919876543210', fullName: 'A' });
const json = async (res: Response) => (await res.json()) as Record<string, any>;

function order(n: number, over: Row = {}): Row {
  return {
    id: oid(n), order_number: `EG-26KAB${n}`, invoice_number: null, user_id: uid(n), status: 'CONFIRMED',
    delivery_date: '2026-12-25', slot_id: SLOT, payment_mode: 'COD', payment_status: 'PENDING_COD',
    total_amount_paise: 10000, assigned_partner_id: null, route_sequence: null, version: 1,
    pod_storage_path: null, pod_gps_distance_m: null, idempotency_key: `idem-${n}`,
    address_snapshot: { lat: 17.4 + n * 0.001, lng: 78.4 + n * 0.001 },
    created_at: `2026-12-24T10:00:${String(n).padStart(2, '0')}.000Z`, updated_at: '2026-12-24T10:00:00.000Z',
    ...over,
  };
}

const getReq = (path: string, qs = '') => new Request(`${ORIGIN}/api/admin/orders${path}${qs}`);
const postReq = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/orders${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  orFilters.length = 0;
  rpcResult = { data: { assigned_count: 1 }, error: null };
  currentSession = sessionFor('OPERATIONS_STAFF');
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (currentSession.role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(currentSession.role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return currentSession;
  });
  for (const k of Object.keys(store)) delete store[k];
  store.delivery_slots = [
    { id: SLOT, name: 'Morning', slot_type: 'ONE_TIME', window_start: '06:00', window_end: '08:00', is_active: true, sort_order: 1, cutoff_time: 'secret' },
  ];
  store.service_zones = [{ id: 'z', hub_lat: 17.4, hub_lng: 78.4, is_active: true }];
  store.users = [
    ...ALL_STATUSES.map((_, i) => ({ id: uid(i + 1), full_name: `Cust ${i + 1}`, phone: `+91987654320${i + 1}`, is_active: true, role: 'CUSTOMER', pin_encrypted: null })),
    { id: PARTNER, full_name: 'Zed', phone: '+919000000001', is_active: true, role: 'DELIVERY_PARTNER', pin_encrypted: 'v1:secret', pin_failed_attempts: 0, pin_locked_until: null },
    { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', full_name: 'Abe', phone: '+919000000002', is_active: true, role: 'DELIVERY_PARTNER', pin_encrypted: 'v1:secret2' },
    { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', full_name: 'Off', phone: '+919000000003', is_active: false, role: 'DELIVERY_PARTNER', pin_encrypted: 'v1:x' },
  ];
  store.orders = ALL_STATUSES.map((status, i) =>
    order(i + 1, {
      status,
      ...(status === 'DELIVERED' ? { invoice_number: 'EG/2627/00001', pod_storage_path: 'd/o', pod_gps_distance_m: 400 } : {}),
      ...(status === 'ASSIGNED' ? { assigned_partner_id: PARTNER } : {}),
    }),
  );
  store.order_items = [
    { id: 'i1', order_id: oid(1), variant_id: 'v1', product_name_snapshot: 'Eggs', variant_label_snapshot: '12', net_quantity_snapshot: '12 eggs', quantity: 3, oos_refunded_qty: 1, unit_price_paise: 100, line_total_paise: 300, batch_number_snapshot: 'B1', hsn_code_snapshot: '0407' },
  ];
});

describe('GET /api/admin/orders', () => {
  it('maps all 7 tabs plus ALL', async () => {
    expect(Object.keys(ADMIN_ORDER_TAB_STATUSES).sort()).toEqual(
      ['ALL', 'ASSIGNED', 'CANCELLED_FAILED', 'DELIVERED', 'DISPUTED_HOLD', 'OUT_FOR_DELIVERY', 'PENDING_PAYMENT', 'UNASSIGNED'],
    );
    const expected: Record<string, string[]> = {
      UNASSIGNED: ['CONFIRMED'], ASSIGNED: ['ASSIGNED'], OUT_FOR_DELIVERY: ['OUT_FOR_DELIVERY'], DISPUTED_HOLD: ['DISPUTED_HOLD'],
      DELIVERED: ['DELIVERED'], PENDING_PAYMENT: ['PENDING_PAYMENT'], CANCELLED_FAILED: ['CANCELLED', 'FAILED_UNDELIVERED', 'EXPIRED'],
    };
    for (const [tab, statuses] of Object.entries(expected)) {
      const body = await json(await ordersGET(getReq('', `?tab=${tab}`)));
      expect(body.orders.map((o: Row) => o.status).sort()).toEqual([...statuses].sort());
    }
    const all = await json(await ordersGET(getReq('', '?tab=ALL')));
    expect(all.orders).toHaveLength(9);
    expect((await json(await ordersGET(getReq('')))).orders).toHaveLength(9);
  });

  it('enriches orders, hides pod path / pin fields and flags GPS / bill', async () => {
    const res = await ordersGET(getReq('', '?tab=ALL'));
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    const delivered = body.orders.find((o: Row) => o.status === 'DELIVERED');
    expect(delivered).toMatchObject({ has_pod: true, gps_review_flagged: true, has_bill: true });
    expect(delivered).not.toHaveProperty('pod_storage_path');
    expect(delivered).not.toHaveProperty('idempotency_key');
    const confirmed = body.orders.find((o: Row) => o.status === 'CONFIRMED');
    expect(confirmed).toMatchObject({ has_pod: false, gps_review_flagged: false, has_bill: false });
    expect(confirmed.items).toEqual([expect.objectContaining({ net_quantity: 2, batch_number_snapshot: 'B1' })]);
    expect(confirmed.items[0]).not.toHaveProperty('hsn_code_snapshot');
    expect(confirmed.customer).toEqual({ id: uid(1), full_name: 'Cust 1', phone: '+919876543201' });
    expect(confirmed.slot).toEqual({ id: SLOT, name: 'Morning', slot_type: 'ONE_TIME', window_start: '06:00', window_end: '08:00' });
    const assigned = body.orders.find((o: Row) => o.status === 'ASSIGNED');
    expect(assigned.assigned_partner).toEqual({ id: PARTNER, full_name: 'Zed', phone: '+919000000001', is_active: true });
    expect(body.slots[0]).not.toHaveProperty('cutoff_time');
  });

  it('lists only active partners, ordered by name, without pin fields', async () => {
    const body = await json(await ordersGET(getReq('')));
    expect(body.delivery_partners.map((p: Row) => p.full_name)).toEqual(['Abe', 'Zed']);
    for (const p of body.delivery_partners) {
      expect(Object.keys(p).sort()).toEqual(['full_name', 'id', 'is_active', 'phone']);
    }
    expect(JSON.stringify(body)).not.toMatch(/pin_|v1:secret/);
  });

  it('searches by order number, invoice number and phone across statuses', async () => {
    const byOrder = await json(await ordersGET(getReq('', '?q=eg-26kab4')));
    expect(byOrder.orders.map((o: Row) => o.id)).toEqual([oid(4)]);
    const byInvoice = await json(await ordersGET(getReq('', `?q=${encodeURIComponent('EG/2627/00001')}&tab=ALL`)));
    expect(byInvoice.orders.map((o: Row) => o.status)).toEqual(['DELIVERED']);
    const byPhone = await json(await ordersGET(getReq('', '?q=9876543207')));
    expect(byPhone.orders.map((o: Row) => o.id)).toEqual([oid(7)]);
  });

  it('sanitizes PostgREST injection characters in q', async () => {
    expect(sanitizeSearchTerm('a,b(c)"d\\e%f_g')).toBe('abcde\\%f\\_g');
    const res = await ordersGET(getReq('', `?q=${encodeURIComponent('x),user_id.neq.0,(y')}`));
    expect(res.status).toBe(200);
    expect(orFilters).toHaveLength(1);
    expect(orFilters[0]).toBe('order_number.ilike.%xuser\\_id.neq.0y%,invoice_number.ilike.%xuser\\_id.neq.0y%');
    expect(orFilters[0]).not.toMatch(/[()"]/);
    const onlySpecials = await json(await ordersGET(getReq('', `?q=${encodeURIComponent('(),"')}`)));
    expect(onlySpecials.orders).toEqual([]);
  });

  it('paginates with default 25, cursor next-page and rejects bad limits / cursors', async () => {
    store.orders = Array.from({ length: 30 }, (_, i) => order(i + 1, { id: oid(i + 1), order_number: `EG-26KAB${i + 1}`, user_id: uid(1) }));
    const first = await json(await ordersGET(getReq('')));
    expect(first.limit).toBe(25);
    expect(first.orders).toHaveLength(25);
    expect(first.has_more).toBe(true);
    expect(first.orders[0].id).toBe(oid(30));
    const second = await json(await ordersGET(getReq('', `?cursor=${first.next_cursor}`)));
    expect(second.orders).toHaveLength(5);
    expect(second.has_more).toBe(false);
    expect(second.next_cursor).toBeNull();
    expect(second.orders[0].id).toBe(oid(5));

    const max = await json(await ordersGET(getReq('', '?limit=100')));
    expect(max.limit).toBe(100);
    expect(max.orders).toHaveLength(30);
    for (const qs of ['?limit=101', '?limit=0', '?bogus=1', '?slot_id=nope', '?delivery_date=2026-13-45', '?tab=NOPE']) {
      const res = await ordersGET(getReq('', qs));
      expect(res.status, qs).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
    const badCursor = Buffer.from(JSON.stringify({ created_at: 'x),id.neq.1', id: 'y' })).toString('base64url');
    for (const c of ['!!!notbase64', badCursor, Buffer.from('[]').toString('base64url')]) {
      const res = await ordersGET(getReq('', `?cursor=${c}`));
      expect(res.status, c).toBe(400);
    }
  });
});

describe('GET /api/admin/orders/packing-summary', () => {
  const qs = `?delivery_date=2026-12-25&slot_id=${SLOT}`;

  it('invokes the SQL RPC with exact args and returns its payload verbatim', async () => {
    const summary = { lines: [{ batch_number: 'B1', total_packs: 42 }] };
    rpcResult = { data: summary, error: null };
    const res = await packingGET(getReq('/packing-summary', qs));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual(summary);
    expect(rpcCalls).toEqual([{ fn: 'rpc_admin_packing_summary', args: { p_delivery_date: '2026-12-25', p_slot_id: SLOT } }]);
  });

  it('maps NOT_FOUND to 404 and rejects invalid params', async () => {
    rpcResult = { data: null, error: { message: 'NOT_FOUND: Slot secret_table not found' } };
    const res = await packingGET(getReq('/packing-summary', qs));
    expect(res.status).toBe(404);
    expect(JSON.stringify(await json(res))).not.toContain('secret_table');
    for (const bad of ['', '?delivery_date=2026-12-25', `?delivery_date=bad&slot_id=${SLOT}`, `${qs}&x=1`]) {
      expect((await packingGET(getReq('/packing-summary', bad))).status).toBe(400);
    }
  });

  it('maps VALIDATION_ERROR from SQL to 400', async () => {
    rpcResult = { data: null, error: { message: 'VALIDATION_ERROR: internal detail' } };
    const res = await packingGET(getReq('/packing-summary', qs));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await json(res))).not.toContain('internal detail');
  });
});

describe('POST /api/admin/orders/assign', () => {
  it('computes nearest-neighbour route_sequence from the hub, keeps explicit values, omits ip when absent', async () => {
    // Hub (17.4, 78.4): order 1 is nearest, then 2, then 3.
    const res = await assignPOST(
      postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(3) }, { order_id: oid(1) }, { order_id: oid(2) }] }),
    );
    expect(res.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);
    const call = rpcCalls[0]!;
    expect(call.fn).toBe('rpc_assign_or_reassign_orders');
    expect(call.args).toEqual({
      p_actor_user_id: ADMIN,
      p_partner_id: PARTNER,
      p_assignments: [
        { order_id: oid(3), route_sequence: 3 },
        { order_id: oid(1), route_sequence: 1 },
        { order_id: oid(2), route_sequence: 2 },
      ],
      p_force_reassign: false,
    });
    expect('p_ip_address' in call.args).toBe(false);

    rpcCalls.length = 0;
    await assignPOST(
      postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(1), route_sequence: 1 }, { order_id: oid(2) }] }, { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }),
    );
    expect(rpcCalls[0]!.args.p_assignments).toEqual([{ order_id: oid(1), route_sequence: 1 }, { order_id: oid(2), route_sequence: 2 }]);
    expect(rpcCalls[0]!.args.p_ip_address).toBe('203.0.113.9');
  });

  it('continues route numbering per (date, slot) shift across waves', async () => {
    const SLOT_B = '22222222-2222-4222-8222-222222222222';
    store.orders = [
      order(1, { status: 'ASSIGNED', assigned_partner_id: PARTNER, delivery_date: '2026-06-15', route_sequence: 1 }),
      order(2, { status: 'ASSIGNED', assigned_partner_id: PARTNER, delivery_date: '2026-06-15', route_sequence: 2 }),
      order(3, { status: 'OUT_FOR_DELIVERY', assigned_partner_id: PARTNER, delivery_date: '2026-06-15', route_sequence: 3 }),
      order(4, { delivery_date: '2026-06-15' }),
      order(5, { delivery_date: '2026-06-15' }),
      order(6, { delivery_date: '2026-06-15', slot_id: SLOT_B }),
    ];
    const res = await assignPOST(
      postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(4) }, { order_id: oid(5) }, { order_id: oid(6) }] }),
    );
    expect(res.status).toBe(200);
    const seq = Object.fromEntries((rpcCalls[0]!.args.p_assignments as Row[]).map((a) => [a.order_id, a.route_sequence]));
    expect([seq[oid(4)], seq[oid(5)]].sort()).toEqual([4, 5]);
    expect(seq[oid(6)]).toBe(1);
  });

  it('orders active zones by id and returns 409 NO_ACTIVE_SERVICE_ZONE with zero RPC when none exist', async () => {
    store.service_zones = [{ id: 'z', hub_lat: 17.4, hub_lng: 78.4, is_active: false }];
    const res = await assignPOST(postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(1) }] }));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('NO_ACTIVE_SERVICE_ZONE');
    expect(rpcCalls).toHaveLength(0);

    store.service_zones = [
      { id: 'z-b', hub_lat: 1, hub_lng: 1, is_active: true },
      { id: 'z-a', hub_lat: 17.4, hub_lng: 78.4, is_active: true },
    ];
    const ok = await assignPOST(
      postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(3) }, { order_id: oid(1) }, { order_id: oid(2) }] }),
    );
    expect(ok.status).toBe(200);
    // z-a (id ASC first) is the Hub Pin -> order 1 is nearest.
    expect(rpcCalls[0]!.args.p_assignments).toEqual([
      { order_id: oid(3), route_sequence: 3 },
      { order_id: oid(1), route_sequence: 1 },
      { order_id: oid(2), route_sequence: 2 },
    ]);
  });

  it.each([
    ['VALIDATION_ERROR: Target user must be an active DELIVERY_PARTNER', 400, 'VALIDATION_ERROR'],
    ['ALREADY_DELIVERED: Order EG-26KAB5 is already DELIVERED', 409, 'ALREADY_DELIVERED'],
    ['STALE_ORDER_VERSION: Order EG-26KAB1 version mismatch (expected 1, current 2)', 409, 'STALE_ORDER_VERSION'],
    ['INVALID_ORDER_STATE: x', 409, 'INVALID_ORDER_STATE'],
    ['NOT_FOUND: Order abc not found', 404, 'NOT_FOUND'],
    ['FORBIDDEN: Only active OPERATIONS_STAFF', 403, 'FORBIDDEN'],
  ])('maps %s without leaking SQL text', async (message, status, code) => {
    rpcResult = { data: null, error: { message } };
    const res = await assignPOST(postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(1), route_sequence: 1 }] }));
    expect(res.status).toBe(status);
    const body = await json(res);
    expect(body.error.code).toBe(code);
    expect(body.error.message).not.toMatch(/EG-26|version mismatch|DELIVERY_PARTNER|abc/);
  });

  it('returns a generic 500 for unknown RPC errors', async () => {
    rpcResult = { data: null, error: { message: 'relation "public.orders" exploded' } };
    const res = await assignPOST(postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(1), route_sequence: 1 }] }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await json(res))).not.toContain('exploded');
  });

  it('rejects invalid bodies', async () => {
    for (const body of [{ partner_id: PARTNER, assignments: [] }, { partner_id: 'x', assignments: [{ order_id: oid(1) }] }, { partner_id: PARTNER, assignments: [{ order_id: oid(1) }, { order_id: oid(1) }] }, { partner_id: PARTNER, assignments: [{ order_id: oid(1) }], extra: 1 }]) {
      expect((await assignPOST(postReq('/assign', body))).status).toBe(400);
    }
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('POST /api/admin/orders/force-reassign', () => {
  const valid = { partner_id: PARTNER, order_id: oid(2), expected_version: 4, force_reassign: true };

  it('passes p_force_reassign true with expected_version and optional ip', async () => {
    expect((await forcePOST(postReq('/force-reassign', valid))).status).toBe(200);
    const call = rpcCalls[0]!;
    expect(call.args).toEqual({
      p_actor_user_id: ADMIN,
      p_partner_id: PARTNER,
      p_assignments: [{ order_id: oid(2), expected_version: 4 }],
      p_force_reassign: true,
    });
    expect('p_ip_address' in call.args).toBe(false);
    rpcCalls.length = 0;
    await forcePOST(postReq('/force-reassign', { ...valid, route_sequence: 2 }, { 'cf-connecting-ip': '198.51.100.7' }));
    expect(rpcCalls[0]!.args.p_assignments).toEqual([{ order_id: oid(2), route_sequence: 2, expected_version: 4 }]);
    expect(rpcCalls[0]!.args.p_ip_address).toBe('198.51.100.7');
  });

  it('rejects force_reassign false or missing expected_version', async () => {
    for (const body of [{ ...valid, force_reassign: false }, { partner_id: PARTNER, order_id: oid(2), force_reassign: true }, { ...valid, expected_version: 0 }]) {
      const res = await forcePOST(postReq('/force-reassign', body));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
    expect(rpcCalls).toHaveLength(0);
  });

  it.each([
    ['STALE_ORDER_VERSION: Order EG-1 version mismatch', 409],
    ['ALREADY_DELIVERED: Order EG-1', 409],
    ['VALIDATION_ERROR: Target user must be an active DELIVERY_PARTNER', 400],
  ])('maps %s', async (message, status) => {
    rpcResult = { data: null, error: { message } };
    const res = await forcePOST(postReq('/force-reassign', valid));
    expect(res.status).toBe(status);
    expect(JSON.stringify(await json(res))).not.toMatch(/EG-1|DELIVERY_PARTNER/);
  });
});

describe('RBAC, CSRF and body caps', () => {
  const calls: Array<[string, () => Promise<Response>]> = [
    ['orders', () => ordersGET(getReq(''))],
    ['packing', () => packingGET(getReq('/packing-summary', `?delivery_date=2026-12-25&slot_id=${SLOT}`))],
    ['assign', () => assignPOST(postReq('/assign', { partner_id: PARTNER, assignments: [{ order_id: oid(1), route_sequence: 1 }] }))],
    ['force', () => forcePOST(postReq('/force-reassign', { partner_id: PARTNER, order_id: oid(2), expected_version: 1, force_reassign: true }))],
  ];

  it.each(calls)('%s: unauthenticated 401, customer/delivery 403, staff/admin 200', async (_n, call) => {
    currentSession = sessionFor('NONE');
    expect((await call()).status).toBe(401);
    for (const role of ['CUSTOMER', 'DELIVERY_PARTNER']) {
      currentSession = sessionFor(role);
      const res = await call();
      expect(res.status).toBe(403);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    for (const role of ['OPERATIONS_STAFF', 'SUPER_ADMIN']) {
      currentSession = sessionFor(role);
      const res = await call();
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it.each([['/assign', assignPOST], ['/force-reassign', forcePOST]] as const)('%s: forged/missing Origin -> 403 and >32KB -> 413', async (path, handler) => {
    const body = { partner_id: PARTNER, assignments: [{ order_id: oid(1) }] };
    const forged = await handler(postReq(path, body, { origin: 'https://evil.test' }));
    expect(forged.status).toBe(403);
    expect((await json(forged)).error.code).toBe('ORIGIN_MISMATCH');
    const missing = await handler(
      new Request(`${ORIGIN}/api/admin/orders${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    );
    expect(missing.status).toBe(403);
    const big = await handler(postReq(path, JSON.stringify({ pad: 'x'.repeat(33 * 1024) })));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(rpcCalls).toHaveLength(0);
  });
});
