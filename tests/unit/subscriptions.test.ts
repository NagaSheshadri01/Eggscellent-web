import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};

interface QState {
  table: string;
  op: 'select' | 'update' | 'insert';
  filters: Array<(r: Row) => boolean>;
  payload?: Row;
  orders: Array<{ col: string; asc: boolean }>;
  max?: number;
}

let uuidCounter = 0;
const nextId = () => `99999999-9999-4999-8999-${String(++uuidCounter).padStart(12, '0')}`;

function run(state: QState, mode: 'many' | 'single' | 'maybe') {
  const rows = store[state.table] ?? (store[state.table] = []);
  if (state.op === 'insert') {
    const row = { id: nextId(), ...(state.payload as Row) };
    rows.push(row);
    return { data: { ...row }, error: null };
  }
  let matched = rows.filter((r) => state.filters.every((f) => f(r)));
  if (state.op === 'update') matched.forEach((r) => Object.assign(r, state.payload));
  for (const { col, asc } of [...state.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const x = a[col] as string | number;
      const y = b[col] as string | number;
      return (x === y ? 0 : x > y ? 1 : -1) * (asc ? 1 : -1);
    });
  }
  if (state.max !== undefined) matched = matched.slice(0, state.max);
  matched = matched.map((r) => ({ ...r }));
  if (mode === 'many') return { data: matched, error: null };
  if (mode === 'single' && matched.length !== 1) return { data: null, error: { message: 'no row' } };
  return { data: matched[0] ?? null, error: null };
}

