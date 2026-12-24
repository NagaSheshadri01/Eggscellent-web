import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const selects: Array<{ table: string; cols: string | undefined }> = [];
const rpcCalls: Array<{ fn: string; args: Row }> = [];
const signCalls: Array<{ path: string; ttl: number }> = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };
let signFails = false;

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let cols: string[] | null = null;
  let max = Infinity;
  const project = (r: Row): Row =>
    cols ? Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])) : { ...r };
  const rows = () => (store[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(0, max).map(project);
  const q: any = {
    select: (c?: string) => (selects.push({ table, cols: c }), (cols = c ? c.split(',').map((x) => x.trim()) : null), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    order: () => q,
    limit: (n: number) => ((max = n), q),
    maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null }).then(res, rej),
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
    storage: {
      from: () => ({
        createSignedUrl: (path: string, ttl: number) => {
          signCalls.push({ path, ttl });
          return Promise.resolve(
            signFails ? { data: null, error: { message: 'boom' } } : { data: { signedUrl: `https://signed/${path}` }, error: null },
          );
        },
      }),
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn(), logWarn: vi.fn() }));

import { GET as disputesGET } from '@/app/api/admin/disputes/route';
import { POST as resolvePOST } from '@/app/api/admin/disputes/[id]/resolve/route';
import { GET as walletGET, POST as walletPOST } from '@/app/api/admin/wallet/adjust/route';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CUST = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const PARTNER = 'dddddddd-dddd-4ddd-8ddd-000000000001';
const SLOT = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const O1 = '33333333-3333-4333-8333-333333333331';
const O2 = '33333333-3333-4333-8333-333333333332';
const O3 = '33333333-3333-4333-8333-333333333333';
const O4 = '33333333-3333-4333-8333-333333333334';
const PHONE = '+919876543210';

let role = 'SUPER_ADMIN';
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const dget = (qs = '') => disputesGET(new Request(`${ORIGIN}/api/admin/disputes${qs}`));
const wget = (qs: string) => walletGET(new Request(`${ORIGIN}/api/admin/wallet/adjust${qs}`));
const resolveBody = (over: Row = {}) => ({ deduction_paise: 1000, note: 'Customer photo reviewed', idempotency_key: 'idem-resolve-0001', ...over });
const walletBody = (over: Row = {}) => ({
  user_id: CUST,
  direction: 'CREDIT',
  amount_paise: 5000,
  reason: 'Goodwill credit',
  idempotency_key: 'idem-wallet-00001',
  ...over,
});

const order = (id: string, over: Row = {}): Row => ({
  id, order_number: `EG-26K${id.slice(-4)}`, user_id: CUST, assigned_partner_id: PARTNER, slot_id: SLOT,
  delivery_date: '2026-12-24', status: 'DISPUTED_HOLD', payment_mode: 'COD', payment_status: 'DISPUTED_HOLD',
  total_amount_paise: 9000, locked_amount_paise: 0, pod_storage_path: null, pod_purged_at: null,
  pod_uploaded_at: null, pod_source: null, pod_gps_distance_m: null, failure_fault: null, failure_reason: 'Customer says eggs broken',
  updated_at: '2026-12-24T10:00:00Z', idempotency_key: 'SECRETKEY', ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0; signCalls.length = 0; selects.length = 0;
  signFails = false;
  role = 'SUPER_ADMIN';
  rpcResult = { data: { ok: true }, error: null };
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919000000000', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  store.users = [
    { id: CUST, full_name: 'Asha', phone: PHONE, role: 'CUSTOMER', is_active: true, cod_blocked: false, deletion_requested_at: null, anonymized_at: null, pin_ciphertext: 'SECRET' },
    { id: PARTNER, full_name: 'Ravi', phone: '+919111111111', pin_ciphertext: 'SECRET' },
  ];
  store.delivery_slots = [{ id: SLOT, name: 'Morning', slot_type: 'ONE_TIME', window_start: '06:00', window_end: '08:00' }];
  store.orders = [
    order(O1, { pod_storage_path: 'pod-photos/2026-12-24/o1', pod_gps_distance_m: 300, updated_at: '2026-12-24T09:00:00Z' }),
    order(O2, { pod_storage_path: '2026-12-24/o2', pod_gps_distance_m: 250 }),
    order(O3, { pod_storage_path: '2026-12-24/o3', pod_purged_at: '2026-12-24T00:00:00Z' }),
    order(O4, { status: 'CONFIRMED' }),
  ];
  store.order_items = [
    { id: 'i1', order_id: O1, variant_id: VARIANT, product_name_snapshot: 'Eggs', variant_label_snapshot: '6', quantity: 3, oos_refunded_qty: 1, unit_price_paise: 3000, line_total_paise: 9000 },
    { id: 'i2', order_id: O1, variant_id: VARIANT, product_name_snapshot: 'Eggs', variant_label_snapshot: '12', quantity: 1, oos_refunded_qty: 1, unit_price_paise: 6000, line_total_paise: 6000 },
  ];
  store.wallets = [{ user_id: CUST, available_balance_paise: 8000, locked_balance_paise: 2000, updated_at: 'x' }];
  store.wallet_transactions = [{ id: 't1', user_id: CUST, txn_type: 'TOPUP', amount_paise: 10000, available_after_paise: 10000, locked_after_paise: 0, order_id: null, reason: null, external_ref: null, actor_user_id: null, created_at: 'x' }];
});

