import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};

interface QState {
  table: string;
  op: 'select' | 'update' | 'insert';
  filters: Array<(r: Row) => boolean>;
  orders: Array<{ col: string; asc: boolean }>;
  max?: number;
  head?: boolean;
  count?: boolean;
  payload?: Row;
}

let idCounter = 0;

function run(state: QState, mode: 'many' | 'maybe') {
  const rows = store[state.table] ?? (store[state.table] = []);
  if (state.op === 'insert') {
    rows.push({ id: `99999999-9999-4999-8999-${String(++idCounter).padStart(12, '0')}`, is_read: false, created_at: new Date().toISOString(), ...state.payload });
    return { data: null, error: null };
  }
  let matched = rows.filter((r) => state.filters.every((f) => f(r)));
  if (state.op === 'update') {
    matched.forEach((r) => Object.assign(r, state.payload));
    return { data: matched.map((r) => ({ id: r.id })), error: null };
  }
  if (state.head) return { data: null, count: matched.length, error: null };
  for (const { col, asc } of [...state.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const x = a[col] as string;
      const y = b[col] as string;
      return (x === y ? 0 : x > y ? 1 : -1) * (asc ? 1 : -1);
    });
  }
  if (state.max !== undefined) matched = matched.slice(0, state.max);
  matched = matched.map((r) => ({ ...r }));
  return mode === 'many' ? { data: matched, error: null } : { data: matched[0] ?? null, error: null };
}

function builder(table: string) {
  const state: QState = { table, op: 'select', filters: [], orders: [] };
  const q: Record<string, any> = {
    select: (_c?: string, o?: { count?: string; head?: boolean }) => {
      if (state.op === 'select') {
        state.head = o?.head;
        state.count = Boolean(o?.count);
      }
      return q;
    },
    insert: (p: Row) => ((state.op = 'insert'), (state.payload = p), q),
    update: (p: Row) => ((state.op = 'update'), (state.payload = p), q),
    eq: (c: string, v: unknown) => (state.filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (state.filters.push((r) => vs.includes(r[c])), q),
    is: (c: string, v: unknown) => (state.filters.push((r) => (r[c] ?? null) === v), q),
    not: (c: string, _op: string, v: unknown) => (state.filters.push((r) => (r[c] ?? null) !== v), q),
    or: (expr: string) => {
      const m = /^created_at\.lt\.(.+?),and\(created_at\.eq\.(.+?),id\.lt\.(.+?)\)$/.exec(expr);
      if (!m) throw new Error(`unsupported or(): ${expr}`);
      const [, ts, , id] = m as unknown as [string, string, string, string];
      state.filters.push((r) => r.created_at < ts || (r.created_at === ts && r.id < id));
      return q;
    },
    order: (c: string, o?: { ascending?: boolean }) => (state.orders.push({ col: c, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((state.max = n), q),
    maybeSingle: () => Promise.resolve(run(state, 'maybe')),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run(state, 'many')).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({ getAdminClient: () => ({ from: builder }) }));

let currentSession: Row = {};
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));

import { GET as notifGET, POST as notifPOST } from '@/app/api/notifications/route';
import { DELETE as delDELETE, POST as delPOST } from '@/app/api/account/delete-request/route';
import { OPEN_DELETION_BLOCKING_ORDER_STATUSES } from '@/server/domain/account.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const nid = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

const json = async (res: Response) => (await res.json()) as Record<string, any>;
const sessionFor = (role: string) => ({ sessionId: 's', userId: ME, role, phone: '+919876543210', fullName: 'A' });
const post = (path: string, body: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
  new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const del = (headers: Record<string, string> = { origin: ORIGIN }) =>
  new Request(`${ORIGIN}/api/account/delete-request`, { method: 'DELETE', headers });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_ORIGIN', ORIGIN);
  currentSession = sessionFor('CUSTOMER');
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (currentSession.role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(currentSession.role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return currentSession;
  });
  for (const k of Object.keys(store)) delete store[k];
  store.users = [{ id: ME, role: 'CUSTOMER', anonymized_at: null, deletion_requested_at: null }];
  store.orders = [];
  store.wallet_topups = [];
  store.grievances = [];
  store.wallets = [{ user_id: ME, available_balance_paise: 0, locked_balance_paise: 0 }];
  store.user_notifications = [
    { id: nid(1), user_id: ME, title: 'old', body: 'b', link_url: null, is_read: false, created_at: '2026-12-20T00:00:00.000Z' },
    { id: nid(2), user_id: ME, title: 'mid', body: 'b', link_url: null, is_read: true, created_at: '2026-12-21T00:00:00.000Z' },
    { id: nid(3), user_id: ME, title: 'new', body: 'b', link_url: null, is_read: false, created_at: '2026-12-22T00:00:00.000Z' },
    { id: nid(9), user_id: OTHER, title: 'theirs', body: 'b', link_url: null, is_read: false, created_at: '2026-12-23T00:00:00.000Z' },
  ];
  store.security_audit_logs = [];
});

const get = (qs = '') => notifGET(new Request(`${ORIGIN}/api/notifications${qs}`));

describe('GET /api/notifications', () => {
  it('returns newest-first, exact unread count, no-store', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.notifications.map((n: Row) => n.title)).toEqual(['new', 'mid', 'old']);
    expect(body.unread_count).toBe(2);
    expect(body.next_cursor).toBeNull();
  });

  it('strips unsafe link_url values to null server-side', async () => {
    const bad = ['/\t/evil.com', '/admin', '/delivery/shifts', '//evil.com'];
    bad.forEach((link_url, i) => {
      store.user_notifications!.push({ id: nid(20 + i), user_id: ME, title: `bad${i}`, body: 'b', link_url, is_read: true, created_at: `2026-12-24T00:00:0${i}.000Z` });
    });
    store.user_notifications!.push({ id: nid(30), user_id: ME, title: 'good', body: 'b', link_url: '/orders', is_read: true, created_at: '2026-12-24T01:00:00.000Z' });
    const body = await json(await get());
    for (const n of body.notifications as Row[]) {
      if (n.title === 'good') expect(n.link_url).toBe('/orders');
      else expect(n.link_url).toBeNull();
    }
  });

  it('paginates with next_cursor', async () => {
    const first = await json(await get('?limit=2'));
    expect(first.notifications).toHaveLength(2);
    expect(first.next_cursor).toBeTruthy();
    const second = await json(await get(`?limit=2&cursor=${first.next_cursor}`));
    expect(second.notifications.map((n: Row) => n.title)).toEqual(['old']);
    expect(second.next_cursor).toBeNull();
  });

  it('validates limit and cursor', async () => {
    expect((await get('?limit=0')).status).toBe(400);
    expect((await get('?limit=101')).status).toBe(400);
    expect((await get('?cursor=garbage')).status).toBe(400);
  });

  it('rejects unauthenticated and non-customers', async () => {
    currentSession = sessionFor('NONE');
    expect((await get()).status).toBe(401);
    currentSession = sessionFor('OPERATIONS_STAFF');
    expect((await get()).status).toBe(403);
  });
});

