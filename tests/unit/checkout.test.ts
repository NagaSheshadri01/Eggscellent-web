import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const store: Record<string, Row[]> = {};

interface QState {
  table: string;
  op: 'select' | 'update';
  filters: Array<(r: Row) => boolean>;
  payload?: Row;
  orders: Array<{ col: string; asc: boolean }>;
}

function run(state: QState, mode: 'many' | 'single' | 'maybe') {
  const rows = store[state.table] ?? (store[state.table] = []);
  let matched = rows.filter((r) => state.filters.every((f) => f(r)));
  if (state.op === 'update') matched.forEach((r) => Object.assign(r, state.payload));
  for (const { col, asc } of [...state.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const x = a[col] as string | number;
      const y = b[col] as string | number;
      return (x === y ? 0 : x > y ? 1 : -1) * (asc ? 1 : -1);
    });
  }
  matched = matched.map((r) => ({ ...r }));
  if (mode === 'many') return { data: matched, error: null };
  if (mode === 'single' && matched.length !== 1) return { data: null, error: { message: 'no row' } };
  return { data: matched[0] ?? null, error: null };
}

function builder(table: string) {
  const state: QState = { table, op: 'select', filters: [], orders: [] };
  const q = {
    select: () => q,
    update: (payload: Row) => ((state.op = 'update'), (state.payload = payload), q),
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    order: (col: string, o?: { ascending?: boolean }) => (state.orders.push({ col, asc: o?.ascending !== false }), q),
    single: () => Promise.resolve(run(state, 'single')),
    maybeSingle: () => Promise.resolve(run(state, 'maybe')),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run(state, 'many')).then(res, rej),
  };
  return q;
}

const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
let rpcImpl: (name: string, args: Record<string, unknown>) => { data: unknown; error: { message: string } | null };
vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return rpcImpl(name, args);
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));

const logError = vi.fn();
vi.mock('@/server/http/redact', () => ({ logError: (...a: unknown[]) => logError(...a), logInfo: vi.fn() }));

import { StubPaymentGateway, type IPaymentGateway } from '@/server/integrations/payment.adapter';
let gateway: IPaymentGateway = new StubPaymentGateway();
vi.mock('@/server/integrations/payment.adapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/integrations/payment.adapter')>()),
  getPaymentGateway: () => gateway,
}));

import { GET as slotsGET } from '@/app/api/slots/route';
import { POST as quotePOST } from '@/app/api/cart/quote/route';
import { POST as checkoutPOST } from '@/app/api/checkout/one-time/route';
import { POST as stubPOST } from '@/app/api/checkout/one-time/stub-confirm/route';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ADDR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_ADDR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BAD_ADDR = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SLOT = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const session = { sessionId: 's1', userId: ME, role: 'CUSTOMER', phone: '+919876543210', fullName: 'A' };

const QUOTE = { subtotal_paise: 18000, delivery_fee_paise: 2500, total_amount_paise: 20500, items: [] };

