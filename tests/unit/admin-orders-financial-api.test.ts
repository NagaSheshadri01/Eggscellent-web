import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const rpcCalls: Array<{ fn: string; args: Row }> = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let cols: string[] | null = null;
  const project = (r: Row): Row =>
    cols ? Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])) : { ...r };
  const q: any = {
    select: (c?: string) => ((cols = c ? c.split(',').map((x) => x.trim()) : null), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    order: () => q,
    limit: () => q,
    maybeSingle: () => {
      const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return Promise.resolve({ data: rows[0] ? project(rows[0]) : null, error: null });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
      const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r))).map(project);
      return Promise.resolve({ data: rows, error: null }).then(res, rej);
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

const assertServiceable = vi.fn();
vi.mock('@/server/domain/geo.service', () => ({
  assertServiceableCoordinates: (...a: unknown[]) => assertServiceable(...a),
}));

import { GET as manualGET, POST as manualPOST } from '@/app/api/admin/orders/manual/route';
import { POST as oosPOST } from '@/app/api/admin/orders/[id]/oos/route';
import { POST as cancelPOST } from '@/app/api/admin/orders/[id]/cancel/route';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CUST = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const SLOT = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';
const ADDR = '44444444-4444-4444-8444-444444444444';
const PHONE = '+919876543210';
const DATE = '2026-12-25';

let role = 'SUPER_ADMIN';
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const manualBody = (over: Row = {}) => ({
  phone: PHONE,
  items: [{ variant_id: VARIANT, quantity: 2 }],
  slot_id: SLOT,
  delivery_date: DATE,
  handover_mode: 'HAND_TO_HAND',
  payment_mode: 'COD',
  idempotency_key: 'idem-manual-0001',
  address_id: ADDR,
  ...over,
});
const inline = { flat_floor: '12A', building_street: 'Main Rd', pincode: '500010', lat: 17.5, lng: 78.5 };
const oosBody = (over: Row = {}) => ({
  items: [{ variant_id: VARIANT, oos_qty: 1 }],
  reason: 'Eggs broken',
  idempotency_key: 'idem-oos-00000001',
  expected_version: 1,
  ...over,
});
const cancelBody = (over: Row = {}) => ({
  reason: 'Customer asked',
  restore_stock: true,
  idempotency_key: 'idem-cancel-000001',
  expected_version: 1,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  role = 'SUPER_ADMIN';
  rpcResult = { data: { ok: true }, error: null };
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919000000000', fullName: 'A' };
  });
  assertServiceable.mockResolvedValue({ serviceable: true, serviceZoneId: 'zone-1', serviceZoneName: 'Alwal', distanceKm: 3.2 });
  for (const k of Object.keys(store)) delete store[k];
  store.users = [
    { id: CUST, full_name: 'Asha', phone: PHONE, role: 'CUSTOMER', is_active: true, cod_blocked: false, deletion_requested_at: null, anonymized_at: null, pin_ciphertext: 'SECRET' },
  ];
  store.addresses = [
    { id: ADDR, user_id: CUST, tag: 'HOME', recipient_name: 'Asha', flat_floor: '1', building_street: 'St', landmark: null, pincode: '500010', lat: 17.5, lng: 78.5, distance_km: 2.5, is_default: true, is_deleted: false, is_serviceable: true, service_zone_id: 'zone-1' },
  ];
  store.orders = [
    { id: ORDER, user_id: CUST, order_number: 'EG-26KAAAA', status: 'CONFIRMED', payment_mode: 'COD', total_amount_paise: 9000, created_at: '2026-12-24T10:00:00Z', delivery_date: DATE, slot_id: SLOT, version: 3 },
  ];
});

const get = (qs: string) => manualGET(new Request(`${ORIGIN}/api/admin/orders/manual${qs}`));

describe('GET /api/admin/orders/manual', () => {
  it('returns customer, addresses and duplicate flag without pin_*', async () => {
    const res = await get(`?phone=${encodeURIComponent(PHONE)}&delivery_date=${DATE}&slot_id=${SLOT}`);
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(body.has_duplicate).toBe(true);
    expect(body.duplicate_orders).toHaveLength(1);
    expect(body.addresses).toHaveLength(1);
    expect(body.customer.id).toBe(CUST);
    expect(JSON.stringify(body)).not.toContain('pin_');
    expect(JSON.stringify(body)).not.toContain('SECRET');
  });

  it('returns customer null for unregistered callers', async () => {
    const res = await get(`?phone=${encodeURIComponent('+919123456780')}`);
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ customer: null, addresses: [], has_duplicate: false });
  });

  it('rejects invalid phone, unknown keys and non-staff', async () => {
    expect((await get('?phone=123')).status).toBe(400);
    expect((await get(`?phone=${encodeURIComponent(PHONE)}&x=1`)).status).toBe(400);
    role = 'DELIVERY_PARTNER';
    expect((await get(`?phone=${encodeURIComponent(PHONE)}`)).status).toBe(403);
    role = 'NONE';
    expect((await get(`?phone=${encodeURIComponent(PHONE)}`)).status).toBe(401);
  });
});