function builder(table: string) {
  const state: QState = { table, op: 'select', filters: [], orders: [] };
  const q = {
    select: () => q,
    insert: (payload: Row) => ((state.op = 'insert'), (state.payload = payload), q),
    update: (payload: Row) => ((state.op = 'update'), (state.payload = payload), q),
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    in: (col: string, vs: unknown[]) => (state.filters.push((r) => vs.includes(r[col])), q),
    gte: (col: string, v: string) => (state.filters.push((r) => (r[col] as string) >= v), q),
    order: (col: string, o?: { ascending?: boolean }) => (state.orders.push({ col, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((state.max = n), q),
    single: () => Promise.resolve(run(state, 'single')),
    maybeSingle: () => Promise.resolve(run(state, 'maybe')),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run(state, 'many')).then(res, rej),
  };
  return q;
}

const rpcCalls: Array<{ name: string; args: Row }> = [];
let rpcImpl: (name: string, args: Row) => { data: unknown; error: { message: string } | null };
type RpcResult = { data: unknown; error: { message: string } | null };
const rpcFail = (message: string): RpcResult => ({ data: null, error: { message } });

/** In-memory emulation of public.rpc_create_subscription (mirrors the SQL guard order). */
function emulateCreateSubscription(args: Row): RpcResult {
  const user = store.users!.find((u) => u.id === args.p_user_id);
  if (!user) return rpcFail('FORBIDDEN: Customer account is inactive or ineligible');
  if (user.deletion_requested_at) return rpcFail('ACCOUNT_DELETION_PENDING: Cancel account deletion request before subscribing');
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  const today = ist.slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const cutoff = store.automation_schedules?.[0]?.run_time_ist ?? '22:00:00';
  if (args.p_start_date <= today) return rpcFail('VALIDATION_ERROR: Subscription start_date must be after today');
  if (args.p_start_date === tomorrow && ist.slice(11, 19) >= cutoff) return rpcFail('CUTOFF_PASSED: Morning cutoff time has passed for tomorrow');
  const addr = store.addresses!.find((a) => a.id === args.p_address_id && a.user_id === args.p_user_id && !a.is_deleted);
  if (!addr) return rpcFail('NOT_FOUND: Address not found for customer');
  if (!addr.is_serviceable) return rpcFail('OUT_OF_SERVICE_AREA: Selected address is outside active delivery zones');
  const variant = store.product_variants!.find((v) => v.id === args.p_variant_id);
  if (!variant) return rpcFail('NOT_FOUND: Product variant not found');
  const parent = store.parent_products!.find((p) => p.id === variant.parent_product_id);
  if (variant.is_archived || !parent || parent.is_archived || !variant.allow_subscription) {
    return rpcFail('VALIDATION_ERROR: Product variant is not eligible for subscriptions');
  }
  if (!variant.subscription_in_stock) return rpcFail('OUT_OF_STOCK: Product variant is currently out of stock for subscriptions');
  const live = store.subscriptions!.filter((x) => x.user_id === args.p_user_id && ['ACTIVE', 'PAUSED'].includes(x.status));
  if (live.some((x) => x.parent_product_id === variant.parent_product_id)) {
    return rpcFail('DUPLICATE_SUBSCRIPTION: An active or paused subscription already exists for this product');
  }
  const addons = store.subscription_ledger_overrides!.filter(
    (o) => o.user_id === args.p_user_id && o.override_type === 'ONE_TIME_ADDON' && !o.is_materialized,
  );
  if ((live.length > 0 || addons.length > 0) && user.subscription_address_id && user.subscription_address_id !== args.p_address_id) {
    return rpcFail('SUBSCRIPTION_ADDRESS_MISMATCH: Selected address differs from your canonical subscription address');
  }
  user.subscription_address_id = args.p_address_id;
  const row = {
    id: nextId(), user_id: args.p_user_id, variant_id: args.p_variant_id, parent_product_id: variant.parent_product_id,
    frequency: args.p_frequency, weekdays_mask: args.p_frequency === 'CUSTOM_WEEKDAYS' ? (args.p_weekdays_mask ?? null) : null,
    quantity: args.p_quantity, handover_mode: args.p_handover_mode, start_date: args.p_start_date, status: 'ACTIVE', consecutive_skips: 0,
  };
  store.subscriptions!.push(row);
  return { data: { ok: true, subscription_id: row.id, subscription_address_id: args.p_address_id, status: 'ACTIVE' }, error: null };
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      return rpcImpl(name, args);
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));

import { GET as listGET, POST as createPOST } from '@/app/api/subscriptions/route';
import { PATCH as subPATCH } from '@/app/api/subscriptions/[id]/route';
import { PUT as addressPUT } from '@/app/api/subscriptions/address/route';
import { GET as ledgerGET, PUT as ledgerPUT } from '@/app/api/subscriptions/ledger/route';
import { isSubscriptionScheduledOnDate, mapSubscriptionRpcError } from '@/server/domain/subscription.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ADDR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ADDR2 = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
const OTHER_ADDR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BAD_ADDR = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SLOT = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const VARIANT_B = '22222222-2222-4222-8222-333333333333';
const PARENT = '44444444-4444-4444-8444-444444444444';
const PARENT_B = '44444444-4444-4444-8444-555555555555';
const SUB = '55555555-5555-4555-8555-555555555555';
const OTHER_SUB = '66666666-6666-4666-8666-666666666666';
const session = { sessionId: 's1', userId: ME, role: 'CUSTOMER', phone: '+919876543210', fullName: 'A' };

// 2026-12-24 10:00 IST (before 22:00 cutoff) / 22:30 IST (after).
const BEFORE_CUTOFF = new Date('2026-12-24T04:30:00Z');
const AFTER_CUTOFF = new Date('2026-12-24T17:00:00Z');

const json = async (res: Response) => (await res.json()) as Row;
function req(url: string, method: string, body?: unknown, headers: Record<string, string> = { origin: ORIGIN }): Request {
  return new Request(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const createBody = (over: Row = {}) => ({
  variant_id: VARIANT, frequency: 'DAILY', quantity: 2, handover_mode: 'DOORSTEP_DROP', start_date: '2026-12-26', address_id: ADDR, ...over,
});
const subRow = (over: Row = {}): Row => ({
  id: SUB, user_id: ME, variant_id: VARIANT, parent_product_id: PARENT, frequency: 'DAILY', weekdays_mask: null, quantity: 2,
  handover_mode: 'DOORSTEP_DROP', start_date: '2026-12-20', status: 'ACTIVE', consecutive_skips: 0, last_skip_date: null,
  created_at: '2026-12-01T00:00:00Z', ...over,
});
const addon = (over: Row = {}): Row => ({
  id: nextId(), user_id: ME, subscription_id: null, variant_id: VARIANT_B, override_type: 'ONE_TIME_ADDON', delivery_date: '2026-12-26',
  quantity: 1, pricing_tier: 'SUBSCRIPTION', is_materialized: false, ...over,
});
const QUOTE = { subtotal_paise: 12000, delivery_fee_paise: 0, total_amount_paise: 12000, items: [] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BEFORE_CUTOFF);
  vi.clearAllMocks();
  rpcCalls.length = 0;
  process.env.APP_ORIGIN = ORIGIN;
  requireApiRole.mockResolvedValue(session);
  for (const k of Object.keys(store)) delete store[k];
  store.users = [{ id: ME, deletion_requested_at: null, anonymized_at: null, subscription_address_id: null }];
  store.addresses = [
    { id: ADDR, user_id: ME, is_deleted: false, is_serviceable: true, distance_km: 3.2 },
    { id: ADDR2, user_id: ME, is_deleted: false, is_serviceable: true, distance_km: 4 },
    { id: OTHER_ADDR, user_id: OTHER, is_deleted: false, is_serviceable: true, distance_km: 1 },
    { id: BAD_ADDR, user_id: ME, is_deleted: false, is_serviceable: false, distance_km: 0 },
  ];
  store.parent_products = [
    { id: PARENT, name: 'Eggs 6', slug: 'eggs-6', image_url: '/a.webp', is_archived: false },
    { id: PARENT_B, name: 'Eggs 12', slug: 'eggs-12', image_url: '/b.webp', is_archived: false },
  ];
  store.product_variants = [
    { id: VARIANT, parent_product_id: PARENT, label: '6 pack', is_archived: false, allow_subscription: true, subscription_in_stock: true, subscription_price_paise: 4000, one_time_price_paise: 4500 },
    { id: VARIANT_B, parent_product_id: PARENT_B, label: '12 pack', is_archived: false, allow_subscription: true, subscription_in_stock: true, subscription_price_paise: 7500, one_time_price_paise: 8000 },
  ];
  store.subscriptions = [];
  store.subscription_ledger_overrides = [];
  store.delivery_slots = [{ id: SLOT, slot_type: 'MORNING_SUB', is_active: true, sort_order: 1 }];
  store.automation_schedules = [{ job_key: 'MORNING_CUTOFF', run_time_ist: '22:00:00' }];
  store.wallets = [{ user_id: ME, available_balance_paise: 50000, locked_balance_paise: 0 }];
  store.cms_and_settings = [];
  rpcImpl = (name, args) => {
    if (name === 'rpc_calculate_order_quote') return { data: QUOTE, error: null };
    if (name === 'rpc_create_subscription') return emulateCreateSubscription(args);
    return { data: { ok: true }, error: null };
  };
});

afterEach(() => vi.useRealTimers());

describe('pure helpers', () => {
  it('projects DAILY, ALTERNATE_DAYS, CUSTOM_WEEKDAYS', () => {
    expect(isSubscriptionScheduledOnDate({ frequency: 'DAILY', start_date: '2026-12-25', weekdays_mask: null }, '2026-12-24')).toBe(false);
    expect(isSubscriptionScheduledOnDate({ frequency: 'DAILY', start_date: '2026-12-25', weekdays_mask: null }, '2026-12-25')).toBe(true);
    const alt: Parameters<typeof isSubscriptionScheduledOnDate>[0] = { frequency: 'ALTERNATE_DAYS', start_date: '2026-12-25', weekdays_mask: null };
    expect([25, 26, 27, 28].map((d) => isSubscriptionScheduledOnDate(alt, `2026-12-${d}`))).toEqual([true, false, true, false]);
    // 2026-12-27 is a Sunday (0); 2026-12-28 Monday (1).
    const custom: Parameters<typeof isSubscriptionScheduledOnDate>[0] = { frequency: 'CUSTOM_WEEKDAYS', start_date: '2026-12-20', weekdays_mask: [0] };
    expect(isSubscriptionScheduledOnDate(custom, '2026-12-27')).toBe(true);
    expect(isSubscriptionScheduledOnDate(custom, '2026-12-28')).toBe(false);
  });

  it('maps RPC errors to safe HttpErrors without leaking SQL', () => {
    const e = mapSubscriptionRpcError({ message: 'CUTOFF_PASSED: select from public.orders' }) as HttpError;
    expect([e.status, e.code]).toEqual([423, 'CUTOFF_PASSED']);
    expect(e.message).not.toMatch(/public|select/i);
    const o = mapSubscriptionRpcError({ message: 'ORPHAN_ADDON_ACTION_REQUIRED: Provide x for 3 pending morning add-on(s)' }) as HttpError;
    expect([o.status, o.details]).toEqual([409, { unmaterialized_addon_count: 3 }]);
    expect((mapSubscriptionRpcError({ message: 'boom', code: '23505' }) as HttpError).code).toBe('DUPLICATE_SUBSCRIPTION');
    expect(mapSubscriptionRpcError({ message: 'weird' })).not.toBeInstanceOf(HttpError);
  });
});

describe('GET /api/subscriptions', () => {
  it('lists plans, canonical address, cutoff and wallet sufficiency; no-store', async () => {
    store.users![0]!.subscription_address_id = ADDR;
    store.subscriptions = [subRow(), subRow({ id: OTHER_SUB, user_id: OTHER }), subRow({ id: nextId(), status: 'CANCELLED' })];
    store.subscription_ledger_overrides = [addon()];
    const res = await listGET(req('/api/subscriptions', 'GET'));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.subscriptions).toHaveLength(1);
    expect(body.subscriptions[0].product_name).toBe('Eggs 6');
    expect(body.canonical_address.id).toBe(ADDR);
    expect(body.morning_cutoff_ist).toBe('22:00:00');
    expect(body.min_start_date_ist).toBe('2026-12-25');
    expect(body.unmaterialized_addon_count).toBe(1);
    expect(body.wallet_sufficiency).toMatchObject({ available_balance_paise: 50000, low_balance_threshold_paise: 15000, next_delivery_date: '2026-12-25', next_delivery_total_paise: 12000, shortfall_paise: 0, is_low_balance: false });
    const quote = rpcCalls.find((c) => c.name === 'rpc_calculate_order_quote');
    expect(quote?.args).toMatchObject({ p_fee_scope: 'SUBSCRIPTION', p_slot_id: SLOT, p_distance_km: 3.2 });
  });

  it('flags low balance below threshold or below next morning quote', async () => {
    store.users![0]!.subscription_address_id = ADDR;
    store.subscriptions = [subRow()];
    store.wallets![0]!.available_balance_paise = 20000;
    rpcImpl = () => ({ data: { total_amount_paise: 25000 }, error: null });
    let body = await json(await listGET(req('/api/subscriptions', 'GET')));
    expect(body.wallet_sufficiency).toMatchObject({ is_low_balance: true, shortfall_paise: 5000 });
    store.wallets![0]!.available_balance_paise = 10000;
    store.subscriptions = [];
    body = await json(await listGET(req('/api/subscriptions', 'GET')));
    expect(body.wallet_sufficiency.is_low_balance).toBe(true);
  });

  it('401 / 403 from RBAC', async () => {
    requireApiRole.mockRejectedValueOnce(new HttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
    expect((await listGET(req('/api/subscriptions', 'GET'))).status).toBe(401);
    requireApiRole.mockRejectedValueOnce(new HttpError(403, 'FORBIDDEN', 'no'));
    expect((await listGET(req('/api/subscriptions', 'GET'))).status).toBe(403);
  });

  it('uses post-cutoff minimum start date', async () => {
    vi.setSystemTime(AFTER_CUTOFF);
    const body = await json(await listGET(req('/api/subscriptions', 'GET')));
    expect(body.is_past_cutoff).toBe(true);
    expect(body.min_start_date_ist).toBe('2026-12-26');
  });
});

describe('POST /api/subscriptions', () => {
  const post = (body: unknown, headers?: Record<string, string>) => createPOST(req('/api/subscriptions', 'POST', body, headers));

  it('creates and sets the canonical address on the first subscription', async () => {
    const res = await post(createBody());
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.subscription).toMatchObject({ status: 'ACTIVE', consecutive_skips: 0, parent_product_id: PARENT, user_id: ME });
    expect(store.users![0]!.subscription_address_id).toBe(ADDR);
    expect(body.subscription_address_id).toBe(ADDR);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      name: 'rpc_create_subscription',
      args: { p_user_id: ME, p_variant_id: VARIANT, p_frequency: 'DAILY', p_quantity: 2, p_handover_mode: 'DOORSTEP_DROP', p_start_date: '2026-12-26', p_address_id: ADDR },
    });
  });

  it('forwards p_weekdays_mask only for CUSTOM_WEEKDAYS', async () => {
    const res = await post(createBody({ frequency: 'CUSTOM_WEEKDAYS', weekdays_mask: [1, 3] }));
    expect(res.status).toBe(201);
    expect(rpcCalls[0]?.args.p_weekdays_mask).toEqual([1, 3]);
    expect((await json(res)).subscription.weekdays_mask).toEqual([1, 3]);
  });

  it('never leaks SQL from unknown RPC failures (500) and maps FORBIDDEN to 403', async () => {
    rpcImpl = () => rpcFail('relation "public.subscriptions" does not exist');
    const res = await post(createBody());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await json(res))).not.toMatch(/public\.subscriptions/);
    rpcImpl = () => rpcFail('FORBIDDEN: Customer account is inactive or ineligible');
    expect((await post(createBody())).status).toBe(403);
  });

  it('rejects duplicate parent product', async () => {
    store.subscriptions = [subRow({ status: 'PAUSED' })];
    const res = await post(createBody());
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('DUPLICATE_SUBSCRIPTION');
  });

  it('rejects a mismatched flat when an active sub or unmaterialized add-on exists', async () => {
    store.users![0]!.subscription_address_id = ADDR;
    store.subscriptions = [subRow({ variant_id: VARIANT_B, parent_product_id: PARENT_B })];
    let res = await post(createBody({ address_id: ADDR2 }));
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'SUBSCRIPTION_ADDRESS_MISMATCH']);
    store.subscriptions = [];
    store.subscription_ledger_overrides = [addon()];
    res = await post(createBody({ address_id: ADDR2 }));
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'SUBSCRIPTION_ADDRESS_MISMATCH']);
  });

  it('allows overwriting the flat with no active subs and no add-ons', async () => {
    store.users![0]!.subscription_address_id = ADDR;
    store.subscriptions = [subRow({ status: 'CANCELLED' })];
    const res = await post(createBody({ address_id: ADDR2 }));
    expect(res.status).toBe(201);
    expect(store.users![0]!.subscription_address_id).toBe(ADDR2);
  });

  it('rejects out-of-stock, unserviceable, cutoff, deletion freeze, IDOR address', async () => {
    store.product_variants![0]!.subscription_in_stock = false;
    let res = await post(createBody());
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'OUT_OF_STOCK']);
    store.product_variants![0]!.subscription_in_stock = true;

    res = await post(createBody({ address_id: BAD_ADDR }));
    expect([res.status, (await json(res)).error.code]).toEqual([422, 'OUT_OF_SERVICE_AREA']);

    res = await post(createBody({ address_id: OTHER_ADDR }));
    expect([res.status, (await json(res)).error.code]).toEqual([404, 'NOT_FOUND']);

    res = await post(createBody({ start_date: '2026-12-24' }));
    expect([res.status, (await json(res)).error.code]).toEqual([400, 'VALIDATION_ERROR']);

    vi.setSystemTime(AFTER_CUTOFF);
    res = await post(createBody({ start_date: '2026-12-25' }));
    expect([res.status, (await json(res)).error.code]).toEqual([423, 'CUTOFF_PASSED']);
    vi.setSystemTime(BEFORE_CUTOFF);

    store.users![0]!.deletion_requested_at = '2026-12-20T00:00:00Z';
    res = await post(createBody());
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'ACCOUNT_DELETION_PENDING']);
  });

  it('enforces CSRF (403) and the 4 KB cap (413)', async () => {
    expect((await post(createBody(), { origin: 'https://evil.test' })).status).toBe(403);
    expect((await post(JSON.stringify({ ...createBody(), pad: 'x'.repeat(5000) }))).status).toBe(413);
  });
});

