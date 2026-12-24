import { renderToStaticMarkup } from 'react-dom/server';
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
    const payload = state.payload as Row;
    if (state.table === 'wallet_topups' && rows.some((r) => r.idempotency_key === payload.idempotency_key)) {
      return { data: null, error: { message: 'duplicate key', code: '23505' } };
    }
    const row = { id: nextId(), pg_order_id: null, pg_payment_id: null, ...payload };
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
    is: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    gt: (col: string, v: string) => (state.filters.push((r) => (r[col] as string) > v), q),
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
    single: () => Promise.resolve(run(state, 'single')),
    maybeSingle: () => Promise.resolve(run(state, 'maybe')),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(run(state, 'many')).then(res, rej),
  };
  return q;
}


const rpcFail = (message: string) => ({ data: null, error: { message } });

/** In-memory emulation of public.rpc_initiate_wallet_topup (mirrors the SQL guard order). */
function emulateInitiateTopup(args: Record<string, any>) {
  const user = store.users?.find((u) => u.id === args.p_user_id);
  if (!user) return rpcFail('FORBIDDEN: Customer account is inactive or ineligible');
  if (user.deletion_requested_at || user.anonymized_at) {
    return rpcFail('ACCOUNT_DELETION_PENDING: Cancel account deletion request before topping up wallet');
  }
  const topups = (store.wallet_topups ??= []);
  const existing = topups.find((t) => t.idempotency_key === args.p_idempotency_key);
  if (existing) {
    if (existing.user_id !== args.p_user_id) return rpcFail('CONFLICT: Idempotency key already used');
    if (['FAILED', 'EXPIRED'].includes(existing.status)) {
      return rpcFail('TOPUP_NOT_PAYABLE: This top-up attempt has expired or failed');
    }
    return {
      data: {
        ok: true, replayed: true, topup_id: existing.id, amount_paise: existing.amount_paise,
        status: existing.status, pg_order_id: existing.pg_order_id, expires_at: existing.expires_at,
      },
      error: null,
    };
  }
  const wallet = store.wallets?.find((w) => w.user_id === args.p_user_id);
  const max = store.cms_and_settings?.find((c) => c.key === 'wallet_caps')?.value_json?.global_max_wallet_balance_paise ?? 500000;
  const nowIso = new Date().toISOString();
  const pending = topups
    .filter((t) => t.user_id === args.p_user_id && t.status === 'PENDING' && t.expires_at > nowIso)
    .reduce((sum, t) => sum + t.amount_paise, 0);
  const committed = (wallet?.available_balance_paise ?? 0) + (wallet?.locked_balance_paise ?? 0) + pending;
  if (committed + args.p_amount_paise > max) {
    return rpcFail(`CAP_EXCEEDED: Wallet top-up exceeds maximum allowed balance (committed=${committed}, max=${max})`);
  }
  const row = {
    id: nextId(), user_id: args.p_user_id, amount_paise: args.p_amount_paise, status: 'PENDING',
    idempotency_key: args.p_idempotency_key, pg_order_id: null, pg_payment_id: null,
    expires_at: new Date(Date.now() + args.p_expiry_minutes * 60_000).toISOString(),
  };
  topups.push(row);
  return {
    data: { ok: true, replayed: false, topup_id: row.id, amount_paise: row.amount_paise, status: 'PENDING', pg_order_id: null, expires_at: row.expires_at },
    error: null,
  };
}

const rpcCalls: Array<{ name: string; args: Record<string, any> }> = [];
vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: async (name: string, args: Record<string, any>) => {
      rpcCalls.push({ name, args });
      if (name === 'rpc_initiate_wallet_topup') return emulateInitiateTopup(args);
      if (name === 'rpc_confirm_pg_order') {
        const topup = store.wallet_topups?.find((t) => t.id === args.p_ref_id);
        if (topup) {
          topup.status = 'COMPLETED';
          topup.pg_payment_id = args.p_pg_payment_id;
          const w = store.wallets?.find((x) => x.user_id === topup.user_id);
          if (w) w.available_balance_paise += args.p_amount_paise;
        }
      }
      return { data: { ok: true }, error: null };
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));

