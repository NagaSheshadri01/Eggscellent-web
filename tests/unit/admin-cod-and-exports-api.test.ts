import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const selects: Array<{ table: string; cols: string | undefined }> = [];
const pageQueries: Array<{ table: string; limit: number | undefined; gt: unknown }> = [];
const inCalls: Array<{ table: string; col: string; size: number }> = [];
const rpcCalls: Array<{ fn: string; args: Row }> = [];
const audits: Row[] = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let cols: string[] | null = null;
  let max = Infinity;
  let gtVal: unknown;
  let sortById = false;
  const project = (r: Row): Row => (cols ? Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])) : { ...r });
  const rows = () => {
    let out = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (sortById) out = [...out].sort((a, b) => (a.id < b.id ? -1 : 1));
    return out.slice(0, max).map(project);
  };
  const q: any = {
    select: (c?: string) => (selects.push({ table, cols: c }), (cols = c ? c.split(',').map((x) => x.trim()) : null), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (inCalls.push({ table, col: c, size: vs.length }), filters.push((r) => vs.includes(r[c])), q),
    not: (c: string, _op: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    gte: (c: string, v: string) => (filters.push((r) => r[c] >= v), q),
    lt: (c: string, v: string) => (filters.push((r) => r[c] < v), q),
    gt: (c: string, v: string) => ((gtVal = v), filters.push((r) => r[c] > v), q),
    order: (c: string) => ((sortById = sortById || c === 'id'), q),
    limit: (n: number) => ((max = n), pageQueries.push({ table, limit: n, gt: gtVal }), q),
    insert: (row: Row) => (audits.push(row), Promise.resolve({ error: null })),
    maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: (fn: string, args: Row) => (rpcCalls.push({ fn, args }), Promise.resolve(rpcResult)),
  }),
}));
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn(), logWarn: vi.fn() }));

import { GET as codGET, POST as codPOST } from '@/app/api/admin/cod-shifts/route';
import { GET as filingGET } from '@/app/api/admin/orders/filing-summary/route';
import { GET as gstrGET } from '@/app/api/admin/orders/gstr1-export/route';
import { GET as sheetGET } from '@/app/api/admin/orders/shift-sheet/route';
import { GSTR1_CSV_HEADERS, SHIFT_SHEET_CSV_HEADERS } from '@/server/domain/export.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARTNER = 'dddddddd-dddd-4ddd-8ddd-000000000001';
const CUST = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const SLOT = '11111111-1111-4111-8111-111111111111';
const DATE = '2026-12-24';
let role = 'SUPER_ADMIN';

const url = (path: string, qs: Record<string, string>) => `${ORIGIN}${path}?${new URLSearchParams(qs)}`;
const codQs = { partner_id: PARTNER, shift_date: DATE, slot_id: SLOT };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/cod-shifts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const settleBody = (over: Row = {}) => ({ ...codQs, collected_paise: 9000, status: 'RECONCILED', idempotency_key: 'idem-settle-00001', ...over });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const order = (id: string, over: Row = {}): Row => ({
  id, order_number: `EG-26K${id.slice(-4)}`, status: 'DELIVERED', payment_mode: 'COD', total_amount_paise: 9000, version: 3,
  assigned_partner_id: PARTNER, delivery_date: DATE, slot_id: SLOT, cod_settlement_id: null, invoice_number: `EG/2026-27/${id.slice(-5)}`,
  delivered_at: '2026-12-24T05:00:00Z', user_id: CUST, route_sequence: 1, handover_mode: 'DOORSTEP_DROP',
  subtotal_paise: 8000, delivery_fee_paise: 1000, exempt_total_paise: 9000, taxable_total_paise: 0, cgst_total_paise: 0, sgst_total_paise: 0,
  address_snapshot: { flat_floor: '1A', building_street: 'Main St', landmark: 'Temple', pincode: '500001' },
  pod_storage_path: 'secret', idempotency_key: 'SECRET', ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0; inCalls.length = 0; selects.length = 0; pageQueries.length = 0; audits.length = 0;
  role = 'SUPER_ADMIN';
  rpcResult = { data: { ok: true }, error: null };
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919000000000', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  store.users = [
    { id: PARTNER, full_name: 'Ravi', phone: '+919111111111', role: 'DELIVERY_PARTNER', is_active: true, pin_ciphertext: 'SECRET' },
    { id: ADMIN, full_name: 'Admin', phone: '+919000000000', role: 'SUPER_ADMIN', is_active: true, pin_ciphertext: 'SECRET' },
    { id: CUST, full_name: "=CMD|' /C calc'!A0", phone: '+919222222222', role: 'CUSTOMER', is_active: true, pin_ciphertext: 'SECRET' },
  ];
  store.delivery_slots = [{ id: SLOT, name: 'Morning', slot_type: 'ONE_TIME', window_start: '06:00', window_end: '08:00' }];
  store.orders = [];
  store.order_items = [];
  store.shift_cod_settlements = [];
});