describe('PATCH /api/subscriptions/[id]', () => {
  const patch = (id: string, body: unknown, headers?: Record<string, string>) =>
    subPATCH(req(`/api/subscriptions/${id}`, 'PATCH', body, headers), ctx(id));

  it('pause/cancel delegates to the RPC and returns the re-read subscription', async () => {
    store.subscriptions = [subRow()];
    rpcImpl = (name) => {
      if (name === 'rpc_pause_or_cancel_subscription') {
        store.subscriptions![0]!.status = 'PAUSED';
        return { data: { ok: true, status: 'PAUSED' }, error: null };
      }
      return { data: { ok: true }, error: null };
    };
    const res = await patch(SUB, { action: 'PAUSE' });
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.subscription.status).toBe('PAUSED');
    expect(body.rpc_result.ok).toBe(true);
    expect(rpcCalls[0]).toEqual({ name: 'rpc_pause_or_cancel_subscription', args: { p_user_id: ME, p_subscription_id: SUB, p_action: 'PAUSE' } });
  });

  it('surfaces ORPHAN_ADDON_ACTION_REQUIRED then succeeds with CANCEL / KEEP_ONE_TIME', async () => {
    store.subscriptions = [subRow()];
    rpcImpl = (_n, args) =>
      args.p_orphan_addon_action
        ? { data: { ok: true, orphan_addon_action: args.p_orphan_addon_action }, error: null }
        : { data: null, error: { message: 'ORPHAN_ADDON_ACTION_REQUIRED: Provide orphan_addon_action for 2 pending morning add-on(s)' } };
    let res = await patch(SUB, { action: 'CANCEL' });
    let body = await json(res);
    expect([res.status, body.error.code, body.error.details]).toEqual([409, 'ORPHAN_ADDON_ACTION_REQUIRED', { unmaterialized_addon_count: 2 }]);
    for (const action of ['CANCEL', 'KEEP_ONE_TIME']) {
      res = await patch(SUB, { action: 'CANCEL', orphan_addon_action: action });
      body = await json(res);
      expect([res.status, body.rpc_result.orphan_addon_action]).toEqual([200, action]);
    }
  });

  it('maps { ok: false } RPC payloads', async () => {
    store.subscriptions = [subRow()];
    rpcImpl = () => ({ data: { ok: false, error_code: 'CUTOFF_PASSED' }, error: null });
    expect((await patch(SUB, { action: 'PAUSE' })).status).toBe(423);
  });

  it('resume delegates to rpc_pause_or_cancel_subscription with p_action RESUME and p_effective_resume_date', async () => {
    store.subscriptions = [subRow({ status: 'PAUSED', consecutive_skips: 3 })];
    rpcImpl = () => {
      Object.assign(store.subscriptions![0]!, { status: 'ACTIVE', start_date: '2026-12-27', consecutive_skips: 0, last_skip_date: null });
      return { data: { ok: true, status: 'ACTIVE', start_date: '2026-12-27' }, error: null };
    };
    const res = await patch(SUB, { action: 'RESUME', effective_resume_date: '2026-12-27' });
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(rpcCalls).toEqual([
      { name: 'rpc_pause_or_cancel_subscription', args: { p_user_id: ME, p_subscription_id: SUB, p_action: 'RESUME', p_effective_resume_date: '2026-12-27' } },
    ]);
    expect(body.subscription).toMatchObject({ status: 'ACTIVE', start_date: '2026-12-27', consecutive_skips: 0, last_skip_date: null });
    expect(body.rpc_result.ok).toBe(true);
  });

  it('resume accepts the RPC idempotent ok on an already ACTIVE subscription', async () => {
    store.subscriptions = [subRow({ status: 'ACTIVE' })];
    rpcImpl = () => ({ data: { ok: true, status: 'ACTIVE', start_date: '2026-12-20' }, error: null });
    const res = await patch(SUB, { action: 'RESUME' });
    const body = await json(res);
    expect([res.status, body.subscription.status, body.rpc_result.ok]).toEqual([200, 'ACTIVE', true]);
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_effective_resume_date');
  });

  it.each([
    ['VALIDATION_ERROR', 400],
    ['CUTOFF_PASSED', 423],
    ['OUT_OF_STOCK', 409],
    ['OUT_OF_SERVICE_AREA', 422],
    ['ACCOUNT_DELETION_PENDING', 409],
    ['NOT_FOUND', 404],
  ])('resume maps RPC %s to %i', async (token, status) => {
    store.subscriptions = [subRow({ status: 'PAUSED' })];
    rpcImpl = () => ({ data: null, error: { message: `${token}: internal detail public.users` } });
    const res = await patch(SUB, { action: 'RESUME' });
    const body = await json(res);
    expect([res.status, body.error.code]).toEqual([status, token]);
    expect(body.error.message).not.toMatch(/public|internal/i);
  });

  it('404 for another user’s subscription (IDOR), 400 for bad id, 403 CSRF', async () => {
    store.subscriptions = [subRow({ id: OTHER_SUB, user_id: OTHER })];
    expect((await patch(OTHER_SUB, { action: 'PAUSE' })).status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
    expect((await patch('not-a-uuid', { action: 'PAUSE' })).status).toBe(400);
    expect((await patch(SUB, { action: 'PAUSE' }, { origin: 'https://evil.test' })).status).toBe(403);
  });
});