describe('GET /api/admin/disputes', () => {
  it('lists DISPUTED_HOLD orders with enrichment and POD handling', async () => {
    const res = await dget();
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(body.count).toBe(3);
    expect(body.limit).toBe(25);
    const by = Object.fromEntries(body.disputes.map((d: Row) => [d.id, d]));
    expect(by[O4]).toBeUndefined();
    expect(by[O1].failure_reason).toBe('Customer says eggs broken');
    expect(by[O1].gps_review_flagged).toBe(true);
    expect(by[O2].gps_review_flagged).toBe(false);
    expect(by[O3].gps_review_flagged).toBe(false);
    expect(by[O1].pod_signed_url).toBe('https://signed/2026-12-24/o1');
    expect(signCalls).toContainEqual({ path: '2026-12-24/o1', ttl: 300 });
    expect(by[O3].pod_purged).toBe(true);
    expect(by[O3].pod_signed_url).toBeNull();
    expect(signCalls).toHaveLength(2);
    expect(by[O1].items).toHaveLength(1);
    expect(by[O1].items[0]).toMatchObject({ net_quantity: 2 });
    expect(by[O1].customer).toMatchObject({ id: CUST, full_name: 'Asha' });
    expect(by[O1].partner).toMatchObject({ id: PARTNER });
    expect(by[O1].slot).toMatchObject({ id: SLOT });
    const text = JSON.stringify(body);
    expect(text).not.toContain('pod_storage_path');
    expect(text).not.toContain('idempotency_key');
    expect(text).not.toContain('SECRET');
    expect(selects.every((s) => !(s.cols ?? '').includes('pin_'))).toBe(true);
  });

  it('degrades to null signed URL when storage signing fails', async () => {
    signFails = true;
    const res = await dget('?limit=1');
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.limit).toBe(1);
    expect(body.disputes).toHaveLength(1);
    expect(body.disputes[0].pod_signed_url).toBeNull();
    expect(body.disputes[0].has_pod).toBe(true);
  });

  it('rejects non-super-admin roles with zero DB queries, unauth, and bad queries', async () => {
    for (const r of ['OPERATIONS_STAFF', 'DELIVERY_PARTNER', 'CUSTOMER']) {
      role = r;
      expect((await dget()).status).toBe(403);
    }
    role = 'NONE';
    expect((await dget()).status).toBe(401);
    expect(selects).toHaveLength(0);
    role = 'SUPER_ADMIN';
    const a = await dget('?limit=101');
    expect(a.status).toBe(400);
    expect((await json(a)).error.code).toBe('VALIDATION_ERROR');
    expect((await dget('?x=1')).status).toBe(400);
  });
});