const logError = vi.fn();
vi.mock('@/server/http/redact', () => ({ logError: (...a: unknown[]) => logError(...a), logInfo: vi.fn() }));

import { StubPaymentGateway, type IPaymentGateway } from '@/server/integrations/payment.adapter';
let gateway: IPaymentGateway = new StubPaymentGateway();
let useRealGatewayFactory = false;
vi.mock('@/server/integrations/payment.adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/integrations/payment.adapter')>();
  return { ...actual, getPaymentGateway: () => (useRealGatewayFactory ? actual.getPaymentGateway() : gateway) };
});

import { GET as walletGET } from '@/app/api/wallet/route';
import { POST as topupPOST } from '@/app/api/wallet/topup/route';
import {
  ClosedLoopWalletNotice,
  WalletBalanceCards,
  WalletClient,
  WalletLedgerList,
  rupeesInputToPaise,
  type WalletSummaryView,
  type WalletTxnView,
} from '@/components/storefront/WalletClient';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const session = { sessionId: 's1', userId: ME, role: 'CUSTOMER', phone: '+919876543210', fullName: 'A' };

const json = async (res: Response) => (await res.json()) as Record<string, any>;
const getReq = (qs = '') => new Request(`${ORIGIN}/api/wallet${qs}`);
const topupReq = (body: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
  new Request(`${ORIGIN}/api/wallet/topup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const body = (over: Row = {}) => ({ amount_paise: 50000, idempotency_key: 'topup-key-0001', ...over });

const prevAppEnv = process.env.APP_ENV;
afterEach(() => {
  if (prevAppEnv === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = prevAppEnv;
  useRealGatewayFactory = false;
});

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  uuidCounter = 0;
  useRealGatewayFactory = false;
  process.env.APP_ORIGIN = ORIGIN;
  process.env.APP_ENV = 'development';
  gateway = new StubPaymentGateway();
  requireApiRole.mockResolvedValue(session);
  for (const k of Object.keys(store)) delete store[k];
  store.users = [{ id: ME, deletion_requested_at: null, anonymized_at: null }];
  store.wallets = [{ user_id: ME, available_balance_paise: 10000, locked_balance_paise: 5000, updated_at: 'x' }];
  store.cms_and_settings = [
    { key: 'wallet_caps', value_json: { global_max_wallet_balance_paise: 500000, type1_low_balance_warning_paise: 15000 } },
  ];
  store.wallet_topups = [];
  store.wallet_transactions = [];
  store.orders = [{ id: ORDER_ID, user_id: ME, order_number: 'EG-26KABCD' }];
});

function seedTxns(n: number) {
  for (let i = 0; i < n; i++) {
    store.wallet_transactions!.push({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      user_id: ME,
      txn_type: 'TOPUP',
      amount_paise: 1000,
      available_after_paise: 1000,
      locked_after_paise: 0,
      reason: 'x',
      order_id: i === n - 1 ? ORDER_ID : null,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    });
  }
}

describe('GET /api/wallet', () => {
  it('returns balances, headroom, low-balance flag and no-store', async () => {
    const res = await walletGET(getReq());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const b = await json(res);
    expect(b.wallet).toMatchObject({
      available_balance_paise: 10000,
      locked_balance_paise: 5000,
      pending_topups_paise: 0,
      max_balance_paise: 500000,
      low_balance_threshold_paise: 15000,
      remaining_topup_headroom_paise: 485000,
      is_low_balance: true,
      deletion_requested_at: null,
    });
    expect(b.next_cursor).toBeNull();
  });

  it('paginates newest-first with default 25 and resolves order numbers', async () => {
    seedTxns(30);
    const first = await json(await walletGET(getReq()));
    expect(first.transactions).toHaveLength(25);
    expect(first.next_cursor).toEqual(expect.any(String));
    expect(first.transactions[0].order_number).toBe('EG-26KABCD');
    const second = await json(await walletGET(getReq(`?cursor=${encodeURIComponent(first.next_cursor)}`)));
    expect(second.transactions).toHaveLength(5);
    expect(second.next_cursor).toBeNull();
    const ids = new Set([...first.transactions, ...second.transactions].map((t: Row) => t.id));
    expect(ids.size).toBe(30);
  });

  it('honours max limit 100 and rejects limit 0, 101 and malformed cursors', async () => {
    seedTxns(120);
    expect((await json(await walletGET(getReq('?limit=100')))).transactions).toHaveLength(100);
    for (const qs of ['?limit=0', '?limit=101', '?cursor=not-a-cursor']) {
      const res = await walletGET(getReq(qs));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('only returns the caller ledger', async () => {
    seedTxns(2);
    store.wallet_transactions!.push({ ...store.wallet_transactions![0], id: 'ffffffff-0000-4000-8000-000000000001', user_id: OTHER });
    expect((await json(await walletGET(getReq()))).transactions).toHaveLength(2);
  });

  it('401 unauthenticated and 403 non-customer', async () => {
    requireApiRole.mockRejectedValueOnce(new HttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
    expect((await walletGET(getReq())).status).toBe(401);
    requireApiRole.mockRejectedValueOnce(new HttpError(403, 'FORBIDDEN', 'no'));
    expect((await walletGET(getReq())).status).toBe(403);
  });
});

describe('POST /api/wallet/topup', () => {
  it('stub happy path creates PENDING row, gateway order, confirms and returns 201', async () => {
    const spy = vi.spyOn(gateway, 'createOrder');
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const b = await json(res);
    expect(b).toMatchObject({ status: 'COMPLETED', stub_settled: true, replayed: false, amount_paise: 50000 });
    expect(b.wallet.available_balance_paise).toBe(60000);
    expect(spy.mock.calls[0]?.[0].metadata.purpose).toBe('WALLET_TOPUP');
    const rpc = rpcCalls.find((c) => c.name === 'rpc_confirm_pg_order');
    expect(rpc?.args).toMatchObject({
      p_purpose: 'WALLET_TOPUP',
      p_ref_id: b.topup_id,
      p_pg_payment_id: `stub_topup_${b.topup_id}`,
      p_currency: 'INR',
      p_amount_paise: 50000,
    });
    expect(store.wallet_topups![0]?.pg_order_id).toMatch(/^stub_order_/);
    expect(rpcCalls[0]).toEqual({
      name: 'rpc_initiate_wallet_topup',
      args: { p_user_id: ME, p_amount_paise: 50000, p_idempotency_key: 'topup-key-0001', p_expiry_minutes: 15 },
    });
  });

  it('never overwrites an existing pg_order_id and skips createOrder on a PENDING replay', async () => {
    gateway = { ...new StubPaymentGateway(), providerName: 'razorpay', createOrder: async () => ({ providerOrderId: 'rzp_first', amountPaise: 50000, currency: 'INR' as const }) } as unknown as IPaymentGateway;
    expect((await topupPOST(topupReq(body()))).status).toBe(201);
    const spy = vi.fn();
    gateway = { ...gateway, createOrder: spy } as unknown as IPaymentGateway;
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(200);
    expect((await json(res)).pg_checkout.pg_order_id).toBe('rzp_first');
    expect(spy).not.toHaveBeenCalled();
    expect(store.wallet_topups![0]?.pg_order_id).toBe('rzp_first');
  });

  it('maps RPC FORBIDDEN to 403', async () => {
    store.users = [];
    const forbidden = await topupPOST(topupReq(body()));
    expect(forbidden.status).toBe(403);
    expect((await json(forbidden)).error.code).toBe('FORBIDDEN');
  });

  it.each([undefined, 'production'])('fails closed 503 PAYMENT_GATEWAY_UNAVAILABLE when APP_ENV=%s', async (env) => {
    if (env === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = env;
    useRealGatewayFactory = true;
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(503);
    expect((await json(res)).error.code).toBe('PAYMENT_GATEWAY_UNAVAILABLE');
    expect(rpcCalls.some((c) => c.name === 'rpc_confirm_pg_order')).toBe(false);
  });

  it('non-stub gateway leaves the top-up PENDING and never confirms', async () => {
    gateway = { ...new StubPaymentGateway(), providerName: 'razorpay', createOrder: async () => ({ providerOrderId: 'rzp_order_1', amountPaise: 50000, currency: 'INR' as const }) } as unknown as IPaymentGateway;
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(201);
    const b = await json(res);
    expect(b).toMatchObject({ status: 'PENDING', stub_settled: false });
    expect(b.pg_checkout.pg_order_id).toBeTruthy();
    expect(rpcCalls.some((c) => c.name === 'rpc_confirm_pg_order')).toBe(false);
    expect(store.wallet_topups![0]?.status).toBe('PENDING');
  });

  it('422 CAP_EXCEEDED counts available + locked + pending before insert', async () => {
    store.wallets![0] = { user_id: ME, available_balance_paise: 400000, locked_balance_paise: 50000, updated_at: 'x' };
    store.wallet_topups!.push({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', user_id: ME, amount_paise: 40000, status: 'PENDING',
      idempotency_key: 'other-key-0001', expires_at: new Date(Date.now() + 600000).toISOString(),
    });
    const res = await topupPOST(topupReq(body({ amount_paise: 20000 })));
    expect(res.status).toBe(422);
    const b = await json(res);
    expect(b.error.code).toBe('CAP_EXCEEDED');
    expect(b.error.details).toMatchObject({ max_balance_paise: 500000, current_committed_paise: 490000, remaining_headroom_paise: 10000 });
    expect(store.wallet_topups).toHaveLength(1);
    expect((await topupPOST(topupReq(body({ amount_paise: 10000, idempotency_key: 'topup-key-0002' })))).status).toBe(201);
  });

  it('409 ACCOUNT_DELETION_PENDING when frozen', async () => {
    store.users![0] = { id: ME, deletion_requested_at: '2026-12-01T00:00:00Z', anonymized_at: null };
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ACCOUNT_DELETION_PENDING');
    expect(store.wallet_topups).toHaveLength(0);
  });

  it('idempotent replay returns 200 without double-confirming', async () => {
    expect((await topupPOST(topupReq(body()))).status).toBe(201);
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(rpcCalls.filter((c) => c.name === 'rpc_confirm_pg_order')).toHaveLength(1);
    expect(store.wallets![0]?.available_balance_paise).toBe(60000);
  });

  it('409 CONFLICT for another user key and 409 TOPUP_NOT_PAYABLE for FAILED/EXPIRED', async () => {
    store.wallet_topups!.push(
      { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', user_id: OTHER, amount_paise: 100, status: 'PENDING', idempotency_key: 'topup-key-0001', expires_at: 'z' },
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', user_id: ME, amount_paise: 100, status: 'EXPIRED', idempotency_key: 'topup-key-0002', expires_at: 'z' },
    );
    const a = await topupPOST(topupReq(body()));
    expect(a.status).toBe(409);
    expect((await json(a)).error.code).toBe('CONFLICT');
    const b = await topupPOST(topupReq(body({ idempotency_key: 'topup-key-0002' })));
    expect(b.status).toBe(409);
    expect((await json(b)).error.code).toBe('TOPUP_NOT_PAYABLE');
  });

  it('PG timeout leaves pg_order_id NULL and returns 502', async () => {
    gateway = new StubPaymentGateway({ outcome: 'TIMEOUT' });
    const res = await topupPOST(topupReq(body()));
    expect(res.status).toBe(502);
    expect((await json(res)).error.code).toBe('PAYMENT_GATEWAY_ERROR');
    expect(store.wallet_topups![0]?.pg_order_id).toBeNull();
    expect(logError).toHaveBeenCalled();
    expect(rpcCalls.map((c) => c.name)).toEqual(['rpc_initiate_wallet_topup']);
  });

  it('403 ORIGIN_MISMATCH, 413 PAYLOAD_TOO_LARGE, 400 on bad bodies', async () => {
    const o = await topupPOST(topupReq(body(), { origin: 'https://evil.test' }));
    expect(o.status).toBe(403);
    expect((await json(o)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await topupPOST(topupReq(JSON.stringify({ ...body(), pad: 'x'.repeat(5000) })));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('PAYLOAD_TOO_LARGE');
    for (const bad of [body({ amount_paise: 0 }), body({ amount_paise: -5 }), { ...body(), extra: 1 }]) {
      const res = await topupPOST(topupReq(bad));
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });
});

const summary = (over: Partial<WalletSummaryView> = {}): WalletSummaryView => ({
  available_balance_paise: 10000,
  locked_balance_paise: 25000,
  pending_topups_paise: 0,
  max_balance_paise: 500000,
  low_balance_threshold_paise: 15000,
  remaining_topup_headroom_paise: 465000,
  is_low_balance: true,
  deletion_requested_at: null,
  ...over,
});

describe('wallet UI (static SSR)', () => {
  it('WalletBalanceCards shows spendable, locked and low-balance banner', () => {
    const html = renderToStaticMarkup(<WalletBalanceCards wallet={summary({ pending_topups_paise: 20000 })} />);
    expect(html).toContain('Spendable Balance');
    expect(html).toContain('₹100.00');
    expect(html).toContain('Locked in Escrow');
    expect(html).toContain('₹250.00');
    expect(html).toContain('Low balance');
    expect(html).toContain('Pending top-up');
    const ok = renderToStaticMarkup(<WalletBalanceCards wallet={summary({ is_low_balance: false })} />);
    expect(ok).not.toContain('Low balance');
    expect(ok).not.toContain('Pending top-up');
  });

  it('ClosedLoopWalletNotice is non-withdrawable with no withdraw/transfer controls', () => {
    const html = renderToStaticMarkup(<ClosedLoopWalletNotice />);
    expect(html).toMatch(/non-withdrawable/i);
    expect(html).toContain('Sahasra Group');
    expect(html).toContain('/policies/wallet-subscriptions');
    expect(html).not.toContain('<button');
    expect(html).not.toMatch(/>\s*(Withdraw|Transfer)/i);
  });

  it('WalletLedgerList renders IST time, labels, balances and order number', () => {
    const txns: WalletTxnView[] = [
      {
        id: 't1', txn_type: 'SETTLE_DEBIT', amount_paise: 12000, available_after_paise: 5000,
        locked_after_paise: 3000, reason: 'Delivered', created_at: '2026-12-01T20:00:00.000Z', order_number: 'EG-26KABCD',
      },
      {
        id: 't2', txn_type: 'TOPUP', amount_paise: 50000, available_after_paise: 50000,
        locked_after_paise: 0, reason: 'Top-up', created_at: '2026-12-01T01:00:00.000Z', order_number: null,
      },
    ];
    const html = renderToStaticMarkup(<WalletLedgerList transactions={txns} />);
    expect(html).toContain('2026-12-02 01:30 IST');
    expect(html).toContain('Order settled');
    expect(html).toContain('Wallet top-up');
    expect(html).toContain('Available ₹50.00 · Locked ₹30.00'.replace('·', '·'));
    expect(html).toContain('EG-26KABCD');
  });

  it('WalletClient renders safely and rupee input converts to integer paise', () => {
    expect(() => renderToStaticMarkup(<WalletClient isStubPaymentEnabled />)).not.toThrow();
    expect(rupeesInputToPaise('750')).toBe(75000);
    expect(rupeesInputToPaise('10.5')).toBe(1050);
    expect(rupeesInputToPaise('0')).toBeNull();
    expect(rupeesInputToPaise('abc')).toBeNull();
  });
});