describe('PUT /api/subscriptions/address', () => {
  const put = (body: unknown) => addressPUT(req('/api/subscriptions/address', 'PUT', body));

  it('calls rpc_update_subscription_address', async () => {
    rpcImpl = () => ({ data: { ok: true, subscription_address_id: ADDR2 }, error: null });
    const res = await put({ address_id: ADDR2 });
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.subscription_address_id).toBe(ADDR2);
    expect(rpcCalls[0]).toEqual({ name: 'rpc_update_subscription_address', args: { p_user_id: ME, p_address_id: ADDR2 } });
  });

  it('blocks IDOR (404) and unserviceable flats (422 from RPC)', async () => {
    expect((await put({ address_id: OTHER_ADDR })).status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
    rpcImpl = () => ({ data: null, error: { message: 'OUT_OF_SERVICE_AREA: Selected address is outside active delivery zones' } });
    expect((await put({ address_id: BAD_ADDR })).status).toBe(422);
  });
});

describe('GET /api/subscriptions/ledger', () => {
  const get = (q = '') => ledgerGET(req(`/api/subscriptions/ledger${q}`, 'GET'));

  it('projects frequencies, locks D+1 after cutoff, lists scheduled variants (incl. skipped) and quotes', async () => {
    vi.setSystemTime(AFTER_CUTOFF);
    store.users![0]!.subscription_address_id = ADDR;
    store.subscriptions = [
      subRow({ start_date: '2026-12-20' }),
      subRow({ id: nextId(), variant_id: VARIANT_B, parent_product_id: PARENT_B, frequency: 'ALTERNATE_DAYS', start_date: '2026-12-26' }),
    ];
    store.subscription_ledger_overrides = [
      { id: nextId(), user_id: ME, subscription_id: SUB, variant_id: VARIANT, override_type: 'SKIP', delivery_date: '2026-12-27', quantity: 0, pricing_tier: 'SUBSCRIPTION', is_materialized: false },
      { id: nextId(), user_id: ME, subscription_id: SUB, variant_id: VARIANT, override_type: 'QTY_CHANGE', delivery_date: '2026-12-28', quantity: 5, pricing_tier: 'SUBSCRIPTION', is_materialized: false },
      addon({ delivery_date: '2026-12-29', variant_id: VARIANT_B, pricing_tier: 'ONE_TIME' }),
    ];
    const res = await get('?days=5');
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.d1_locked).toBe(true);
    expect(body.days.map((d: Row) => d.date)).toEqual(['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']);
    expect(body.days.map((d: Row) => d.is_locked)).toEqual([true, false, false, false, false]);
    // D+1 (12-25): only the DAILY sub; ALTERNATE starts 12-26.
    expect(body.days[0].items).toHaveLength(1);
    expect(body.days[1].scheduled_variant_ids.sort()).toEqual([VARIANT, VARIANT_B].sort());
    // 12-27: skipped item retained, flagged, ALTERNATE (delta 1) not scheduled.
    expect(body.days[2].items[0]).toMatchObject({ variant_id: VARIANT, is_skipped: true });
    expect(body.days[2].scheduled_variant_ids).toEqual([VARIANT]);
    expect(body.days[3].items.find((i: Row) => i.variant_id === VARIANT)).toMatchObject({ quantity: 5, base_quantity: 2 });
    expect(body.days[4].items.find((i: Row) => i.kind === 'ONE_TIME_ADDON')).toMatchObject({ pricing_tier: 'ONE_TIME' });
    expect(body.days[2].quote).toBeNull();
    expect(body.days[3].quote).toEqual(QUOTE);
    const addonQuote = rpcCalls.filter((c) => c.name === 'rpc_calculate_order_quote').find((c) => c.args.p_items.some((i: Row) => i.pricing_tier === 'ONE_TIME'));
    expect(addonQuote?.args.p_fee_scope).toBe('SUBSCRIPTION');
  });

  it('skips quotes for empty days / unserviceable address and validates ?days', async () => {
    store.users![0]!.subscription_address_id = BAD_ADDR;
    store.subscriptions = [subRow()];
    const body = await json(await get('?days=2'));
    expect(body.days).toHaveLength(2);
    expect(body.days[0].quote).toBeNull();
    expect(rpcCalls).toHaveLength(0);
    expect((await get('?days=31')).status).toBe(400);
    expect((await get('?days=abc')).status).toBe(400);
    expect((await json(await get())).days).toHaveLength(14);
  });
});