describe('POST /api/admin/disputes/[id]/resolve', () => {
  it('resolves with zero, partial and full deduction; ip omitted unless present', async () => {
    for (const d of [0, 1000, 9000]) {
      const res = await resolvePOST(post(`/api/admin/disputes/${O1}/resolve`, resolveBody({ deduction_paise: d })), ctx(O1));
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(rpcCalls.map((c) => c.args.p_deduction_paise)).toEqual([0, 1000, 9000]);
    expect(rpcCalls[0]).toMatchObject({ fn: 'rpc_resolve_dispute', args: { p_actor_user_id: ADMIN, p_order_id: O1, p_note: 'Customer photo reviewed', p_idempotency_key: 'idem-resolve-0001' } });
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_ip_address');
    rpcCalls.length = 0;
    await resolvePOST(post(`/api/admin/disputes/${O1}/resolve`, resolveBody(), { 'x-forwarded-for': '1.2.3.4' }), ctx(O1));
    expect(rpcCalls[0]?.args.p_ip_address).toBe('1.2.3.4');
  });

  it('maps RPC errors safely', async () => {
    const cases: Array<[string, number]> = [
      ['INVALID_ORDER_STATE: select * from orders', 409],
      ['VALIDATION_ERROR: deduction exceeds total', 400],
      ['NOT_FOUND: order x', 404],
    ];
    for (const [message, status] of cases) {
      rpcResult = { data: null, error: { message } };
      const res = await resolvePOST(post(`/api/admin/disputes/${O1}/resolve`, resolveBody()), ctx(O1));
      expect(res.status).toBe(status);
      expect(JSON.stringify(await json(res))).not.toMatch(/select|exceeds|order x/);
    }
  });

  it('enforces role, validation, CSRF and byte cap', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await resolvePOST(post(`/api/admin/disputes/${O1}/resolve`, resolveBody()), ctx(O1))).status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
    role = 'SUPER_ADMIN';
    const url = `/api/admin/disputes/${O1}/resolve`;
    expect((await resolvePOST(post('/api/admin/disputes/nope/resolve', resolveBody()), ctx('nope'))).status).toBe(400);
    expect((await resolvePOST(post(url, resolveBody({ deduction_paise: -1 })), ctx(O1))).status).toBe(400);
    expect((await resolvePOST(post(url, resolveBody({ note: 'x' })), ctx(O1))).status).toBe(400);
    expect((await resolvePOST(post(url, resolveBody({ extra: 1 })), ctx(O1))).status).toBe(400);
    const csrf = await resolvePOST(post(url, resolveBody(), { origin: 'https://evil.test' }), ctx(O1));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await resolvePOST(post(url, resolveBody({ note: 'a'.repeat(40_000) })), ctx(O1));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('GET /api/admin/wallet/adjust', () => {
  it('looks up by user_id and by phone without pin_*', async () => {
    for (const qs of [`?user_id=${CUST}`, `?phone=${encodeURIComponent(PHONE)}`]) {
      const res = await wget(qs);
      const body = await json(res);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(body.wallet).toMatchObject({ available_balance_paise: 8000, locked_balance_paise: 2000 });
      expect(body.transactions).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain('SECRET');
    }
    expect(selects.every((s) => !(s.cols ?? '').includes('pin_'))).toBe(true);
  });

  it('404 unknown, 400 both/neither/unknown key, 403 staff', async () => {
    expect((await wget(`?user_id=99999999-9999-4999-8999-999999999999`)).status).toBe(404);
    expect((await wget(`?phone=${encodeURIComponent('+919123456780')}`)).status).toBe(404);
    expect((await wget(`?user_id=${CUST}&phone=${encodeURIComponent(PHONE)}`)).status).toBe(400);
    expect((await wget('')).status).toBe(400);
    expect((await wget(`?user_id=${CUST}&x=1`)).status).toBe(400);
    role = 'OPERATIONS_STAFF';
    expect((await wget(`?user_id=${CUST}`)).status).toBe(403);
  });
});

describe('POST /api/admin/wallet/adjust', () => {
  it('executes CREDIT and DEBIT, optional args omitted or forwarded', async () => {
    const a = await walletPOST(post('/api/admin/wallet/adjust', walletBody()));
    expect(a.status).toBe(200);
    expect(a.headers.get('Cache-Control')).toBe('private, no-store');
    expect(rpcCalls[0]).toMatchObject({ fn: 'rpc_admin_adjust_wallet', args: { p_actor_user_id: ADMIN, p_target_user_id: CUST, p_direction: 'CREDIT', p_amount_paise: 5000 } });
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_external_ref');
    expect(rpcCalls[0]?.args).not.toHaveProperty('p_ip_address');
    await walletPOST(post('/api/admin/wallet/adjust', walletBody({ direction: 'DEBIT', external_ref: 'UPI-123' }), { 'cf-connecting-ip': '9.9.9.9' }));
    expect(rpcCalls[1]?.args).toMatchObject({ p_direction: 'DEBIT', p_external_ref: 'UPI-123', p_ip_address: '9.9.9.9' });
  });

  it('maps RPC errors', async () => {
    const cases: Array<[string, number]> = [['INSUFFICIENT_WALLET_BALANCE: available 100', 402], ['NOT_FOUND: user', 404], ['VALIDATION_ERROR: bad', 400]];
    for (const [message, status] of cases) {
      rpcResult = { data: null, error: { message } };
      const res = await walletPOST(post('/api/admin/wallet/adjust', walletBody({ direction: 'DEBIT' })));
      expect(res.status).toBe(status);
      expect(JSON.stringify(await json(res))).not.toContain('available 100');
    }
  });

  it('enforces role, validation, CSRF and byte cap', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await walletPOST(post('/api/admin/wallet/adjust', walletBody()))).status).toBe(403);
    role = 'SUPER_ADMIN';
    expect((await walletPOST(post('/api/admin/wallet/adjust', walletBody({ amount_paise: 0 })))).status).toBe(400);
    expect((await walletPOST(post('/api/admin/wallet/adjust', walletBody({ amount_paise: -5 })))).status).toBe(400);
    expect((await walletPOST(post('/api/admin/wallet/adjust', walletBody({ extra: 1 })))).status).toBe(400);
    const csrf = await walletPOST(post('/api/admin/wallet/adjust', walletBody(), { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await walletPOST(post('/api/admin/wallet/adjust', walletBody({ reason: 'a'.repeat(40_000) })));
    expect(big.status).toBe(413);
    expect(rpcCalls).toHaveLength(0);
  });
});