function req(url: string, body?: unknown, headers: Record<string, string> = { origin: ORIGIN }): Request {
  return new Request(`${ORIGIN}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const json = async (res: Response) => (await res.json()) as Record<string, any>;

const quoteBody = { items: [{ variant_id: VARIANT, quantity: 2 }], address_id: ADDR, slot_id: SLOT, delivery_date: '2026-12-24' };
const checkoutBody = (over: Row = {}) => ({
  ...quoteBody,
  handover_mode: 'DOORSTEP_DROP',
  payment_mode: 'WALLET',
  expected_total_paise: 20500,
  idempotency_key: 'idem-key-0001',
  ...over,
});

function orderRow(over: Row = {}): Row {
  return {
    id: ORDER_ID, user_id: ME, payment_mode: 'WALLET', status: 'CONFIRMED', payment_status: 'LOCKED',
    total_amount_paise: 20500, pg_order_id: null, expires_at: null, ...over,
  };
}
const okRpc = (over: Row = {}) => ({
  data: { ok: true, idempotent_replay: false, order_id: ORDER_ID, ...over },
  error: null,
});

const prevAppEnv = process.env.APP_ENV;
afterEach(() => {
  if (prevAppEnv === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = prevAppEnv;
});

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  process.env.APP_ORIGIN = ORIGIN;
  process.env.APP_ENV = 'development';
  gateway = new StubPaymentGateway();
  requireApiRole.mockResolvedValue(session);
  for (const k of Object.keys(store)) delete store[k];
  store.users = [{ id: ME, deletion_requested_at: null, anonymized_at: null }];
  store.addresses = [
    { id: ADDR, user_id: ME, is_deleted: false, is_serviceable: true, distance_km: 3.2 },
    { id: OTHER_ADDR, user_id: OTHER, is_deleted: false, is_serviceable: true, distance_km: 1 },
    { id: BAD_ADDR, user_id: ME, is_deleted: false, is_serviceable: false, distance_km: null },
  ];
  store.orders = [orderRow()];
  rpcImpl = (name) => {
    if (name === 'rpc_calculate_order_quote') return { data: QUOTE, error: null };
    if (name === 'rpc_checkout_one_time') return okRpc();
    return { data: { ok: true, action: 'ORDER_CONFIRMED' }, error: null };
  };
});

describe('GET /api/slots', () => {
  it('returns active slots in order with cutoff and IST window, no-store, no cookies', async () => {
    store.delivery_slots = [
      { id: 'b', slot_type: 'MORNING_SUB', is_active: true, sort_order: 2, window_start: '06:00:00' },
      { id: 'a', slot_type: 'ONE_TIME', is_active: true, sort_order: 1, window_start: '10:00:00' },
      { id: 'c', slot_type: 'ONE_TIME', is_active: false, sort_order: 0, window_start: '08:00:00' },
    ];
    store.automation_schedules = [{ job_key: 'MORNING_CUTOFF', run_time_ist: '22:00:00' }, { job_key: 'PG_EXPIRY', run_time_ist: null }];
    const res = await slotsGET();
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(body.slots.map((s: Row) => s.id)).toEqual(['a', 'b']);
    expect(body.morning_cutoff_ist).toBe('22:00:00');
    expect(body.today_ist).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const diff = (Date.parse(body.max_delivery_date_ist) - Date.parse(body.today_ist)) / 86_400_000;
    expect(diff).toBe(7);
  });
});

describe('POST /api/cart/quote', () => {
  it('passes the RPC quote through verbatim using the stored address distance', async () => {
    const res = await quotePOST(req('/api/cart/quote', quoteBody));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).quote).toEqual(QUOTE);
    expect(rpcCalls[0]).toEqual({
      name: 'rpc_calculate_order_quote',
      args: { p_items: [{ variant_id: VARIANT, quantity: 2 }], p_distance_km: 3.2, p_slot_id: SLOT, p_fee_scope: 'ONE_TIME' },
    });
  });

  it("404s on another user's address without calling the RPC", async () => {
    const res = await quotePOST(req('/api/cart/quote', { ...quoteBody, address_id: OTHER_ADDR }));
    expect(res.status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
  });

  it('422s on an unserviceable address', async () => {
    const res = await quotePOST(req('/api/cart/quote', { ...quoteBody, address_id: BAD_ADDR }));
    expect(res.status).toBe(422);
    expect((await json(res)).error.code).toBe('OUT_OF_SERVICE_AREA');
  });

  it('maps SQL validation errors without leaking SQL text', async () => {
    rpcImpl = () => ({ data: null, error: { message: 'VALIDATION_ERROR: Delivery slot not found in public.delivery_slots' } });
    const res = await quotePOST(req('/api/cart/quote', quoteBody));
    const body = await json(res);
    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body)).not.toContain('delivery_slots');
  });

  it('enforces CSRF, auth, role, size cap and strict schema', async () => {
    expect((await quotePOST(req('/api/cart/quote', quoteBody, { origin: 'https://evil.test' }))).status).toBe(403);
    const { HttpError } = await import('@/server/http/errors');
    requireApiRole.mockRejectedValueOnce(new HttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
    expect((await quotePOST(req('/api/cart/quote', quoteBody))).status).toBe(401);
    requireApiRole.mockRejectedValueOnce(new HttpError(403, 'FORBIDDEN', 'nope'));
    expect((await quotePOST(req('/api/cart/quote', quoteBody))).status).toBe(403);
    expect(requireApiRole).toHaveBeenLastCalledWith(expect.any(Request), ['CUSTOMER']);
    const big = await quotePOST(req('/api/cart/quote', JSON.stringify({ pad: 'x'.repeat(17000) })));
    expect(big.status).toBe(413);
    const extra = await quotePOST(req('/api/cart/quote', { ...quoteBody, extra: 1 }));
    expect(extra.status).toBe(400);
    expect((await json(extra)).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/checkout/one-time', () => {
  it('WALLET happy path returns 201 with no pg_checkout and calls the RPC with WEB source', async () => {
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.order.id).toBe(ORDER_ID);
    expect(body.pg_checkout).toBeNull();
    expect(rpcCalls[0]?.args).toMatchObject({
      p_user_id: ME, p_source: 'WEB', p_payment_mode: 'WALLET', p_expected_total_paise: 20500,
      p_idempotency_key: 'idem-key-0001', p_delivery_date: '2026-12-24',
    });
  });

  it('COD happy path returns pg_checkout null', async () => {
    store.orders = [orderRow({ payment_mode: 'COD', payment_status: 'PENDING_COD' })];
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'COD' })));
    expect(res.status).toBe(201);
    expect((await json(res)).pg_checkout).toBeNull();
  });

  it('idempotent replay returns 200', async () => {
    rpcImpl = () => okRpc({ idempotent_replay: true });
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    expect(res.status).toBe(200);
  });

  describe('ONLINE_PG', () => {
    beforeEach(() => {
      store.orders = [orderRow({ payment_mode: 'ONLINE_PG', status: 'PENDING_PAYMENT', payment_status: 'PENDING_PAYMENT', expires_at: '2026-12-23T10:15:00Z' })];
    });

    it('creates a PG order, persists pg_order_id and returns pg_checkout', async () => {
      const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'ONLINE_PG' })));
      const body = await json(res);
      expect(res.status).toBe(201);
      expect(body.pg_checkout).toMatchObject({ provider: 'stub', amount_paise: 20500, currency: 'INR' });
      expect(body.pg_checkout.pg_order_id).toMatch(/^stub_order_/);
      expect(store.orders?.[0]?.pg_order_id).toBe(body.pg_checkout.pg_order_id);
      expect(body.order.pg_order_id).toBe(body.pg_checkout.pg_order_id);
    });

    it('PG timeout leaves pg_order_id null with 502, and a retry re-initiates cleanly', async () => {
      gateway = new StubPaymentGateway({ outcome: 'TIMEOUT' });
      const failed = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'ONLINE_PG' })));
      expect(failed.status).toBe(502);
      expect((await json(failed)).error.code).toBe('PAYMENT_GATEWAY_ERROR');
      expect(store.orders?.[0]?.pg_order_id).toBeNull();
      expect(logError).toHaveBeenCalled();

      gateway = new StubPaymentGateway();
      rpcImpl = () => okRpc({ idempotent_replay: true });
      const retry = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'ONLINE_PG' })));
      const body = await json(retry);
      expect(retry.status).toBe(200);
      expect(body.pg_checkout.pg_order_id).toMatch(/^stub_order_/);
      expect(store.orders?.[0]?.pg_order_id).toBe(body.pg_checkout.pg_order_id);
    });

    it('does not re-create a PG order when one already exists', async () => {
      store.orders = [orderRow({ payment_mode: 'ONLINE_PG', status: 'PENDING_PAYMENT', pg_order_id: 'stub_order_existing' })];
      const spy = vi.spyOn(gateway, 'createOrder');
      const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'ONLINE_PG' })));
      expect((await json(res)).pg_checkout.pg_order_id).toBe('stub_order_existing');
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('409 ACCOUNT_DELETION_PENDING when deletion requested', async () => {
    store.users = [{ id: ME, deletion_requested_at: '2026-12-20T00:00:00Z', anonymized_at: null }];
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ACCOUNT_DELETION_PENDING');
    expect(rpcCalls).toHaveLength(0);
  });

  it("404s on another user's address (IDOR)", async () => {
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ address_id: OTHER_ADDR })));
    expect(res.status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
  });

  it('409 PRICE_CHANGED carries details.fresh_quote', async () => {
    const fresh = { ...QUOTE, total_amount_paise: 21000 };
    rpcImpl = () => ({ data: { ok: false, error_code: 'PRICE_CHANGED', fresh_quote: fresh }, error: null });
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    const body = await json(res);
    expect(res.status).toBe(409);
    expect(body.error.code).toBe('PRICE_CHANGED');
    expect(body.error.details.fresh_quote).toEqual(fresh);
  });

  it.each([
    ['OUT_OF_STOCK', 409, 'OUT_OF_STOCK'],
    ['COD_BLOCKED', 403, 'COD_BLOCKED'],
    ['COD_LIMIT_REACHED', 409, 'COD_LIMIT_REACHED'],
    ['COD_MAX_EXCEEDED', 422, 'COD_MAX_EXCEEDED'],
    ['RATE_LIMITED', 429, 'RATE_LIMITED'],
    ['PENDING_PG_LIMIT', 409, 'PENDING_PG_LIMIT'],
    ['INSUFFICIENT_WALLET_BALANCE', 402, 'INSUFFICIENT_WALLET_BALANCE'],
    ['OUT_OF_SERVICE_AREA', 422, 'OUT_OF_SERVICE_AREA'],
    ['CUTOFF_PASSED', 423, 'CUTOFF_PASSED'],
    ['VALIDATION_ERROR', 400, 'VALIDATION_ERROR'],
  ])('maps RPC token %s to %i %s', async (token, status, code) => {
    rpcImpl = () => ({ data: null, error: { message: `${token}: raw sql text public.orders` } });
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    const body = await json(res);
    expect(res.status).toBe(status);
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain('public.orders');
    if (token === 'RATE_LIMITED') expect(body.error.details).toEqual({ reason: 'COD_COOLDOWN' });
  });

  it('turns unknown RPC errors into a generic 500', async () => {
    rpcImpl = () => ({ data: null, error: { message: 'relation "public.orders" exploded' } });
    const res = await checkoutPOST(req('/api/checkout/one-time', checkoutBody()));
    const body = await json(res);
    expect(res.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('exploded');
    expect(logError).toHaveBeenCalled();
  });

  it('enforces CSRF, size cap and strict schema', async () => {
    expect((await checkoutPOST(req('/api/checkout/one-time', checkoutBody(), { origin: 'https://evil.test' }))).status).toBe(403);
    const csrf = await checkoutPOST(req('/api/checkout/one-time', checkoutBody(), {}));
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await checkoutPOST(req('/api/checkout/one-time', JSON.stringify({ pad: 'x'.repeat(17000) })));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('PAYLOAD_TOO_LARGE');
    const extra = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ surprise: true })));
    expect(extra.status).toBe(400);
    expect((await json(extra)).error.code).toBe('VALIDATION_ERROR');
    const paidOffline = await checkoutPOST(req('/api/checkout/one-time', checkoutBody({ payment_mode: 'PAID_OFFLINE' })));
    expect(paidOffline.status).toBe(400);
  });
});

describe('POST /api/checkout/one-time/stub-confirm', () => {
  const stubOrder = () =>
    orderRow({ payment_mode: 'ONLINE_PG', status: 'PENDING_PAYMENT', payment_status: 'PENDING_PAYMENT', pg_order_id: 'stub_order_x' });

  it('confirms an ONLINE_PG order through rpc_confirm_pg_order in non-production', async () => {
    store.orders = [stubOrder()];
    rpcImpl = () => {
      Object.assign(store.orders![0]!, { status: 'CONFIRMED', payment_status: 'PAID' });
      return { data: { ok: true, action: 'ORDER_CONFIRMED' }, error: null };
    };
    const res = await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.order.status).toBe('CONFIRMED');
    expect(rpcCalls[0]).toEqual({
      name: 'rpc_confirm_pg_order',
      args: {
        p_purpose: 'ORDER', p_ref_id: ORDER_ID, p_pg_order_id: 'stub_order_x',
        p_pg_payment_id: `stub_pay_${ORDER_ID}`, p_amount_paise: 20500, p_currency: 'INR',
      },
    });
  });

  it("404s on another user's order and on non-ONLINE_PG orders", async () => {
    store.orders = [{ ...stubOrder(), user_id: OTHER }];
    expect((await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }))).status).toBe(404);
    store.orders = [orderRow()];
    expect((await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }))).status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
  });

  it('hard-404s in production before any auth or body handling', async () => {
    process.env.APP_ENV = 'production';
    store.orders = [stubOrder()];
    const res = await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }));
    expect(res.status).toBe(404);
    expect(requireApiRole).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
  });

  it.each([undefined, 'prod'])('fail-closed 404 when APP_ENV=%s, before auth and RPC', async (env) => {
    if (env === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = env;
    store.orders = [stubOrder()];
    const res = await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }));
    expect(res.status).toBe(404);
    expect(requireApiRole).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
  });

  it.each(['EXPIRED', 'CANCELLED', 'CONFIRMED', 'DELIVERED', 'FAILED_UNDELIVERED'])(
    '409 ORDER_NOT_PAYABLE for %s orders without calling rpc_confirm_pg_order',
    async (status) => {
      store.orders = [{ ...stubOrder(), status }];
      const res = await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }));
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('ORDER_NOT_PAYABLE');
      expect(rpcCalls.some((c) => c.name === 'rpc_confirm_pg_order')).toBe(false);
    },
  );

  it('404s when the gateway is not the stub provider', async () => {
    store.orders = [stubOrder()];
    gateway = { ...new StubPaymentGateway(), providerName: 'razorpay' } as unknown as IPaymentGateway;
    expect((await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }))).status).toBe(404);
  });

  it('rejects unknown keys and bad CSRF', async () => {
    expect((await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID, x: 1 }))).status).toBe(400);
    expect((await stubPOST(req('/api/checkout/one-time/stub-confirm', { order_id: ORDER_ID }, { origin: 'https://evil.test' }))).status).toBe(403);
  });
});