const noPinSelected = () => expect(selects.every((s) => !(s.cols ?? '').includes('pin_'))).toBe(true);

describe('/api/admin/cod-shifts', () => {
  beforeEach(() => {
    store.orders = [
      order(uuid(1)),
      order(uuid(2), { total_amount_paise: 4000 }),
      order(uuid(3), { cod_settlement_id: 'w1' }),
      order(uuid(4), { payment_mode: 'WALLET' }),
    ];
    store.shift_cod_settlements = [
      { id: 'w1', partner_id: PARTNER, shift_date: DATE, slot_id: SLOT, calculated_cod_paise: 9000, collected_cod_paise: 9000, status: 'RECONCILED', shortfall_note: null, settled_by: ADMIN, settled_at: '2026-12-24T08:00:00Z' },
    ];
  });

  it.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'])('GET overview works for %s', async (r) => {
    role = r;
    const res = await codGET(new Request(url('/api/admin/cod-shifts', codQs)));
    const body = (await res.json()) as Row;
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.unsettled_cod_count).toBe(2);
    expect(body.unsettled_cod_total_paise).toBe(13000);
    expect(body.can_settle).toBe(true);
    expect(body.settlement_waves).toHaveLength(1);
    expect(body.settlement_waves[0].settled_by_name).toBe('Admin');
    expect(JSON.stringify(body)).not.toMatch(/pod_storage_path|idempotency_key|SECRET|pin_/);
    noPinSelected();
  });

  it('GET reports open orders and blocks settlement', async () => {
    store.orders = [...(store.orders ?? []), order(uuid(5), { status: 'OUT_FOR_DELIVERY' })];
    const body = (await (await codGET(new Request(url('/api/admin/cod-shifts', codQs)))).json()) as Row;
    expect(body.open_order_count).toBe(1);
    expect(body.can_settle).toBe(false);
  });

  it('GET rejects unknown keys and unknown partner', async () => {
    expect((await codGET(new Request(url('/api/admin/cod-shifts', { ...codQs, x: '1' })))).status).toBe(400);
    expect((await codGET(new Request(url('/api/admin/cod-shifts', { ...codQs, partner_id: uuid(99) })))).status).toBe(404);
  });

  it.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'])('POST RECONCILED omits optional RPC keys (%s)', async (r) => {
    role = r;
    const res = await codPOST(post(settleBody()));
    expect(res.status).toBe(201);
    expect(rpcCalls[0]).toEqual({
      fn: 'rpc_settle_shift_cod',
      args: { p_actor_user_id: ADMIN, p_partner_id: PARTNER, p_shift_date: DATE, p_slot_id: SLOT, p_collected_cod_paise: 9000 },
    });
  });

  it('POST SHORTFALL requires and forwards note; supports repeated waves', async () => {
    expect((await codPOST(post(settleBody({ status: 'SHORTFALL' })))).status).toBe(400);
    expect((await codPOST(post(settleBody({ status: 'SHORTFALL', collected_paise: 100, shortfall_note: 'Short by 50' }), { 'x-forwarded-for': '1.2.3.4' }))).status).toBe(201);
    expect((await codPOST(post(settleBody({ status: 'SHORTFALL', collected_paise: 100, shortfall_note: 'Short by 50' })))).status).toBe(201);
    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls[0]?.args).toMatchObject({ p_shortfall_note: 'Short by 50', p_ip_address: '1.2.3.4' });
  });

  it('POST maps OPEN_SHIFT_ORDERS without leaking SQL', async () => {
    rpcResult = { data: null, error: { message: 'OPEN_SHIFT_ORDERS: 2 open order(s) remain ASSIGNED or OUT_FOR_DELIVERY in this shift' } };
    const res = await codPOST(post(settleBody()));
    const body = (await res.json()) as Row;
    expect(res.status).toBe(409);
    expect(body.error.code).toBe('OPEN_SHIFT_ORDERS');
    expect(body.error.details).toEqual({ open_order_count: 2 });
    expect(JSON.stringify(body)).not.toMatch(/public\.|SELECT|open order\(s\)/);
  });

  it.each([
    ['NO_UNSETTLED_COD: none', 409],
    ['VALIDATION_ERROR: bad', 400],
    ['NOT_FOUND: x', 404],
    ['FORBIDDEN: x', 403],
    ['relation "public.orders" does not exist', 500],
  ])('POST maps %s', async (message, status) => {
    rpcResult = { data: null, error: { message } };
    const res = await codPOST(post(settleBody()));
    expect(res.status).toBe(status);
    expect(JSON.stringify(await res.json())).not.toContain('public.orders');
  });

  it('POST enforces CSRF, byte cap and roles', async () => {
    expect((await codPOST(post(settleBody(), { origin: 'https://evil.test' }))).status).toBe(403);
    const big = await codPOST(post(JSON.stringify({ ...settleBody(), shortfall_note: 'x'.repeat(40_000) })));
    expect(big.status).toBe(413);
    for (const r of ['CUSTOMER', 'DELIVERY_PARTNER']) {
      role = r;
      expect((await codPOST(post(settleBody()))).status).toBe(403);
      expect((await codGET(new Request(url('/api/admin/cod-shifts', codQs)))).status).toBe(403);
    }
    role = 'NONE';
    expect((await codPOST(post(settleBody()))).status).toBe(401);
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('GET /api/admin/orders/filing-summary', () => {
  const get = (qs: Record<string, string>) => filingGET(new Request(url('/api/admin/orders/filing-summary', qs)));

  it('SUPER_ADMIN gets GST and ITR4 summaries and audit row', async () => {
    rpcResult = { data: { lines: 4 }, error: null };
    const gst = await get({ from_date: '2026-10-01', to_date: '2026-12-31' });
    expect(gst.status).toBe(200);
    expect(await gst.json()).toEqual({ lines: 4 });
    expect(rpcCalls[0]).toEqual({ fn: 'rpc_admin_filing_summary', args: { p_from_date: '2026-10-01', p_to_date: '2026-12-31', p_mode: 'GST' } });
    const itr = await get({ from_date: '2026-04-01', to_date: '2027-03-31', mode: 'ITR4' });
    expect(itr.status).toBe(200);
    expect(rpcCalls[1]?.args.p_mode).toBe('ITR4');
    expect(audits[0]).toMatchObject({ action: 'FILING_SUMMARY_VIEWED', actor_user_id: ADMIN, metadata_json: { mode: 'GST', from_date: '2026-10-01' } });
  });

  it('rejects >92d GST and cross-FY ITR4', async () => {
    expect((await get({ from_date: '2026-01-01', to_date: '2026-06-30' })).status).toBe(400);
    expect((await get({ from_date: '2027-01-01', to_date: '2027-06-30', mode: 'ITR4' })).status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it('OPERATIONS_STAFF gets 403 with zero RPC/DB calls', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await get({ from_date: '2026-10-01', to_date: '2026-10-31' })).status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
    expect(selects).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });
});

describe('GET /api/admin/orders/gstr1-export', () => {
  const get = (qs: Record<string, string>) => gstrGET(new Request(url('/api/admin/orders/gstr1-export', qs)));

  it('exports 14-column CSV with post-OOS packs and audit', async () => {
    const id = uuid(1);
    store.orders = [order(id, { subtotal_paise: 8000, delivery_fee_paise: 1050, total_amount_paise: 9050, exempt_total_paise: 9050 })];
    store.order_items = [
      { order_id: id, hsn_code_snapshot: '0407', quantity: 5, oos_refunded_qty: 2 },
      { order_id: id, hsn_code_snapshot: '0407', quantity: 2, oos_refunded_qty: 0 },
    ];
    const res = await get({ from_date: DATE, to_date: DATE });
    const text = await res.text();
    const lines = text.trim().split('\r\n');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(lines[0]).toBe(GSTR1_CSV_HEADERS.join(','));
    expect(lines[0]?.split(',')).toHaveLength(14);
    expect(lines[1]).toBe(`EG/2026-27/${id.slice(-5)},EG-26K${id.slice(-4)},2026-12-24,36-Telangana,COD,0407,5,80.00,10.50,90.50,0.00,0.00,0.00,90.50`);
    expect(audits[0]).toMatchObject({ action: 'GSTR1_CSV_EXPORTED', metadata_json: { row_count: 1, from_date: DATE, to_date: DATE } });
  });

  it('keyset-paginates 505 orders over 2 pages without truncation', async () => {
    store.orders = Array.from({ length: 505 }, (_, i) => order(uuid(i + 1), { invoice_number: `EG/2026-27/${String(i + 1).padStart(5, '0')}` }));
    const res = await get({ from_date: DATE, to_date: DATE });
    const lines = (await res.text()).trim().split('\r\n');
    expect(lines).toHaveLength(506);
    const orderPages = pageQueries.filter((p) => p.table === 'orders');
    expect(orderPages).toHaveLength(2);
    expect(orderPages.every((p) => (p.limit ?? 0) <= 500)).toBe(true);
    expect(orderPages[0]?.gt).toBeUndefined();
    expect(orderPages[1]?.gt).toBe(uuid(500));
    expect(pageQueries.filter((p) => p.table === 'order_items').every((p) => (p.limit ?? 0) <= 500)).toBe(true);
  });

  it('chunks order_items .in() to <= 100 ids and keyset-paginates 550 items without truncation', async () => {
    store.orders = Array.from({ length: 150 }, (_, i) => order(uuid(i + 1), { invoice_number: `EG/2026-27/${String(i + 1).padStart(5, '0')}` }));
    // First 100-order chunk: 550 items (5 each for the first 50 orders, 5 for... => 110 orders would exceed); use 5x100 + 50 extra.
    const items: Row[] = [];
    let n = 0;
    for (let i = 1; i <= 100; i += 1) {
      const count = i <= 50 ? 6 : 5;
      for (let k = 0; k < count; k += 1) {
        n += 1;
        items.push({ id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, order_id: uuid(i), hsn_code_snapshot: '0407', quantity: 1, oos_refunded_qty: 0 });
      }
    }
    expect(items).toHaveLength(550);
    store.order_items = items;
    const res = await get({ from_date: DATE, to_date: DATE });
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split('\r\n');
    expect(lines).toHaveLength(151);
    const itemIn = inCalls.filter((c) => c.table === 'order_items' && c.col === 'order_id');
    expect(itemIn.length).toBeGreaterThanOrEqual(3);
    expect(itemIn.every((c) => c.size <= 100)).toBe(true);
    const itemPages = pageQueries.filter((p) => p.table === 'order_items');
    expect(itemPages.every((p) => (p.limit ?? 0) <= 500)).toBe(true);
    expect(itemPages.some((p) => p.gt !== undefined)).toBe(true);
    const packs = lines.slice(1).reduce((sum, l) => sum + Number(l.split(',')[6]), 0);
    expect(packs).toBe(550);
  });

  it('rejects >92d, honors IST bounds, 403 for staff with zero DB calls', async () => {
    expect((await get({ from_date: '2026-01-01', to_date: '2026-12-31' })).status).toBe(400);
    store.orders = [order(uuid(1), { delivered_at: '2026-12-23T18:29:59Z' }), order(uuid(2), { delivered_at: '2026-12-23T18:30:00Z' })];
    const lines = (await (await get({ from_date: DATE, to_date: DATE })).text()).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    selects.length = 0;
    role = 'OPERATIONS_STAFF';
    expect((await get({ from_date: DATE, to_date: DATE })).status).toBe(403);
    expect(selects).toHaveLength(0);
  });
});

describe('GET /api/admin/orders/shift-sheet', () => {
  const get = (qs: Record<string, string>) => sheetGET(new Request(url('/api/admin/orders/shift-sheet', qs)));

  it.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'])('exports CSV for %s with formula neutralization', async (r) => {
    role = r;
    const id = uuid(1);
    store.orders = [
      order(id, { status: 'ASSIGNED', address_snapshot: { flat_floor: '+1+2', building_street: '@SUM(A1)', landmark: '  -formula', pincode: '500001' } }),
      order(uuid(2), { status: 'DELIVERED' }),
    ];
    store.order_items = [
      { order_id: id, product_name_snapshot: 'Eggs', variant_label_snapshot: '6', quantity: 3, oos_refunded_qty: 1 },
      { order_id: id, product_name_snapshot: 'Eggs', variant_label_snapshot: '12', quantity: 1, oos_refunded_qty: 1 },
    ];
    const res = await get({ delivery_date: DATE });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-disposition')).toContain(`shift-sheet-${DATE}.csv`);
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toBe(SHIFT_SHEET_CSV_HEADERS.join(','));
    expect(lines).toHaveLength(2);
    expect(text).toContain("'=CMD|' /C calc'!A0");
    expect(text).toContain("'+1+2");
    expect(text).toContain("'@SUM(A1)");
    expect(text).toContain("'  -formula");
    expect(text).toContain('90.00,2,Eggs (6) x2');
    noPinSelected();
    expect(audits[0]).toMatchObject({ action: 'SHIFT_SHEET_CSV_EXPORTED', metadata_json: { delivery_date: DATE, slot_id: null, row_count: 1 } });
  });

  it('keyset-paginates >500 rows with pages <= 500', async () => {
    store.orders = Array.from({ length: 501 }, (_, i) => order(uuid(i + 1), { status: 'CONFIRMED', order_number: `EG-26K${String(i + 1).padStart(4, '0')}` }));
    const lines = (await (await get({ delivery_date: DATE })).text()).trim().split('\r\n');
    expect(lines).toHaveLength(502);
    const pages = pageQueries.filter((p) => p.table === 'orders');
    expect(pages).toHaveLength(2);
    expect(pages.every((p) => (p.limit ?? 0) <= 500)).toBe(true);
    expect(pages[1]?.gt).toBe(uuid(500));
  });

  it('chunks users .in() lookups to <= 100 ids and renders all 125 customers', async () => {
    const custId = (i: number) => `cccccccc-cccc-4ccc-8ccc-${String(i).padStart(12, '0')}`;
    store.users = [
      ...(store.users ?? []),
      ...Array.from({ length: 125 }, (_, i) => ({ id: custId(i + 100), full_name: `Cust${i + 100}`, phone: `+9199${String(i + 100).padStart(8, '0')}`, role: 'CUSTOMER', is_active: true })),
    ];
    store.orders = Array.from({ length: 125 }, (_, i) => order(uuid(i + 1), { status: 'CONFIRMED', user_id: custId(i + 100), assigned_partner_id: null }));
    const text = await (await get({ delivery_date: DATE })).text();
    expect(text.trim().split('\r\n')).toHaveLength(126);
    for (let i = 100; i < 225; i += 1) expect(text).toContain(`Cust${i},'+9199${String(i).padStart(8, '0')}`);
    const userIn = inCalls.filter((c) => c.table === 'users' && c.col === 'id');
    expect(userIn.length).toBeGreaterThanOrEqual(2);
    expect(userIn.every((c) => c.size <= 100)).toBe(true);
    noPinSelected();
  });

  it('rejects unknown keys and customers', async () => {
    expect((await get({ delivery_date: DATE, bogus: '1' })).status).toBe(400);
    role = 'CUSTOMER';
    expect((await get({ delivery_date: DATE })).status).toBe(403);
  });
});