describe('POST /api/admin/orders/manual', () => {
  it('OPERATIONS_STAFF creates a COD order with saved address (201)', async () => {
    role = 'OPERATIONS_STAFF';
    const res = await manualPOST(post('/api/admin/orders/manual', manualBody()));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(rpcCalls[0]?.fn).toBe('rpc_admin_create_manual_order');
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_ip_address', null);
    expect(rpcCalls[0]?.args.p_actor_user_id).toBe(ADMIN);
    expect(body.duplicate_warning).toEqual({ has_duplicate: true, existing_order_numbers: ['EG-26KAAAA'] });
  });

  it('OPERATIONS_STAFF inline coords are validated via geo service', async () => {
    role = 'OPERATIONS_STAFF';
    const { address_id: _a, ...rest } = manualBody();
    const ok = await manualPOST(post('/api/admin/orders/manual', { ...rest, ...inline }));
    expect(ok.status).toBe(201);
    expect(assertServiceable).toHaveBeenCalledWith(17.5, 78.5);
    expect(rpcCalls[0]?.args.p_distance_km).toBe(3.2);

    rpcCalls.length = 0;
    assertServiceable.mockRejectedValueOnce(new HttpError(422, 'OUT_OF_SERVICE_AREA', 'outside'));
    const bad = await manualPOST(post('/api/admin/orders/manual', { ...rest, ...inline, idempotency_key: 'idem-manual-0002' }));
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.code).toBe('OUT_OF_SERVICE_AREA');
    expect(rpcCalls).toHaveLength(0);
  });

  it('OPERATIONS_STAFF is rejected for PAID_OFFLINE and fee waiver with zero RPC calls', async () => {
    role = 'OPERATIONS_STAFF';
    for (const over of [{ payment_mode: 'PAID_OFFLINE' }, { waive_delivery_fee: true }]) {
      const res = await manualPOST(post('/api/admin/orders/manual', manualBody(over)));
      expect(res.status).toBe(403);
      expect((await json(res)).error.code).toBe('FORBIDDEN');
    }
    expect(rpcCalls).toHaveLength(0);
  });

  it('SUPER_ADMIN may use COD, PAID_OFFLINE and waive fee; unregistered caller reaches RPC', async () => {
    for (const over of [{}, { payment_mode: 'PAID_OFFLINE' }, { waive_delivery_fee: true }]) {
      expect((await manualPOST(post('/api/admin/orders/manual', manualBody(over)))).status).toBe(201);
    }
    rpcCalls.length = 0;
    const { address_id: _a, ...rest } = manualBody({ phone: '+919123456780', full_name: 'New Caller' });
    const res = await manualPOST(post('/api/admin/orders/manual', { ...rest, ...inline }));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(body.duplicate_warning.has_duplicate).toBe(false);
    expect(rpcCalls[0]?.args.p_customer_phone).toBe('+919123456780');
  });

  it('rejects WALLET/ONLINE_PG, unknown keys, CSRF and oversize bodies', async () => {
    for (const mode of ['WALLET', 'ONLINE_PG']) {
      const res = await manualPOST(post('/api/admin/orders/manual', manualBody({ payment_mode: mode })));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
    expect((await manualPOST(post('/api/admin/orders/manual', manualBody({ extra: 1 })))).status).toBe(400);
    const csrf = await manualPOST(post('/api/admin/orders/manual', manualBody(), { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await manualPOST(post('/api/admin/orders/manual', JSON.stringify({ pad: 'x'.repeat(33 * 1024) })));
    expect(big.status).toBe(413);
    expect(rpcCalls).toHaveLength(0);
  });

  it('maps RPC errors without leaking SQL text', async () => {
    rpcResult = { data: null, error: { message: 'OUT_OF_STOCK: Variant 22 insufficient in public.product_variants' } };
    const res = await manualPOST(post('/api/admin/orders/manual', manualBody()));
    const text = JSON.stringify(await json(res));
    expect(res.status).toBe(409);
    expect(text).not.toContain('product_variants');
  });
});

describe('POST /api/admin/orders/[id]/oos', () => {
  const url = `/api/admin/orders/${ORDER}/oos`;

  it('SUPER_ADMIN succeeds for partial and total OOS', async () => {
    for (const data of [{ ok: true, total_oos: false }, { ok: true, total_oos: true, status: 'CANCELLED' }]) {
      rpcResult = { data, error: null };
      const res = await oosPOST(post(url, oosBody()), ctx(ORDER));
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await json(res)).toEqual(data);
    }
    expect(rpcCalls[0]?.fn).toBe('rpc_admin_mark_order_oos');
    expect(rpcCalls[0]?.args).toMatchObject({ p_actor_user_id: ADMIN, p_order_id: ORDER, p_reason: 'Eggs broken' });
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_ip_address');
    expect(rpcCalls[0]?.args).toMatchObject({ p_expected_version: 1 });
  });

  it('missing expected_version -> 400 VALIDATION_ERROR with zero RPC calls', async () => {
    const { expected_version: _omit, ...noVersion } = oosBody();
    const res = await oosPOST(post(url, noVersion), ctx(ORDER));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(rpcCalls).toHaveLength(0);
  });

  it('OPERATIONS_STAFF gets 403 with zero RPC calls', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await oosPOST(post(url, oosBody()), ctx(ORDER))).status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('forwards expected_version; RPC STALE_ORDER_VERSION -> 409; NOT_FOUND -> 404', async () => {
    rpcResult = { data: null, error: { message: 'STALE_ORDER_VERSION: Order version mismatch; refresh and retry' } };
    const stale = await oosPOST(post(url, oosBody({ expected_version: 2 })), ctx(ORDER));
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.code).toBe('STALE_ORDER_VERSION');
    expect(rpcCalls[0]?.args).toMatchObject({ p_expected_version: 2 });
    rpcResult = { data: { ok: true }, error: null };
    expect((await oosPOST(post(url, oosBody({ expected_version: 3 })), ctx(ORDER))).status).toBe(200);
    expect(rpcCalls[1]?.args).toMatchObject({ p_expected_version: 3 });
    rpcResult = { data: null, error: { message: 'NOT_FOUND: Order not found' } };
    expect((await oosPOST(post(url, oosBody()), ctx(ORDER))).status).toBe(404);
  });

  it('maps ALREADY_DELIVERED, invalid UUID, and hides SQL text', async () => {
    rpcResult = { data: null, error: { message: 'ALREADY_DELIVERED: order public.orders row locked' } };
    const res = await oosPOST(post(url, oosBody()), ctx(ORDER));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await json(res))).not.toContain('public.orders');
    expect((await oosPOST(post(url, oosBody()), ctx('not-a-uuid'))).status).toBe(400);
    rpcResult = { data: null, error: { message: 'relation "orders" does not exist' } };
    const unknown = await oosPOST(post(url, oosBody()), ctx(ORDER));
    expect(unknown.status).toBe(500);
    expect(JSON.stringify(await json(unknown))).not.toContain('relation');
  });
});