describe('POST /api/notifications', () => {
  it('marks a subset read, scoped to the caller', async () => {
    const res = await notifPOST(post('/api/notifications', { notification_ids: [nid(1), nid(9)] }));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ ok: true, updated_count: 1, unread_count: 1 });
    expect(store.user_notifications?.find((n) => n.id === nid(9))?.is_read).toBe(false);
  });

  it('marks all read', async () => {
    const body = await json(await notifPOST(post('/api/notifications', { mark_all: true })));
    expect(body).toMatchObject({ updated_count: 2, unread_count: 0 });
    expect(store.user_notifications?.find((n) => n.id === nid(9))?.is_read).toBe(false);
  });

  it('rejects CSRF, oversize, and invalid bodies', async () => {
    const csrf = await notifPOST(post('/api/notifications', { mark_all: true }, { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await notifPOST(post('/api/notifications', { notification_ids: [nid(1)], pad: 'x'.repeat(5000) }));
    expect(big.status).toBe(413);
    expect((await notifPOST(post('/api/notifications', { mark_all: true, extra: 1 }))).status).toBe(400);
    expect((await notifPOST(post('/api/notifications', { mark_all: false }))).status).toBe(400);
  });
});

const requestDeletion = (body: unknown = { confirm: true }, headers?: Record<string, string>) =>
  delPOST(post('/api/account/delete-request', body, headers));

async function blockerCodes(res: Response): Promise<string[]> {
  expect(res.status).toBe(409);
  const body = await json(res);
  expect(body.error.code).toBe('ACCOUNT_DELETION_BLOCKED');
  return body.error.details.blockers.map((b: Row) => b.code);
}

describe('POST /api/account/delete-request', () => {
  it.each(OPEN_DELETION_BLOCKING_ORDER_STATUSES)('blocks on open order status %s', async (status) => {
    store.orders = [{ id: 'o1', user_id: ME, status }];
    expect(await blockerCodes(await requestDeletion())).toEqual(['OPEN_ORDERS']);
  });

  it('blocks on pending top-ups, open grievances, and wallet balances', async () => {
    store.wallet_topups = [{ id: 't', user_id: ME, status: 'PENDING' }];
    expect(await blockerCodes(await requestDeletion())).toEqual(['PENDING_WALLET_TOPUPS']);
    store.wallet_topups = [];
    store.grievances = [{ id: 'g', user_id: ME, status: 'OPEN' }];
    expect(await blockerCodes(await requestDeletion())).toEqual(['OPEN_GRIEVANCES']);
    store.grievances = [];
    store.wallets = [{ user_id: ME, available_balance_paise: 100, locked_balance_paise: 0 }];
    expect(await blockerCodes(await requestDeletion())).toEqual(['NON_ZERO_WALLET_BALANCE']);
    store.wallets = [{ user_id: ME, available_balance_paise: 0, locked_balance_paise: 50 }];
    const res = await requestDeletion();
    const body = await json(res);
    expect(body.error.details.blockers[0]).toMatchObject({ locked_balance_paise: 50, total_balance_paise: 50 });
  });

  it('reports all blockers combined', async () => {
    store.orders = [{ id: 'o1', user_id: ME, status: 'CONFIRMED' }];
    store.wallet_topups = [{ id: 't', user_id: ME, status: 'PENDING' }];
    store.grievances = [{ id: 'g', user_id: ME, status: 'OPEN' }];
    store.wallets = [{ user_id: ME, available_balance_paise: 5, locked_balance_paise: 5 }];
    expect(await blockerCodes(await requestDeletion())).toEqual([
      'OPEN_ORDERS',
      'PENDING_WALLET_TOPUPS',
      'OPEN_GRIEVANCES',
      'NON_ZERO_WALLET_BALANCE',
    ]);
  });

  it('succeeds with only terminal records, then replays idempotently', async () => {
    store.orders = ['DELIVERED', 'CANCELLED', 'EXPIRED', 'FAILED_UNDELIVERED'].map((status, i) => ({ id: `o${i}`, user_id: ME, status }));
    store.grievances = [{ id: 'g', user_id: ME, status: 'RESOLVED' }];
    store.wallet_topups = [
      { id: 't1', user_id: ME, status: 'COMPLETED' },
      { id: 't2', user_id: ME, status: 'EXPIRED' },
    ];
    const res = await requestDeletion();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await json(res);
    expect(body).toMatchObject({ ok: true, already_requested: false });
    expect(store.users?.[0]?.deletion_requested_at).toBe(body.deletion_requested_at);
    expect(store.user_notifications?.some((n) => n.title === 'Account Deletion Requested' && n.user_id === ME)).toBe(true);
    expect(store.security_audit_logs).toHaveLength(1);
    expect(store.security_audit_logs?.[0]).toMatchObject({ action: 'ACCOUNT_DELETION_REQUESTED', actor_user_id: ME, target_type: 'user' });

    const again = await json(await requestDeletion());
    expect(again).toMatchObject({ already_requested: true, deletion_requested_at: body.deletion_requested_at });
    expect(store.security_audit_logs).toHaveLength(1);
  });

  it('rejects bad bodies, CSRF, oversize and non-customers', async () => {
    expect((await requestDeletion({ confirm: false })).status).toBe(400);
    expect((await requestDeletion({ confirm: true, extra: 1 })).status).toBe(400);
    expect((await requestDeletion({ confirm: true }, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await requestDeletion({ confirm: true, pad: 'x'.repeat(3000) })).status).toBe(413);
    currentSession = sessionFor('SUPER_ADMIN');
    expect((await requestDeletion()).status).toBe(403);
  });
});

describe('DELETE /api/account/delete-request', () => {
  it('cancels a pending request with audit + notification', async () => {
    store.users = [{ id: ME, role: 'CUSTOMER', anonymized_at: null, deletion_requested_at: '2026-12-24T00:00:00.000Z' }];
    const res = await delDELETE(del());
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, deletion_requested_at: null });
    expect(store.users?.[0]?.deletion_requested_at).toBeNull();
    expect(store.security_audit_logs?.[0]?.action).toBe('ACCOUNT_DELETION_REQUEST_CANCELLED');
    expect(store.user_notifications?.some((n) => n.title === 'Account Deletion Request Cancelled')).toBe(true);
  });

  it('409s when nothing is pending', async () => {
    const res = await delDELETE(del());
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('NO_PENDING_DELETION_REQUEST');
  });

  it('rejects CSRF and non-customers', async () => {
    expect((await delDELETE(del({ origin: 'https://evil.test' }))).status).toBe(403);
    currentSession = sessionFor('DELIVERY_PARTNER');
    expect((await delDELETE(del())).status).toBe(403);
  });
});