describe('PUT /api/subscriptions/ledger', () => {
  const put = (body: unknown, headers?: Record<string, string>) => ledgerPUT(req('/api/subscriptions/ledger', 'PUT', body, headers));
  const skip = { delivery_date: '2026-12-27', override_type: 'SKIP', subscription_id: SUB };
  const addonBody = { delivery_date: '2026-12-27', override_type: 'ONE_TIME_ADDON', variant_id: VARIANT_B, quantity: 1 };

  it('calls rpc_upsert_ledger_override', async () => {
    store.subscriptions = [subRow()];
    rpcImpl = () => ({ data: { ok: true, override_type: 'SKIP' }, error: null });
    const res = await put(skip);
    expect(res.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      name: 'rpc_upsert_ledger_override',
      args: { p_user_id: ME, p_delivery_date: '2026-12-27', p_override_type: 'SKIP', p_subscription_id: SUB, p_quantity: 0 },
    });
  });

  it('maps CUTOFF_PASSED and same-variant add-on rejection', async () => {
    rpcImpl = () => ({ data: null, error: { message: 'CUTOFF_PASSED: Morning cutoff time has passed for tomorrow' } });
    expect((await put(addonBody)).status).toBe(423);
    rpcImpl = () => ({ data: null, error: { message: 'VALIDATION_ERROR: Variant is already scheduled via an active subscription on this date; adjust quantity with QTY_CHANGE' } });
    const res = await put(addonBody);
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'ADDON_VARIANT_ALREADY_SCHEDULED']);
  });

  it('rejects IDOR subscription_id (404), blocks add-on on deletion freeze, enforces CSRF', async () => {
    store.subscriptions = [subRow({ id: OTHER_SUB, user_id: OTHER })];
    expect((await put({ ...skip, subscription_id: OTHER_SUB })).status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
    store.users![0]!.deletion_requested_at = '2026-12-20T00:00:00Z';
    const res = await put(addonBody);
    expect([res.status, (await json(res)).error.code]).toEqual([409, 'ACCOUNT_DELETION_PENDING']);
    expect((await put(skip, { origin: 'https://evil.test' })).status).toBe(403);
  });
});