describe('POST /api/admin/orders/[id]/cancel', () => {
  const url = `/api/admin/orders/${ORDER}/cancel`;

  it('SUPER_ADMIN succeeds with restore_stock true and false', async () => {
    for (const restore of [true, false]) {
      const res = await cancelPOST(post(url, cancelBody({ restore_stock: restore })), ctx(ORDER));
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(rpcCalls.map((c) => c.args.p_restore_stock)).toEqual([true, false]);
    expect(rpcCalls[0]?.fn).toBe('rpc_admin_cancel_order');
    expect(rpcCalls[0]?.args).toMatchObject({ p_expected_version: 1 });
  });

  it('missing expected_version -> 400 VALIDATION_ERROR with zero RPC calls', async () => {
    const { expected_version: _omit, ...noVersion } = cancelBody();
    const res = await cancelPOST(post(url, noVersion), ctx(ORDER));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(rpcCalls).toHaveLength(0);
  });

  it('OPERATIONS_STAFF gets 403 with zero RPC calls', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await cancelPOST(post(url, cancelBody()), ctx(ORDER))).status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('maps INVALID_ORDER_STATE and ALREADY_DELIVERED to 409', async () => {
    for (const token of ['INVALID_ORDER_STATE', 'ALREADY_DELIVERED']) {
      rpcResult = { data: null, error: { message: `${token}: status OUT_FOR_DELIVERY` } };
      const res = await cancelPOST(post(url, cancelBody()), ctx(ORDER));
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe(token);
    }
  });

  it('stale version -> 409, CSRF -> 403, bad UUID -> 400', async () => {
    rpcResult = { data: null, error: { message: 'STALE_ORDER_VERSION: Order version mismatch; refresh and retry' } };
    const stale = await cancelPOST(post(url, cancelBody({ expected_version: 9 })), ctx(ORDER));
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.code).toBe('STALE_ORDER_VERSION');
    expect(rpcCalls[0]?.args).toMatchObject({ p_expected_version: 9 });
    const csrf = await cancelPOST(post(url, cancelBody(), { origin: 'https://evil.test' }), ctx(ORDER));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    expect((await cancelPOST(post(url, cancelBody()), ctx('nope'))).status).toBe(400);
    expect(rpcCalls).toHaveLength(1);
  });
});
