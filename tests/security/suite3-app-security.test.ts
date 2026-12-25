/**
 * Security Suite 3 — application security (PRD-009, PRD-126, PRD-131, PRD-157–PRD-163, PRD-168, PRD-182).
 * Self-contained, in-process, zero DB dependency (Supabase admin client is faked).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  db: { session: null as Row | null, user: null as Row | null },
  writes: [] as { table: string; op: 'update' | 'insert'; row: unknown }[],
  /** Phase 3: seeded in-memory tables. Unseeded tables keep the legacy "empty result" behaviour. */
  tables: {} as Record<string, Record<string, unknown>[]>,
  rpcCalls: [] as string[],
  /** Phase 4: non-session table reads, storage uploads and an opt-in `users` list for multi-row lookups. */
  reads: [] as string[],
  uploads: [] as string[],
  uploadOpts: [] as unknown[],
  usersList: null as Record<string, unknown>[] | null,
  rpcError: null as string | null,
  cf: { mode: 'ctx' as 'ctx' | 'throw', env: {} as Record<string, string | undefined> },
  notFoundSentinel: new Error('NEXT_NOT_FOUND_SENTINEL'),
}));

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => {
    if (h.cf.mode === 'throw') throw new Error('no cloudflare context');
    return { env: h.cf.env };
  },
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw h.notFoundSentinel;
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name.endsWith('eg_session') ? { name, value: 'customer-token' } : undefined),
  }),
}));

vi.mock('@/server/supabase/adminClient', () => {
  type FakeResult = { data: unknown; error: { message: string } | null; count: number };
  class FakeQuery implements PromiseLike<FakeResult> {
    private cols: string[] | null = null;
    private op: 'select' | 'update' | 'insert' = 'select';
    private patch: Row | null = null;
    private head = false;
    private filters: ((r: Row) => boolean)[] = [];
    constructor(private readonly table: string) {
      if (table !== 'users' && table !== 'user_sessions') h.reads.push(table);
    }
    select(columns?: string, options?: { head?: boolean }) {
      this.cols = columns ? columns.split(',').map((c) => c.trim()) : null;
      if (options?.head) this.head = true;
      return this;
    }
    update(row: unknown) {
      h.writes.push({ table: this.table, op: 'update', row });
      this.op = 'update';
      this.patch = row as Row;
      return this;
    }
    insert(row: unknown) {
      h.writes.push({ table: this.table, op: 'insert', row });
      this.op = 'insert';
      this.patch = row as Row;
      return this;
    }
    eq(col?: string, val?: unknown) {
      if (col !== undefined) this.filters.push((r) => r[col] === val);
      return this;
    }
    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }
    is(col?: string, val?: unknown) {
      if (col !== undefined) this.filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
      return this;
    }
    in(col: string, vals: unknown[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }
    not(col: string, operator: string, val: unknown) {
      if (operator === 'is' && val === null) this.filters.push((r) => r[col] !== null && r[col] !== undefined);
      return this;
    }
    gt() {
      return this;
    }
    gte() {
      return this;
    }
    lt() {
      return this;
    }
    or() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    private row(): Row | null {
      const src = this.table === 'user_sessions' ? h.db.session : this.table === 'users' ? h.db.user : null;
      if (!src || !this.cols) return src;
      return Object.fromEntries(this.cols.filter((c) => c in src).map((c) => [c, src[c]]));
    }
    private seeded(): boolean {
      return this.table !== 'users' && this.table !== 'user_sessions' && this.table in h.tables;
    }
    private project(r: Row): Row {
      if (!this.cols || this.cols.includes('*')) return { ...r };
      return Object.fromEntries(this.cols.filter((c) => c in r).map((c) => [c, r[c]]));
    }
    private run(): FakeResult {
      const rows = h.tables[this.table] ?? [];
      let matched: Row[];
      if (this.op === 'insert') {
        const inserted: Row = { id: crypto.randomUUID(), ...(this.patch ?? {}) };
        rows.push(inserted);
        matched = [inserted];
      } else {
        matched = rows.filter((r) => this.filters.every((f) => f(r)));
        if (this.op === 'update') for (const r of matched) Object.assign(r, this.patch);
      }
      return { data: this.head ? null : matched.map((r) => this.project(r)), error: null, count: matched.length };
    }
    maybeSingle() {
      if (!this.seeded()) return Promise.resolve({ data: this.row(), error: null });
      const res = this.run();
      return Promise.resolve({ data: (res.data as Row[] | null)?.[0] ?? null, error: null });
    }
    single() {
      if (!this.seeded()) return Promise.resolve({ data: this.row(), error: null });
      const res = this.run();
      const first = (res.data as Row[] | null)?.[0] ?? null;
      return Promise.resolve({ data: first, error: first ? null : { message: 'no rows' } });
    }
    then<A = FakeResult, B = never>(
      onfulfilled?: ((v: FakeResult) => A | PromiseLike<A>) | null,
      onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
      let result: FakeResult = this.seeded() ? this.run() : { data: null, error: null, count: 0 };
      if (this.table === 'users' && h.usersList !== null && this.op === 'select') {
        const matched = h.usersList.filter((r) => this.filters.every((f) => f(r)));
        result = { data: matched.map((r) => this.project(r)), error: null, count: matched.length };
      }
      return Promise.resolve(result).then(onfulfilled, onrejected);
    }
  }
  return {
    getAdminClient: () => ({
      from: (table: string) => new FakeQuery(table),
      rpc: (name: string) => {
        h.rpcCalls.push(name);
        return Promise.resolve({ data: null, error: h.rpcError ? { message: h.rpcError } : null });
      },
      storage: {
        from: () => ({
          createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.test/${path}` }, error: null }),
          upload: async (path: string, _bytes?: unknown, opts?: unknown) => {
            h.uploads.push(path);
            h.uploadOpts.push(opts);
            return { data: { path }, error: null };
          },
        }),
      },
    }),
  };
});

import { evaluateMiddleware, middleware } from '@/middleware';
import AdminOrdersPage from '@/app/admin/orders/page';
import AdminDisputesPage from '@/app/admin/disputes/page';
import AdminCodShiftsPage from '@/app/admin/cod-shifts/page';
import AdminLayout from '@/app/admin/layout';
import AdminPage from '@/app/admin/page';
import DeliveryLayout from '@/app/delivery/layout';
import DeliveryPage from '@/app/delivery/page';
import { requireApiRole } from '@/server/auth/guards';
import type { AppRole } from '@/server/auth/sessions';
import { GET as p4ShiftsGET } from '@/app/api/delivery/shifts/route';
import { POST as p4DispatchPOST } from '@/app/api/delivery/orders/dispatch/route';
import { POST as p4PodPOST } from '@/app/api/delivery/orders/[id]/pod/route';
import { POST as p4CompletePOST } from '@/app/api/delivery/orders/[id]/complete/route';
import { POST as p4FailPOST } from '@/app/api/delivery/orders/[id]/fail/route';
import { GET as p4OrdersGET } from '@/app/api/admin/orders/route';
import { GET as p4PackingGET } from '@/app/api/admin/orders/packing-summary/route';
import { POST as p4AssignPOST } from '@/app/api/admin/orders/assign/route';
import { POST as p4ForceReassignPOST } from '@/app/api/admin/orders/force-reassign/route';
import { GET as p4ManualGET, POST as p4ManualPOST } from '@/app/api/admin/orders/manual/route';
import { POST as p4OosPOST } from '@/app/api/admin/orders/[id]/oos/route';
import { POST as p4CancelPOST } from '@/app/api/admin/orders/[id]/cancel/route';
import { GET as p4DisputesGET } from '@/app/api/admin/disputes/route';
import { POST as p4ResolvePOST } from '@/app/api/admin/disputes/[id]/resolve/route';
import { GET as p4WalletGET, POST as p4WalletPOST } from '@/app/api/admin/wallet/adjust/route';
import { GET as p4CodGET, POST as p4CodPOST } from '@/app/api/admin/cod-shifts/route';
import { GET as p4FilingGET } from '@/app/api/admin/orders/filing-summary/route';
import { GET as p4Gstr1GET } from '@/app/api/admin/orders/gstr1-export/route';
import { GET as p4ShiftSheetGET } from '@/app/api/admin/orders/shift-sheet/route';
import {
  adminCancelOrderSchema,
  adminOosSchema,
  bulkAssignOrdersSchema,
  deliveryCompleteSchema,
  deliveryDispatchSchema,
  deliveryFailSchema,
  forceReassignOrderSchema,
  manualOrderSchema,
  manualWalletAdjustSchema,
  resolveDisputeSchema,
  settleShiftCodSchema,
} from '@/shared/schemas/ops';
import { formatIstDate } from '@/shared/utils/istTime';
import { assertSafeMockOtpConfig } from '@/server/auth/otp.service';
import { BODY_CAPS, readBoundedBytes } from '@/server/http/request';
import { GET as meGET, PATCH as mePATCH } from '@/app/api/me/route';
import { SafeMarkdown } from '@/components/storefront/SafeMarkdown';
import { GET as addressesGET, POST as addressesPOST } from '@/app/api/addresses/route';
import { DELETE as addressDELETE, PATCH as addressPATCH } from '@/app/api/addresses/[id]/route';
import { POST as quotePOST } from '@/app/api/cart/quote/route';
import { POST as checkoutPOST } from '@/app/api/checkout/one-time/route';
import { POST as stubConfirmPOST } from '@/app/api/checkout/one-time/stub-confirm/route';
import { GET as walletGET } from '@/app/api/wallet/route';
import { POST as topupPOST } from '@/app/api/wallet/topup/route';
import { GET as subsGET, POST as subsPOST } from '@/app/api/subscriptions/route';
import { PATCH as subPATCH } from '@/app/api/subscriptions/[id]/route';
import { PUT as subAddressPUT } from '@/app/api/subscriptions/address/route';
import { PUT as ledgerPUT } from '@/app/api/subscriptions/ledger/route';
import { GET as ordersGET } from '@/app/api/orders/route';
import { GET as billGET } from '@/app/api/orders/[id]/bill/route';
import { GET as podGET } from '@/app/api/orders/[id]/pod/route';
import { GET as notificationsGET, POST as notificationsPOST } from '@/app/api/notifications/route';
import { DELETE as deleteRequestDELETE, POST as deleteRequestPOST } from '@/app/api/account/delete-request/route';

const ORIGIN = 'https://eggscellent.test';
const SESSION_COOKIE = '__Host-eg_session=customer-token';
const originalEnv = { ...process.env };

function validSessionRow(): Row {
  const now = Date.now();
  return {
    id: 's1',
    user_id: 'u1',
    last_seen_at: new Date(now).toISOString(),
    expires_at: new Date(now + 3_600_000).toISOString(),
    revoked_at: null,
  };
}

function userRow(overrides: Row = {}): Row {
  return {
    id: 'u1',
    role: 'CUSTOMER',
    phone: '+919876543210',
    full_name: 'Test',
    is_active: true,
    anonymized_at: null,
    cod_blocked: false,
    subscription_address_id: null,
    terms_accepted_at: null,
    policy_version_accepted: null,
    marketing_whatsapp_opt_in: false,
    deletion_requested_at: null,
    pin_encrypted: 'v1:iv:ciphertext',
    pin_failed_attempts: 2,
    ...overrides,
  };
}

function mreq(path: string, cookie?: string): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : undefined });
}

function patchMe(body: unknown, headers: Record<string, string> = { origin: ORIGIN, cookie: SESSION_COOKIE }): Request {
  return new Request(`${ORIGIN}/api/me`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function chunkedStream(totalBytes: number, chunkBytes = 64 * 1024): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunkBytes, totalBytes - sent);
      controller.enqueue(new Uint8Array(size).fill(0x61));
      sent += size;
    },
  });
}

function chunkedRequest(url: string, headers: Record<string, string>): Request {
  return new Request(url, {
    method: 'POST',
    headers,
    body: chunkedStream(2 * 1024 * 1024),
    duplex: 'half',
  } as RequestInit);
}

const isPass = (r: Response): boolean => r.headers.get('x-middleware-next') === '1';

async function errorOf(promise: Promise<unknown>): Promise<{ status: number; code: string; headers?: HeadersInit }> {
  try {
    await promise;
  } catch (err) {
    return err as { status: number; code: string; headers?: HeadersInit };
  }
  throw new Error('expected promise to reject');
}

beforeEach(() => {
  process.env.APP_ORIGIN = ORIGIN;
  process.env.APP_ENV = 'production';
  h.db.session = validSessionRow();
  h.db.user = userRow();
  h.writes.length = 0;
  h.tables = {};
  h.rpcCalls.length = 0;
  h.rpcError = null;
  h.reads.length = 0;
  h.uploads.length = 0;
  h.uploadOpts.length = 0;
  h.usersList = null;
  h.cf.mode = 'ctx';
  h.cf.env = { MAINTENANCE_MODE: 'OFF', APP_ENV: 'production' };
});

afterEach(() => {
  process.env = { ...originalEnv };
});

// ---------------------------------------------------------------- 1. Stealth 404

describe('Stealth 404 on /admin and /delivery', () => {
  const PORTAL = ['/admin', '/admin/orders', '/delivery', '/delivery/shifts'];

  describe.each(['ctx', 'throw'] as const)('middleware (cloudflare context: %s)', (mode) => {
    beforeEach(() => {
      h.cf.mode = mode;
      process.env.MAINTENANCE_MODE = 'OFF';
    });

    it.each(PORTAL)('returns a bare 404 for unauthenticated %s', async (path) => {
      const res = await middleware(mreq(path));
      expect(res.status).toBe(404);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
      const body = (await res.text()).toLowerCase();
      for (const hint of ['login', 'sign in', 'signin', 'admin', 'delivery', 'portal', 'forbidden', 'unauthor']) {
        expect(body).not.toContain(hint);
      }
    });
  });

  it('server components call notFound() for a CUSTOMER session (parallel-render guard)', async () => {
    const children = createElement('div');
    await expect(AdminLayout({ children })).rejects.toBe(h.notFoundSentinel);
    await expect(AdminPage()).rejects.toBe(h.notFoundSentinel);
    await expect(DeliveryLayout({ children })).rejects.toBe(h.notFoundSentinel);
    await expect(DeliveryPage()).rejects.toBe(h.notFoundSentinel);
  });
});

// ---------------------------------------------------------------- 2. Pre-PIN staff

describe('Pre-PIN staff blocked from protected APIs', () => {
  it.each([
    ['production', '__Host-eg_pin_gate'],
    ['development', 'eg_pin_gate'],
  ])('APP_ENV=%s with only %s throws 401 UNAUTHENTICATED', async (appEnv, cookieName) => {
    process.env.APP_ENV = appEnv;
    const req = new Request(`${ORIGIN}/api/admin/anything`, { headers: { cookie: `${cookieName}=gate-token` } });
    for (const roles of [['DELIVERY_PARTNER'], ['OPERATIONS_STAFF', 'SUPER_ADMIN']] as const) {
      const err = await errorOf(requireApiRole(req, roles));
      expect(err.status).toBe(401);
      expect(err.code).toBe('UNAUTHENTICATED');
    }
  });
});

// ---------------------------------------------------------------- 3. CSRF

describe('CSRF Origin/Referer guard on PATCH /api/me', () => {
  const cases: [string, Record<string, string>][] = [
    ['missing Origin and Referer', { cookie: SESSION_COOKIE }],
    ['forged Origin', { cookie: SESSION_COOKIE, origin: 'https://evil.example' }],
    ['Origin: null', { cookie: SESSION_COOKIE, origin: 'null' }],
    [
      'forged Origin with matching Referer',
      { cookie: SESSION_COOKIE, origin: 'https://evil.example', referer: `${ORIGIN}/account` },
    ],
  ];

  it.each(cases)('rejects %s', async (_label, headers) => {
    const res = await mePATCH(patchMe({ full_name: 'Test' }, headers));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('ORIGIN_MISMATCH');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(h.writes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 4. Chunked body cap

describe('Streaming chunked 2 MB body cap', () => {
  it('readBoundedBytes aborts a chunked stream with 413 PAYLOAD_TOO_LARGE (32 KB cap)', async () => {
    const req = chunkedRequest(`${ORIGIN}/api/x`, { 'content-type': 'application/json' });
    expect(req.headers.get('content-length')).toBeNull();
    const err = await errorOf(readBoundedBytes(req, BODY_CAPS.JSON_DEFAULT));
    expect(err.status).toBe(413);
    expect(err.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('PATCH /api/me aborts a chunked stream with 413 PAYLOAD_TOO_LARGE (2 KB cap)', async () => {
    const req = chunkedRequest(`${ORIGIN}/api/me`, {
      'content-type': 'application/json',
      origin: ORIGIN,
      cookie: SESSION_COOKIE,
    });
    const patchReq = new Request(req.url, { method: 'PATCH', headers: req.headers, body: req.body, duplex: 'half' } as RequestInit);
    expect(patchReq.headers.get('content-length')).toBeNull();
    const res = await mePATCH(patchReq);
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(h.writes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 5. Mass assignment / GET /api/me

describe('/api/me mass assignment and exposure', () => {
  it.each([[{ full_name: 'Test', role: 'SUPER_ADMIN' }], [{ cod_blocked: false }]])(
    'PATCH %j returns 400 VALIDATION_ERROR and never updates',
    async (body) => {
      const res = await mePATCH(patchMe(body));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
      expect(h.writes.filter((w) => w.table === 'users')).toHaveLength(0);
    },
  );

  it('authenticated GET returns the envelope with no-store and never exposes PIN fields', async () => {
    const res = await meGET(new Request(`${ORIGIN}/api/me`, { headers: { cookie: SESSION_COOKIE } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const text = await res.text();
    const json = JSON.parse(text) as Record<string, unknown>;
    expect(json.authenticated).toBe(true);
    expect(Object.keys(json).sort()).toEqual(['authenticated', 'unread_notifications', 'user', 'wallet_summary']);
    expect(text).not.toContain('pin_encrypted');
    expect(text).not.toContain('pin_failed_attempts');
  });
});

// ---------------------------------------------------------------- 6. Deactivated staff

describe('Deactivated / revoked sessions are rejected and cookie cleared', () => {
  const variants: [string, () => void][] = [
    ['users.is_active=false', () => (h.db.user = userRow({ is_active: false, role: 'OPERATIONS_STAFF' }))],
    [
      'user_sessions.revoked_at set',
      () => (h.db.session = { ...validSessionRow(), revoked_at: new Date().toISOString() }),
    ],
  ];

  it.each(variants)('requireApiRole rejects when %s with Max-Age=0', async (_label, arrange) => {
    arrange();
    const req = new Request(`${ORIGIN}/api/admin/x`, { headers: { cookie: SESSION_COOKIE } });
    const err = await errorOf(requireApiRole(req, ['OPERATIONS_STAFF', 'SUPER_ADMIN']));
    expect(err.status).toBe(401);
    expect(err.code).toBe('UNAUTHENTICATED');
    expect(new Headers(err.headers).get('set-cookie')).toContain('Max-Age=0');
  });

  it.each(variants)('GET /api/me returns authenticated:false with Max-Age=0 when %s', async (_label, arrange) => {
    arrange();
    const res = await meGET(new Request(`${ORIGIN}/api/me`, { headers: { cookie: SESSION_COOKIE } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ authenticated: false });
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

// ---------------------------------------------------------------- 7. SafeMarkdown

describe('SafeMarkdown XSS & protocol neutralization', () => {
  it('strips raw HTML and javascript: links while keeping https anchors', () => {
    const source =
      '<script>alert(1)</script><img src=x onerror=alert(1)><svg onload=alert(1)> [bad](javascript:alert(1)) [ok](https://eggscellent.in)';
    const html = renderToStaticMarkup(createElement(SafeMarkdown, { content: source }));
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onload');
    expect(html.toLowerCase()).not.toContain('javascript:');
    expect(html).toMatch(/<a [^>]*href="https:\/\/eggscellent\.in\/?"[^>]*>/);
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

// ---------------------------------------------------------------- 8. Mock-OTP kill switch

describe('Production mock-OTP kill switch', () => {
  it.each(['production', 'staging', undefined])('throws when ENABLE_MOCK_OTP=true and APP_ENV=%s', (appEnv) => {
    process.env.ENABLE_MOCK_OTP = 'true';
    if (appEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = appEnv;
    expect(() => assertSafeMockOtpConfig()).toThrow();
  });

  it('passes only when APP_ENV=development', () => {
    process.env.ENABLE_MOCK_OTP = 'true';
    process.env.APP_ENV = 'development';
    expect(() => assertSafeMockOtpConfig()).not.toThrow();
  });
});

// ---------------------------------------------------------------- 9. MAINTENANCE_MODE matrix

describe('3-state MAINTENANCE_MODE matrix via real middleware()', () => {
  const PATHS = [
    '/',
    '/admin',
    '/delivery',
    '/api/catalog',
    '/api/auth/otp/request',
    '/api/webhooks/pg',
    '/api/webhooks/whatsapp',
    '/api/auth/logout',
  ];
  const STOREFRONT_ALLOWED = new Set(['/admin', '/delivery', '/api/webhooks/pg', '/api/webhooks/whatsapp', '/api/auth/logout']);

  describe.each(['ctx', 'throw'] as const)('cloudflare context: %s', (mode) => {
    const setMode = (m: string) => {
      h.cf.mode = mode;
      h.cf.env = { MAINTENANCE_MODE: m, APP_ENV: 'production' };
      process.env.MAINTENANCE_MODE = m;
    };

    it.each(PATHS)('STOREFRONT on %s', async (path) => {
      setMode('STOREFRONT');
      const res = await middleware(mreq(path, SESSION_COOKIE));
      if (STOREFRONT_ALLOWED.has(path)) {
        expect(isPass(res)).toBe(true);
      } else {
        expect(res.status).toBe(503);
        expect(res.headers.get('retry-after')).toBe('300');
      }
    });

    it.each(PATHS)('FULL on %s', async (path) => {
      setMode('FULL');
      const res = await middleware(mreq(path, SESSION_COOKIE));
      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      if (path.startsWith('/api')) {
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('MAINTENANCE_MODE');
      }
    });

    it('OFF passes public paths', async () => {
      setMode('OFF');
      for (const path of ['/', '/api/catalog']) expect(isPass(await middleware(mreq(path)))).toBe(true);
    });
  });
});

// ---------------------------------------------------------------- 10. Static perimeter

describe('Static perimeter & hygiene invariants', () => {
  const root = resolve(process.cwd());
  const srcDir = join(root, 'src');

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else out.push(full);
    }
    return out;
  }

  const files = walk(srcDir).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs|css|json)$/.test(f));
  const contents = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
  const offenders = (needle: RegExp): string[] =>
    [...contents].filter(([, text]) => needle.test(text)).map(([f]) => f.slice(root.length + 1));

  it('scans a non-trivial source tree', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('never references NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY', () => {
    expect(offenders(/NEXT_PUBLIC_SUPABASE_(URL|ANON_KEY)/)).toEqual([]);
  });

  it('never uses dangerouslySetInnerHTML', () => {
    expect(offenders(/dangerouslySetInnerHTML/)).toEqual([]);
  });

  it.each([
    'src/app/(storefront)/layout.tsx',
    'src/app/(storefront)/page.tsx',
    'src/app/(storefront)/products/[slug]/page.tsx',
    'src/app/(storefront)/policies/[slug]/page.tsx',
    'src/app/(storefront)/login/page.tsx',
  ])('public SSR page %s is session-independent (no cookies()/headers())', (rel) => {
    const full = join(root, rel);
    expect(existsSync(full)).toBe(true);
    const text = readFileSync(full, 'utf8');
    expect(text).not.toMatch(/from\s+['"]next\/headers['"]/);
    expect(text).not.toMatch(/\b(cookies|headers)\s*\(/);
  });

  it('prototype leftover public/manus-routes.json is gone', () => {
    expect(existsSync(join(root, 'public', 'manus-routes.json'))).toBe(false);
  });
});

// ================================================================ PHASE 3 (M3.10)
// Real Phase 3 Route Handlers against the in-memory fake admin client (zero DB / network).

type Handler = (req: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const ID = {
  addrA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  addrB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  orderA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  orderB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  subA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  subB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
  notifA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  notifB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
  profile: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  variant: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  slot: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
} as const;

const INVOICE_B = 'EG/26-27/00042';
const POD_B = '2026-12-01/order-b-secret-pod';

const sessionCookieFor = (): string =>
  process.env.APP_ENV === 'development' ? 'eg_session=customer-token' : SESSION_COOKIE;

interface ReqOptions {
  origin?: string | null;
  cookie?: string | null;
  contentType?: boolean;
}

function jreq(method: string, path: string, body?: unknown, options: ReqOptions = {}): Request {
  const headers: Record<string, string> = {};
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  const cookie = options.cookie === undefined ? sessionCookieFor() : options.cookie;
  if (origin !== null) headers.origin = origin;
  if (cookie !== null) headers.cookie = cookie;
  if (body !== undefined && options.contentType !== false) headers['content-type'] = 'application/json';
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function streamReq(method: string, path: string, cap: number): Request {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: sessionCookieFor() },
    body: chunkedStream(cap + 1, 512),
    duplex: 'half',
  } as RequestInit);
}

const ctxFor = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

async function errorCodeOf(res: Response): Promise<string | undefined> {
  return ((await res.clone().json()) as { error?: { code?: string } }).error?.code;
}

const BODIES = {
  address: { tag: 'Home', recipient_name: 'Asha', flat_floor: '4B', building_street: 'MG Road', pincode: '500001', lat: 17.4, lng: 78.4 },
  quote: { items: [{ variant_id: ID.variant, quantity: 1 }], address_id: ID.addrA, slot_id: ID.slot, delivery_date: '2030-01-01' },
  checkout: {
    items: [{ variant_id: ID.variant, quantity: 1 }],
    address_id: ID.addrA,
    slot_id: ID.slot,
    delivery_date: '2030-01-01',
    handover_mode: 'DOORSTEP_DROP',
    payment_mode: 'WALLET',
    expected_total_paise: 1000,
    idempotency_key: 'idem-key-0001',
  },
  topup: { amount_paise: 10000, idempotency_key: 'idem-key-0001' },
  subscription: {
    variant_id: ID.variant,
    frequency: 'DAILY',
    quantity: 1,
    handover_mode: 'DOORSTEP_DROP',
    start_date: '2030-01-01',
    address_id: ID.addrA,
  },
  deleteRequest: { confirm: true },
} as const;

function seedTwoCustomers(): void {
  const order = (id: string, userId: string, invoice: string, pod: string): Row => ({
    id,
    user_id: userId,
    status: 'DELIVERED',
    order_number: `EG-26A${id.slice(0, 4).toUpperCase().replace(/[01OILU]/g, '2')}`,
    invoice_number: invoice,
    store_legal_profile_id: ID.profile,
    pod_storage_path: pod,
    pod_purged_at: null,
    pod_uploaded_at: '2026-12-01T10:00:00.000Z',
    pod_source: 'CAMERA',
    payment_mode: 'ONLINE_PG',
    payment_status: 'PAID',
    handover_mode: 'DOORSTEP_DROP',
    delivery_date: '2026-12-01',
    delivered_at: '2026-12-01T10:00:00.000Z',
    address_snapshot: { city: 'Hyderabad', pincode: '500001', state: 'Telangana', state_code: '36' },
    subtotal_paise: 1000,
    delivery_fee_paise: 0,
    exempt_total_paise: 1000,
    taxable_total_paise: 0,
    cgst_total_paise: 0,
    sgst_total_paise: 0,
    total_amount_paise: 1000,
  });
  const address = (id: string, userId: string): Row => ({
    id,
    user_id: userId,
    tag: 'Home',
    is_deleted: false,
    is_default: true,
    is_serviceable: true,
    distance_km: 2,
  });
  h.tables = {
    addresses: [address(ID.addrA, 'u1'), address(ID.addrB, 'u2')],
    orders: [order(ID.orderA, 'u1', 'EG/26-27/00041', '2026-12-01/order-a-pod'), order(ID.orderB, 'u2', INVOICE_B, POD_B)],
    subscriptions: [
      { id: ID.subA, user_id: 'u1', status: 'ACTIVE' },
      { id: ID.subB, user_id: 'u2', status: 'ACTIVE' },
    ],
    user_notifications: [
      { id: ID.notifA, user_id: 'u1', is_read: false, title: 'A', body: 'A', link_url: null, created_at: '2026-12-01T00:00:00Z' },
      { id: ID.notifB, user_id: 'u2', is_read: false, title: 'B', body: 'B', link_url: null, created_at: '2026-12-01T00:00:00Z' },
    ],
    store_legal_profiles: [
      { id: ID.profile, legal_name: 'Sahasra', trade_name: 'Eggscellent', gstin: null, fssai_number: '123', address_text: 'Hyd', state_code: '36', effective_from: '2026-04-01' },
    ],
    order_items: [],
  };
}

const rowsOf = (table: string): Row[] => h.tables[table] ?? [];

// ---------------------------------------------------------------- P3.1 Cross-customer IDOR

describe('Phase 3 cross-customer IDOR isolation (PRD-160, PRD-182)', () => {
  beforeEach(() => {
    seedTwoCustomers();
  });

  const idorCases: [string, () => Promise<Response>, 'dev'?][] = [
    ['GET /api/orders/{orderB}/bill', () => billGET(jreq('GET', `/api/orders/${ID.orderB}/bill`), ctxFor(ID.orderB))],
    ['GET /api/orders/{orderB}/pod', () => podGET(jreq('GET', `/api/orders/${ID.orderB}/pod`), ctxFor(ID.orderB))],
    ['PATCH /api/addresses/{addrB}', () => addressPATCH(jreq('PATCH', `/api/addresses/${ID.addrB}`, { tag: 'Hacked' }), ctxFor(ID.addrB))],
    ['DELETE /api/addresses/{addrB}', () => addressDELETE(jreq('DELETE', `/api/addresses/${ID.addrB}`), ctxFor(ID.addrB))],
    ['PATCH /api/subscriptions/{subB}', () => subPATCH(jreq('PATCH', `/api/subscriptions/${ID.subB}`, { action: 'PAUSE' }), ctxFor(ID.subB))],
    ['PUT /api/subscriptions/address {addrB}', () => subAddressPUT(jreq('PUT', '/api/subscriptions/address', { address_id: ID.addrB }))],
    [
      'PUT /api/subscriptions/ledger {subB}',
      () => ledgerPUT(jreq('PUT', '/api/subscriptions/ledger', { delivery_date: '2030-01-01', override_type: 'SKIP', subscription_id: ID.subB })),
    ],
    ['POST /api/cart/quote {addrB}', () => quotePOST(jreq('POST', '/api/cart/quote', { ...BODIES.quote, address_id: ID.addrB }))],
    ['POST /api/checkout/one-time {addrB}', () => checkoutPOST(jreq('POST', '/api/checkout/one-time', { ...BODIES.checkout, address_id: ID.addrB }))],
    [
      'POST /api/checkout/one-time/stub-confirm {orderB}',
      () => stubConfirmPOST(jreq('POST', '/api/checkout/one-time/stub-confirm', { order_id: ID.orderB })),
      'dev',
    ],
  ];

  it.each(idorCases)('Customer A -> %s returns 404 NOT_FOUND with no leak, write or RPC', async (_label, call, env) => {
    if (env === 'dev') process.env.APP_ENV = 'development';
    const res = await call();
    expect(res.status).toBe(404);
    expect(await errorCodeOf(res)).toBe('NOT_FOUND');
    const text = await res.text();
    for (const secret of [INVOICE_B, POD_B, ID.orderB]) expect(text).not.toContain(secret);
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
    expect(rowsOf('addresses').find((r) => r.id === ID.addrB)?.is_deleted).toBe(false);
    expect(rowsOf('addresses').find((r) => r.id === ID.addrB)?.tag).toBe('Home');
  });

  it("POST /api/notifications cannot flip Customer B's notification (updated_count 0)", async () => {
    const res = await notificationsPOST(jreq('POST', '/api/notifications', { notification_ids: [ID.notifB] }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { updated_count: number };
    expect(json.updated_count).toBe(0);
    expect(rowsOf('user_notifications').find((r) => r.id === ID.notifB)?.is_read).toBe(false);
    expect(rowsOf('user_notifications').find((r) => r.id === ID.notifA)?.is_read).toBe(false);
  });

  it('positive controls: Customer A reaches their own bill, POD and notification', async () => {
    const bill = await billGET(jreq('GET', `/api/orders/${ID.orderA}/bill`), ctxFor(ID.orderA));
    expect(bill.status).toBe(200);
    expect(((await bill.json()) as { bill: { invoice_number: string } }).bill.invoice_number).toBe('EG/26-27/00041');

    const pod = await podGET(jreq('GET', `/api/orders/${ID.orderA}/pod`), ctxFor(ID.orderA));
    expect(pod.status).toBe(200);
    expect(((await pod.json()) as { signed_url: string }).signed_url).toContain('order-a-pod');

    const note = await notificationsPOST(jreq('POST', '/api/notifications', { notification_ids: [ID.notifA] }));
    expect(((await note.json()) as { updated_count: number }).updated_count).toBe(1);
    expect(rowsOf('user_notifications').find((r) => r.id === ID.notifA)?.is_read).toBe(true);
    expect(rowsOf('user_notifications').find((r) => r.id === ID.notifB)?.is_read).toBe(false);
  });
});

// ---------------------------------------------------------------- P3.2 Pending-deletion freeze

describe('Phase 3 pending-deletion account freeze (PRD-036, PRD-110)', () => {
  beforeEach(() => {
    seedTwoCustomers();
    h.db.user = userRow({ deletion_requested_at: '2026-12-20T00:00:00.000Z', anonymized_at: null });
  });

  const frozen: [string, () => Promise<Response>][] = [
    ['POST /api/checkout/one-time', () => checkoutPOST(jreq('POST', '/api/checkout/one-time', BODIES.checkout))],
    [
      'PUT /api/subscriptions/ledger (ONE_TIME_ADDON)',
      () =>
        ledgerPUT(
          jreq('PUT', '/api/subscriptions/ledger', {
            delivery_date: '2030-01-01',
            override_type: 'ONE_TIME_ADDON',
            variant_id: ID.variant,
            quantity: 1,
          }),
        ),
    ],
  ];

  it.each(frozen)('%s returns 409 ACCOUNT_DELETION_PENDING and mutates nothing', async (_label, call) => {
    const res = await call();
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('ACCOUNT_DELETION_PENDING');
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });
});

describe('Phase 3 pending-deletion RPC error contract (PRD-036, PRD-110)', () => {
  beforeEach(() => {
    seedTwoCustomers();
    h.rpcError = null;
  });
  afterEach(() => {
    h.rpcError = null;
  });

  it('PATCH /api/subscriptions/[id] RESUME maps RPC ACCOUNT_DELETION_PENDING to 409', async () => {
    h.rpcError = 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before resuming';
    const res = await subPATCH(jreq('PATCH', `/api/subscriptions/${ID.subA}`, { action: 'RESUME' }), ctxFor(ID.subA));
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('ACCOUNT_DELETION_PENDING');
    expect(h.rpcCalls).toContain('rpc_pause_or_cancel_subscription');
  });

  it.each([
    ['POST /api/subscriptions', 'rpc_create_subscription', () => subsPOST(jreq('POST', '/api/subscriptions', BODIES.subscription))],
    ['POST /api/wallet/topup', 'rpc_initiate_wallet_topup', () => topupPOST(jreq('POST', '/api/wallet/topup', BODIES.topup))],
  ] as [string, string, () => Promise<Response>][])(
    '%s maps atomic RPC ACCOUNT_DELETION_PENDING to 409 with zero writes',
    async (_label, rpcName, call) => {
      h.db.user = userRow({ deletion_requested_at: '2026-12-20T00:00:00.000Z', anonymized_at: null });
      h.rpcError = 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before proceeding';
      const res = await call();
      expect(res.status).toBe(409);
      expect(await errorCodeOf(res)).toBe('ACCOUNT_DELETION_PENDING');
      expect(h.rpcCalls).toEqual([rpcName]);
      expect(h.writes).toHaveLength(0);
    },
  );

  it('PUT /api/subscriptions/address maps RPC ACCOUNT_DELETION_PENDING to 409', async () => {
    h.rpcError = 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before updating address';
    const res = await subAddressPUT(jreq('PUT', '/api/subscriptions/address', { address_id: ID.addrA }));
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('ACCOUNT_DELETION_PENDING');
    expect(h.rpcCalls).toContain('rpc_update_subscription_address');
  });
});

describe('Phase 3 cross-customer list isolation (PRD-160, PRD-182)', () => {
  beforeEach(() => {
    seedTwoCustomers();
    const txn = (id: string, userId: string, amount: number): Row => ({
      id,
      user_id: userId,
      txn_type: 'TOPUP',
      amount_paise: amount,
      created_at: '2026-12-01T00:00:00.000Z',
    });
    h.tables.wallet_transactions = [
      txn('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', 'u1', 111100),
      txn('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', 'u2', 222200),
    ];
    h.tables.wallets = [
      { user_id: 'u1', available_balance_paise: 111100, locked_balance_paise: 0 },
      { user_id: 'u2', available_balance_paise: 222200, locked_balance_paise: 0 },
    ];
    h.tables.user_notifications = [
      { id: ID.notifA, user_id: 'u1', is_read: false, title: 'Title-A', body: 'A', link_url: null, created_at: '2026-12-01T00:00:00Z' },
      { id: ID.notifB, user_id: 'u2', is_read: false, title: 'Title-B-secret', body: 'B', link_url: null, created_at: '2026-12-01T00:00:00Z' },
    ];
  });

  it('GET /api/orders returns only Customer A rows', async () => {
    const res = await ordersGET(jreq('GET', '/api/orders'));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(ID.orderA);
    for (const secret of [ID.orderB, INVOICE_B, POD_B, 'order-b-secret']) expect(text).not.toContain(secret);
    const orderBNumber = rowsOf('orders').find((r) => r.id === ID.orderB)?.order_number;
    if (typeof orderBNumber === 'string') expect(text).not.toContain(orderBNumber);
  });

  it('GET /api/wallet returns only Customer A ledger rows and amounts', async () => {
    const res = await walletGET(jreq('GET', '/api/wallet'));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5');
    expect(text).not.toContain('222200');
  });

  it('GET /api/notifications returns only Customer A notifications', async () => {
    const res = await notificationsGET(jreq('GET', '/api/notifications'));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('Title-A');
    expect(text).not.toContain('Title-B-secret');
    expect(text).not.toContain(ID.notifB);
  });
});

// ---------------------------------------------------------------- P3.3 CSRF across Phase 3

describe('Phase 3 centralized CSRF Origin guard (PRD-161, PRD-182)', () => {
  interface CsrfRow {
    name: string;
    method: string;
    path: string;
    body?: unknown;
    handler: Handler;
    env?: 'development';
  }
  const rows: CsrfRow[] = [
    { name: 'POST /api/addresses', method: 'POST', path: '/api/addresses', body: BODIES.address, handler: addressesPOST },
    { name: 'PATCH /api/addresses/[id]', method: 'PATCH', path: `/api/addresses/${ID.addrA}`, body: { tag: 'X' }, handler: addressPATCH },
    { name: 'DELETE /api/addresses/[id]', method: 'DELETE', path: `/api/addresses/${ID.addrA}`, handler: addressDELETE },
    { name: 'POST /api/cart/quote', method: 'POST', path: '/api/cart/quote', body: BODIES.quote, handler: quotePOST },
    { name: 'POST /api/checkout/one-time', method: 'POST', path: '/api/checkout/one-time', body: BODIES.checkout, handler: checkoutPOST },
    {
      name: 'POST /api/checkout/one-time/stub-confirm',
      method: 'POST',
      path: '/api/checkout/one-time/stub-confirm',
      body: { order_id: ID.orderA },
      handler: stubConfirmPOST,
      env: 'development',
    },
    { name: 'POST /api/wallet/topup', method: 'POST', path: '/api/wallet/topup', body: BODIES.topup, handler: topupPOST },
    { name: 'POST /api/subscriptions', method: 'POST', path: '/api/subscriptions', body: BODIES.subscription, handler: subsPOST },
    { name: 'PATCH /api/subscriptions/[id]', method: 'PATCH', path: `/api/subscriptions/${ID.subA}`, body: { action: 'PAUSE' }, handler: subPATCH },
    { name: 'PUT /api/subscriptions/address', method: 'PUT', path: '/api/subscriptions/address', body: { address_id: ID.addrA }, handler: subAddressPUT },
    {
      name: 'PUT /api/subscriptions/ledger',
      method: 'PUT',
      path: '/api/subscriptions/ledger',
      body: { delivery_date: '2030-01-01', override_type: 'SKIP', subscription_id: ID.subA },
      handler: ledgerPUT,
    },
    { name: 'POST /api/notifications', method: 'POST', path: '/api/notifications', body: { mark_all: true }, handler: notificationsPOST },
    { name: 'POST /api/account/delete-request', method: 'POST', path: '/api/account/delete-request', body: BODIES.deleteRequest, handler: deleteRequestPOST },
    { name: 'DELETE /api/account/delete-request', method: 'DELETE', path: '/api/account/delete-request', handler: deleteRequestDELETE },
  ];
  const attacks: [string, string | null][] = [
    ['missing Origin and Referer', null],
    ['forged Origin', 'https://evil.example'],
  ];
  const matrix = rows.flatMap((row) => attacks.map(([label, origin]) => [row.name, label, row, origin] as const));

  beforeEach(() => {
    seedTwoCustomers();
  });

  it.each(matrix)('%s rejects %s with 403 ORIGIN_MISMATCH', async (_name, _label, row, origin) => {
    if (row.env) process.env.APP_ENV = row.env;
    const res = await row.handler(jreq(row.method, row.path, row.body, { origin }), ctxFor(ID.addrA));
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('ORIGIN_MISMATCH');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- P3.4 Streaming byte caps

describe('Phase 3 streaming request byte caps (PRD-161, PRD-182)', () => {
  const caps: [string, string, string, number, Handler, 'development'?][] = [
    ['POST /api/checkout/one-time/stub-confirm', 'POST', '/api/checkout/one-time/stub-confirm', 2048, stubConfirmPOST, 'development'],
    ['PUT /api/subscriptions/address', 'PUT', '/api/subscriptions/address', 2048, subAddressPUT],
    ['POST /api/account/delete-request', 'POST', '/api/account/delete-request', 2048, deleteRequestPOST],
    ['POST /api/addresses', 'POST', '/api/addresses', 4096, addressesPOST],
    ['PATCH /api/addresses/[id]', 'PATCH', `/api/addresses/${ID.addrA}`, 4096, addressPATCH],
    ['POST /api/wallet/topup', 'POST', '/api/wallet/topup', 4096, topupPOST],
    ['POST /api/subscriptions', 'POST', '/api/subscriptions', 4096, subsPOST],
    ['PATCH /api/subscriptions/[id]', 'PATCH', `/api/subscriptions/${ID.subA}`, 4096, subPATCH],
    ['PUT /api/subscriptions/ledger', 'PUT', '/api/subscriptions/ledger', 4096, ledgerPUT],
    ['POST /api/notifications', 'POST', '/api/notifications', 4096, notificationsPOST],
    ['POST /api/cart/quote', 'POST', '/api/cart/quote', 16384, quotePOST],
    ['POST /api/checkout/one-time', 'POST', '/api/checkout/one-time', 16384, checkoutPOST],
  ];

  beforeEach(() => {
    seedTwoCustomers();
  });

  it.each(caps)('%s aborts a chunked stream above its cap with 413 PAYLOAD_TOO_LARGE', async (_name, method, path, cap, handler, env) => {
    if (env) process.env.APP_ENV = env;
    const req = streamReq(method, path, cap);
    expect(req.headers.get('content-length')).toBeNull();
    const res = await handler(req, ctxFor(ID.addrA));
    expect(res.status).toBe(413);
    expect(await errorCodeOf(res)).toBe('PAYLOAD_TOO_LARGE');
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('a body exactly at the cap is not rejected as too large', async () => {
    const req = new Request(`${ORIGIN}/api/checkout/one-time/stub-confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: '' },
      body: 'x'.repeat(2048),
    });
    process.env.APP_ENV = 'development';
    const res = await stubConfirmPOST(req);
    expect(res.status).not.toBe(413);
  });
});

// ---------------------------------------------------------------- P3.5 RBAC / mass assignment / stub kill-switch

describe('Phase 3 RBAC, mass assignment and production stub kill-switch (PRD-008, PRD-150, PRD-161, PRD-182)', () => {
  beforeEach(() => {
    seedTwoCustomers();
  });

  const customerOnly: [string, (role: string) => Promise<Response>][] = [
    ['GET /api/addresses', () => addressesGET(jreq('GET', '/api/addresses'))],
    ['POST /api/checkout/one-time', () => checkoutPOST(jreq('POST', '/api/checkout/one-time', BODIES.checkout))],
    ['GET /api/wallet', () => walletGET(jreq('GET', '/api/wallet'))],
    ['POST /api/wallet/topup', () => topupPOST(jreq('POST', '/api/wallet/topup', BODIES.topup))],
    ['GET /api/subscriptions', () => subsGET(jreq('GET', '/api/subscriptions'))],
    ['GET /api/orders', () => ordersGET(jreq('GET', '/api/orders'))],
    ['GET /api/notifications', () => notificationsGET(jreq('GET', '/api/notifications'))],
    ['POST /api/account/delete-request', () => deleteRequestPOST(jreq('POST', '/api/account/delete-request', BODIES.deleteRequest))],
  ];
  const roles = ['DELIVERY_PARTNER', 'OPERATIONS_STAFF', 'SUPER_ADMIN'] as const;
  const roleMatrix = customerOnly.flatMap(([name, call]) => roles.map((role) => [name, role, call] as const));

  it.each(roleMatrix)('%s returns 403 FORBIDDEN for %s', async (_name, role, call) => {
    h.db.user = userRow({ role });
    const res = await call(role);
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('FORBIDDEN');
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it.each([
    ['bill', billGET],
    ['pod', podGET],
  ] as const)('DELIVERY_PARTNER gets 403 on GET /api/orders/[id]/%s', async (kind, handler) => {
    h.db.user = userRow({ role: 'DELIVERY_PARTNER' });
    const res = await handler(jreq('GET', `/api/orders/${ID.orderA}/${kind}`), ctxFor(ID.orderA));
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('FORBIDDEN');
  });

  it.each(['production', undefined, 'prod'])('stub-confirm returns 404 when APP_ENV=%s even without session or Origin', async (env) => {
    if (env === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = env;
    const bare = new Request(`${ORIGIN}/api/checkout/one-time/stub-confirm`, { method: 'POST' });
    const res = await stubConfirmPOST(bare);
    expect(res.status).toBe(404);
    expect(await errorCodeOf(res)).toBe('NOT_FOUND');
    const withSession = await stubConfirmPOST(jreq('POST', '/api/checkout/one-time/stub-confirm', { order_id: ID.orderA }));
    expect(withSession.status).toBe(404);
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });

  const forbiddenKeys = [
    ['user_id', 'u2'],
    ['role', 'SUPER_ADMIN'],
    ['is_serviceable', true],
    ['distance_km', 0.1],
    ['status', 'DELIVERED'],
  ] as const;
  const massRoutes: [string, string, string, Record<string, unknown>, Handler][] = [
    ['POST /api/addresses', 'POST', '/api/addresses', BODIES.address, addressesPOST],
    ['POST /api/checkout/one-time', 'POST', '/api/checkout/one-time', BODIES.checkout, checkoutPOST],
    ['POST /api/wallet/topup', 'POST', '/api/wallet/topup', BODIES.topup, topupPOST],
    ['POST /api/subscriptions', 'POST', '/api/subscriptions', BODIES.subscription, subsPOST],
    ['POST /api/account/delete-request', 'POST', '/api/account/delete-request', BODIES.deleteRequest, deleteRequestPOST],
  ];
  const massMatrix = massRoutes.flatMap(([name, method, path, base, handler]) =>
    forbiddenKeys.map(([key, value]) => [name, key, method, path, base, value, handler] as const),
  );

  it.each(massMatrix)('%s rejects injected "%s" with 400 VALIDATION_ERROR', async (_name, key, method, path, base, value, handler) => {
    const res = await handler(jreq(method, path, { ...base, [key]: value }), ctxFor(ID.addrA));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string; details?: { issues?: { code: string }[] } } };
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.details?.issues?.some((i) => i.code === 'unrecognized_keys')).toBe(true);
    expect(h.writes).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- P3.6 Static server/client boundaries

describe('Phase 3 static src/ boundary invariants', () => {
  const root = resolve(process.cwd());
  const srcDir = join(root, 'src');
  const rel = (f: string): string => f.slice(root.length + 1).replace(/\\/g, '/');

  function walkSrc(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walkSrc(full, out);
      else if (/\.(ts|tsx)$/.test(name)) out.push(full);
    }
    return out;
  }

  function firstCodeLine(text: string): string {
    let t = text.replace(/^\uFEFF/, '');
    for (;;) {
      t = t.trimStart();
      if (t.startsWith('//')) {
        const i = t.indexOf('\n');
        t = i < 0 ? '' : t.slice(i + 1);
      } else if (t.startsWith('/*')) {
        const i = t.indexOf('*/');
        t = i < 0 ? '' : t.slice(i + 2);
      } else break;
    }
    return (t.split('\n')[0] ?? '').trim();
  }

  const files = walkSrc(srcDir);
  const texts = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));

  it('every .ts file under src/server/ starts with import \'server-only\'', () => {
    const serverFiles = files.filter((f) => rel(f).startsWith('src/server/') && f.endsWith('.ts'));
    expect(serverFiles.length).toBeGreaterThan(10);
    const offenders = serverFiles
      .filter((f) => !/^import\s+['"]server-only['"];?$/.test(firstCodeLine(texts.get(f) ?? '')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("no 'use client' file value-imports @/server/*, server-only or @supabase/*", () => {
    const clientFiles = files.filter((f) => /^['"]use client['"];?$/.test(firstCodeLine(texts.get(f) ?? '')));
    expect(clientFiles.length).toBeGreaterThan(5);

    const importRe = /\b(?:import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    const dynamicRe = /\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;
    const isServerSpec = (s: string): boolean => s.startsWith('@/server/') || /^(\.{1,2}\/)+(.*\/)?server\//.test(s);

    const offenders: string[] = [];
    for (const f of clientFiles) {
      const text = texts.get(f) ?? '';
      for (const m of text.matchAll(importRe)) {
        const typeOnly = Boolean(m[1]);
        const spec = m[2] ?? '';
        if (spec.startsWith('@supabase/') || spec === 'server-only') offenders.push(`${rel(f)} -> ${spec}`);
        else if (isServerSpec(spec) && !typeOnly) offenders.push(`${rel(f)} -> ${spec}`);
      }
      for (const m of text.matchAll(dynamicRe)) {
        const spec = m[1] ?? '';
        if (isServerSpec(spec) || spec.startsWith('@supabase/') || spec === 'server-only') offenders.push(`${rel(f)} -> ${spec} (dynamic)`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it.each([
    'src/app/(storefront)/layout.tsx',
    'src/app/(storefront)/page.tsx',
    'src/app/(storefront)/products/[slug]/page.tsx',
    'src/app/(storefront)/policies/[slug]/page.tsx',
    'src/app/(storefront)/login/page.tsx',
  ])('public SSR %s makes no session-bound calls (cookies/headers/session guards)', (relPath) => {
    const text = readFileSync(join(root, relPath), 'utf8');
    expect(text).not.toMatch(/\b(cookies|headers)\s*\(/);
    expect(text).not.toMatch(/from\s+['"]next\/headers['"]/);
    expect(text).not.toMatch(/@\/server\/auth\/(guards|sessions)/);
    expect(text).not.toMatch(/\b(getCurrentSession|requireRole|requireApiRole|getOptionalApiSession)\b/);
  });

  it('every Phase 3 customer API route handler exists and guards with requireApiRole', () => {
    const routes = [
      'addresses/route.ts',
      'addresses/[id]/route.ts',
      'cart/quote/route.ts',
      'checkout/one-time/route.ts',
      'checkout/one-time/stub-confirm/route.ts',
      'wallet/route.ts',
      'wallet/topup/route.ts',
      'subscriptions/route.ts',
      'subscriptions/[id]/route.ts',
      'subscriptions/address/route.ts',
      'subscriptions/ledger/route.ts',
      'orders/route.ts',
      'orders/[id]/bill/route.ts',
      'orders/[id]/pod/route.ts',
      'notifications/route.ts',
      'account/delete-request/route.ts',
    ];
    for (const r of routes) {
      const full = join(srcDir, 'app', 'api', r);
      expect(existsSync(full), r).toBe(true);
      expect(readFileSync(full, 'utf8'), r).toMatch(/requireApiRole\(/);
    }
  });
});

// ================================================================ PHASE 4 (M4.10)
// Delivery + Admin ops security gates (PRD-008, PRD-009, PRD-011, PRD-012, PRD-108, PRD-153, PRD-161, PRD-162, PRD-182).

const ORD = '11111111-1111-4111-8111-111111111111';
const ORD2 = '22222222-2222-4222-8222-222222222222';
const SLOT = '33333333-3333-4333-8333-333333333333';
const IDEM = 'idem-key-00000001';
const TODAY = formatIstDate();
const EVIL_ORIGIN = 'https://evil.example';
const NO_STORE = 'private, no-store';

type RouteCtx = { params: Promise<{ id: string }> };
type P4Handler = (request: Request, ctx: RouteCtx) => Promise<Response>;
interface P4Route {
  name: string;
  method: 'GET' | 'POST';
  path: string;
  handler: P4Handler;
  allowed: readonly AppRole[];
  schema?: { safeParse(v: unknown): { success: boolean } };
  body?: Row;
  multipart?: boolean;
  cap?: number;
}

const RIDER: readonly AppRole[] = ['DELIVERY_PARTNER'];
const OPS: readonly AppRole[] = ['OPERATIONS_STAFF', 'SUPER_ADMIN'];
const SUPER: readonly AppRole[] = ['SUPER_ADMIN'];

const MANUAL_BODY: Row = {
  phone: '+919876543210',
  flat_floor: 'A-101',
  building_street: 'Green Towers',
  pincode: '500001',
  lat: 17.4,
  lng: 78.4,
  items: [{ variant_id: ORD, quantity: 1 }],
  slot_id: SLOT,
  delivery_date: '2026-12-25',
  handover_mode: 'DOORSTEP_DROP',
  payment_mode: 'COD',
  idempotency_key: IDEM,
};

const P4_ROUTES: P4Route[] = [
  { name: 'GET /api/delivery/shifts', method: 'GET', path: '/api/delivery/shifts', handler: p4ShiftsGET, allowed: RIDER },
  {
    name: 'POST /api/delivery/orders/dispatch', method: 'POST', path: '/api/delivery/orders/dispatch', handler: p4DispatchPOST,
    allowed: RIDER, schema: deliveryDispatchSchema, body: { order_ids: [ORD] }, cap: 16 * 1024,
  },
  {
    name: 'POST /api/delivery/orders/[id]/pod', method: 'POST', path: `/api/delivery/orders/${ORD}/pod`, handler: p4PodPOST,
    allowed: RIDER, multipart: true, cap: 1024 * 1024,
  },
  {
    name: 'POST /api/delivery/orders/[id]/complete', method: 'POST', path: `/api/delivery/orders/${ORD}/complete`, handler: p4CompletePOST,
    allowed: RIDER, schema: deliveryCompleteSchema, body: { idempotency_key: IDEM },
  },
  {
    name: 'POST /api/delivery/orders/[id]/fail', method: 'POST', path: `/api/delivery/orders/${ORD}/fail`, handler: p4FailPOST,
    allowed: RIDER, schema: deliveryFailSchema, body: { fault: 'COMPANY', idempotency_key: IDEM },
  },
  { name: 'GET /api/admin/orders', method: 'GET', path: '/api/admin/orders', handler: p4OrdersGET, allowed: OPS },
  { name: 'GET /api/admin/orders/packing-summary', method: 'GET', path: '/api/admin/orders/packing-summary', handler: p4PackingGET, allowed: OPS },
  {
    name: 'POST /api/admin/orders/assign', method: 'POST', path: '/api/admin/orders/assign', handler: p4AssignPOST,
    allowed: OPS, schema: bulkAssignOrdersSchema, body: { partner_id: ORD2, assignments: [{ order_id: ORD }] },
  },
  {
    name: 'POST /api/admin/orders/force-reassign', method: 'POST', path: '/api/admin/orders/force-reassign', handler: p4ForceReassignPOST,
    allowed: OPS, schema: forceReassignOrderSchema,
    body: { partner_id: ORD2, order_id: ORD, expected_version: 1, force_reassign: true },
  },
  { name: 'GET /api/admin/orders/manual', method: 'GET', path: '/api/admin/orders/manual', handler: p4ManualGET, allowed: OPS },
  {
    name: 'POST /api/admin/orders/manual', method: 'POST', path: '/api/admin/orders/manual', handler: p4ManualPOST,
    allowed: OPS, schema: manualOrderSchema, body: MANUAL_BODY,
  },
  {
    name: 'POST /api/admin/orders/[id]/oos', method: 'POST', path: `/api/admin/orders/${ORD}/oos`, handler: p4OosPOST,
    allowed: SUPER, schema: adminOosSchema,
    body: { items: [{ variant_id: ORD2, oos_qty: 1 }], reason: 'Out of stock at hub', idempotency_key: IDEM, expected_version: 1 },
  },
  {
    name: 'POST /api/admin/orders/[id]/cancel', method: 'POST', path: `/api/admin/orders/${ORD}/cancel`, handler: p4CancelPOST,
    allowed: SUPER, schema: adminCancelOrderSchema, body: { reason: 'Customer asked', restore_stock: true, idempotency_key: IDEM, expected_version: 1 },
  },
  { name: 'GET /api/admin/disputes', method: 'GET', path: '/api/admin/disputes', handler: p4DisputesGET, allowed: SUPER },
  {
    name: 'POST /api/admin/disputes/[id]/resolve', method: 'POST', path: `/api/admin/disputes/${ORD}/resolve`, handler: p4ResolvePOST,
    allowed: SUPER, schema: resolveDisputeSchema, body: { deduction_paise: 0, note: 'No deduction', idempotency_key: IDEM },
  },
  { name: 'GET /api/admin/wallet/adjust', method: 'GET', path: '/api/admin/wallet/adjust', handler: p4WalletGET, allowed: SUPER },
  {
    name: 'POST /api/admin/wallet/adjust', method: 'POST', path: '/api/admin/wallet/adjust', handler: p4WalletPOST,
    allowed: SUPER, schema: manualWalletAdjustSchema,
    body: { user_id: ORD2, direction: 'CREDIT', amount_paise: 100, reason: 'Goodwill credit', idempotency_key: IDEM },
  },
  { name: 'GET /api/admin/cod-shifts', method: 'GET', path: '/api/admin/cod-shifts', handler: p4CodGET, allowed: OPS },
  {
    name: 'POST /api/admin/cod-shifts', method: 'POST', path: '/api/admin/cod-shifts', handler: p4CodPOST,
    allowed: OPS, schema: settleShiftCodSchema,
    body: { partner_id: ORD, shift_date: '2026-12-24', slot_id: SLOT, collected_paise: 0, status: 'RECONCILED', idempotency_key: IDEM },
  },
  { name: 'GET /api/admin/orders/filing-summary', method: 'GET', path: '/api/admin/orders/filing-summary', handler: p4FilingGET, allowed: SUPER },
  { name: 'GET /api/admin/orders/gstr1-export', method: 'GET', path: '/api/admin/orders/gstr1-export', handler: p4Gstr1GET, allowed: SUPER },
  { name: 'GET /api/admin/orders/shift-sheet', method: 'GET', path: '/api/admin/orders/shift-sheet', handler: p4ShiftSheetGET, allowed: OPS },
];

const P4_POSTS = P4_ROUTES.filter((r) => r.method === 'POST');
const P4_JSON_POSTS = P4_POSTS.filter((r) => !r.multipart);
const routeCases = (routes: P4Route[]) => routes.map((r) => [r.name, r] as const);
const isAdminRoute = (r: P4Route) => r.path.startsWith('/api/admin/');
const isDeliveryRoute = (r: P4Route) => r.path.startsWith('/api/delivery/');
const routeByName = (n: string): P4Route => P4_ROUTES.find((r) => r.name === n) as P4Route;

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

function setRole(role: AppRole): void {
  h.db.user = userRow({ role });
}

function podForm(file: Blob = new Blob([JPEG_BYTES], { type: 'image/jpeg' }), name = 'pod.jpg'): FormData {
  const form = new FormData();
  form.append('file', file, name);
  form.append('pod_source', 'CAMERA');
  return form;
}

interface CallOpts {
  cookie?: string | null;
  origin?: string | null;
  referer?: string;
  body?: BodyInit | null;
  contentType?: string;
  duplex?: boolean;
}

function buildReq(r: P4Route, o: CallOpts = {}): Request {
  const headers = new Headers();
  const cookie = o.cookie === undefined ? SESSION_COOKIE : o.cookie;
  if (cookie) headers.set('cookie', cookie);
  const origin = o.origin === undefined ? ORIGIN : o.origin;
  if (origin) headers.set('origin', origin);
  if (o.referer) headers.set('referer', o.referer);
  if (r.method === 'GET') return new Request(`${ORIGIN}${r.path}`, { method: 'GET', headers });
  let body: BodyInit | null;
  if (o.body !== undefined) {
    body = o.body;
    if (o.contentType) headers.set('content-type', o.contentType);
  } else if (r.multipart) {
    body = podForm();
  } else {
    body = JSON.stringify(r.body ?? {});
    headers.set('content-type', o.contentType ?? 'application/json');
  }
  return new Request(`${ORIGIN}${r.path}`, { method: 'POST', headers, body, ...(o.duplex ? { duplex: 'half' } : {}) } as RequestInit);
}

const callRoute = (r: P4Route, o: CallOpts = {}): Promise<Response> =>
  r.handler(buildReq(r, o), { params: Promise.resolve({ id: ORD }) });

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status);
  const json = (await res.json()) as { error: { code: string } };
  expect(json.error.code).toBe(code);
  expect(res.headers.get('cache-control')).toBe(NO_STORE);
}

function expectNoSideEffects(): void {
  expect(h.rpcCalls).toEqual([]);
  expect(h.writes).toEqual([]);
  expect(h.uploads).toEqual([]);
  expect(h.reads).toEqual([]);
}

// ---------------------------------------------------------------- P4.1 Stealth 404 & parallel-render guards

describe('Phase 4 — stealth 404 & parallel-render guards (PRD-009, PRD-182)', () => {
  const PATHS = ['/admin/orders', '/admin/disputes', '/admin/cod-shifts', '/delivery'];
  const envs = [
    { appEnv: 'production', pin: '__Host-eg_pin_gate=gate-token', session: '__Host-eg_session=tok' },
    { appEnv: 'development', pin: 'eg_pin_gate=gate-token', session: 'eg_session=tok' },
  ];

  describe.each(envs)('evaluateMiddleware (APP_ENV=$appEnv)', ({ appEnv, pin, session }) => {
    const env = { MAINTENANCE_MODE: 'OFF', APP_ENV: appEnv };
    const variants: [string, string | undefined][] = [
      ['no cookie', undefined],
      ['PIN-gate cookie only', pin],
      ['blank session cookie', `${session.split('=')[0]}=`],
    ];
    it.each(PATHS.flatMap((p) => variants.map(([label, cookie]) => [p, label, cookie] as const)))(
      '%s with %s returns bare 404 (no redirect, noindex)',
      (path, _label, cookie) => {
        const res = evaluateMiddleware(mreq(path, cookie), env);
        expect(res.status).toBe(404);
        expect(res.headers.get('location')).toBeNull();
        expect(res.headers.get('x-robots-tag')).toBe('noindex');
        expect(res.headers.get('cache-control')).toBe(NO_STORE);
      },
    );

    it.each(PATHS)('%s passes through when the session cookie is present (cookie-presence only)', (path) => {
      expect(isPass(evaluateMiddleware(mreq(path, session), env))).toBe(true);
    });
  });

  const pageCases: [string, () => Promise<unknown>, AppRole][] = [
    ['AdminOrdersPage', () => AdminOrdersPage(), 'CUSTOMER'],
    ['AdminOrdersPage', () => AdminOrdersPage(), 'DELIVERY_PARTNER'],
    ['AdminDisputesPage', () => AdminDisputesPage(), 'CUSTOMER'],
    ['AdminDisputesPage', () => AdminDisputesPage(), 'DELIVERY_PARTNER'],
    ['AdminDisputesPage', () => AdminDisputesPage(), 'OPERATIONS_STAFF'],
    ['AdminCodShiftsPage', () => AdminCodShiftsPage(), 'CUSTOMER'],
    ['AdminCodShiftsPage', () => AdminCodShiftsPage(), 'DELIVERY_PARTNER'],
    ['DeliveryPage', () => DeliveryPage(), 'CUSTOMER'],
    ['DeliveryPage', () => DeliveryPage(), 'OPERATIONS_STAFF'],
    ['DeliveryPage', () => DeliveryPage(), 'SUPER_ADMIN'],
  ];

  it.each(pageCases)('%s throws notFound() for %s with zero DB/RPC calls', async (_name, render, role) => {
    setRole(role);
    await expect(render()).rejects.toBe(h.notFoundSentinel);
    expect(h.reads).toEqual([]);
    expect(h.rpcCalls).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it('pages throw notFound() when the session is revoked or the user is deactivated', async () => {
    h.db.session = { ...validSessionRow(), revoked_at: new Date().toISOString() };
    await expect(AdminOrdersPage()).rejects.toBe(h.notFoundSentinel);
    h.db.session = validSessionRow();
    h.db.user = userRow({ role: 'SUPER_ADMIN', is_active: false });
    await expect(AdminDisputesPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.reads).toEqual([]);
    expect(h.rpcCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------- P4.2 Pre-PIN, deactivated & role matrix

describe('Phase 4 — pre-PIN, deactivated session & role matrix (PRD-008, PRD-011, PRD-182)', () => {
  it('covers every Phase 4 route handler', () => {
    expect(P4_ROUTES.length).toBe(22);
    expect(P4_POSTS.length).toBe(12);
  });

  describe('401 for unauthenticated / pre-PIN / revoked / deactivated callers', () => {
    const scenarios: [string, () => CallOpts][] = [
      ['no cookie', () => ({ cookie: null })],
      ['PIN-gate cookie only (production)', () => ({ cookie: '__Host-eg_pin_gate=gate-token' })],
      [
        'session cookie with no user_sessions row',
        () => {
          h.db.session = null;
          return {};
        },
      ],
      [
        'revoked session',
        () => {
          h.db.session = { ...validSessionRow(), revoked_at: new Date().toISOString() };
          return {};
        },
      ],
      [
        'deactivated user (is_active = false)',
        () => {
          h.db.user = userRow({ role: 'SUPER_ADMIN', is_active: false });
          return {};
        },
      ],
      [
        'anonymized user',
        () => {
          h.db.user = userRow({ role: 'SUPER_ADMIN', anonymized_at: new Date().toISOString() });
          return {};
        },
      ],
    ];
    describe.each(scenarios)('%s', (_label, prepare) => {
      it.each(routeCases(P4_ROUTES))('%s -> 401 UNAUTHENTICATED', async (_n, route) => {
        const opts = prepare();
        await expectError(await callRoute(route, opts), 401, 'UNAUTHENTICATED');
        expectNoSideEffects();
      });
    });
  });

  describe('role matrix (403 FORBIDDEN, zero RPC/DB mutations)', () => {
    it.each(routeCases(P4_ROUTES))('CUSTOMER -> 403 on %s', async (_n, route) => {
      setRole('CUSTOMER');
      await expectError(await callRoute(route), 403, 'FORBIDDEN');
      expectNoSideEffects();
    });

    it.each(routeCases(P4_ROUTES.filter(isAdminRoute)))('DELIVERY_PARTNER -> 403 on %s', async (_n, route) => {
      setRole('DELIVERY_PARTNER');
      await expectError(await callRoute(route), 403, 'FORBIDDEN');
      expectNoSideEffects();
    });

    describe.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'] as const)('%s', (role) => {
      it.each(routeCases(P4_ROUTES.filter(isDeliveryRoute)))('-> 403 on %s', async (_n, route) => {
        setRole(role);
        await expectError(await callRoute(route), 403, 'FORBIDDEN');
        expectNoSideEffects();
      });
    });

    const superOnly = P4_ROUTES.filter((r) => isAdminRoute(r) && r.allowed.length === 1 && r.allowed[0] === 'SUPER_ADMIN');

    it('SUPER_ADMIN-only set covers oos, cancel, disputes, wallet adjust, filing-summary, gstr1-export', () => {
      expect(superOnly.map((r) => r.name).sort()).toEqual(
        [
          'POST /api/admin/orders/[id]/oos',
          'POST /api/admin/orders/[id]/cancel',
          'GET /api/admin/disputes',
          'POST /api/admin/disputes/[id]/resolve',
          'GET /api/admin/wallet/adjust',
          'POST /api/admin/wallet/adjust',
          'GET /api/admin/orders/filing-summary',
          'GET /api/admin/orders/gstr1-export',
        ].sort(),
      );
    });

    it.each(routeCases(superOnly))('OPERATIONS_STAFF -> 403 on SUPER_ADMIN-only %s', async (_n, route) => {
      setRole('OPERATIONS_STAFF');
      await expectError(await callRoute(route), 403, 'FORBIDDEN');
      expectNoSideEffects();
    });

    describe('OPERATIONS_STAFF privilege escalation on POST /api/admin/orders/manual', () => {
      it.each([
        ['PAID_OFFLINE', { ...MANUAL_BODY, payment_mode: 'PAID_OFFLINE' }],
        ['COD + waive_delivery_fee', { ...MANUAL_BODY, payment_mode: 'COD', waive_delivery_fee: true }],
      ])('%s -> 403 with zero RPC/DB mutations', async (_label, body) => {
        setRole('OPERATIONS_STAFF');
        const res = await callRoute(routeByName('POST /api/admin/orders/manual'), {
          body: JSON.stringify(body),
          contentType: 'application/json',
        });
        await expectError(res, 403, 'FORBIDDEN');
        expect(h.rpcCalls).toEqual([]);
        expect(h.writes).toEqual([]);
        expect(h.reads).toEqual([]);
      });
    });
  });
});

// ---------------------------------------------------------------- P4.3 Rider revocation & PII stripping

describe('Phase 4 — delivery partner revocation & time-bounded PII stripping (PRD-012, PRD-167 #12)', () => {
  const revokedRow = (status: string): Row => ({
    id: ORD, status, assigned_partner_id: 'u2', version: 1, delivery_date: TODAY, address_snapshot: {},
  });

  beforeEach(() => setRole('DELIVERY_PARTNER'));

  it('dispatch -> 403 ASSIGNMENT_REVOKED for an order force-reassigned away', async () => {
    h.tables.orders = [revokedRow('ASSIGNED')];
    await expectError(await callRoute(routeByName('POST /api/delivery/orders/dispatch')), 403, 'ASSIGNMENT_REVOKED');
    expect(h.writes).toEqual([]);
  });

  it('pod -> 403 ASSIGNMENT_REVOKED with zero Storage upload', async () => {
    h.tables.orders = [revokedRow('OUT_FOR_DELIVERY')];
    await expectError(await callRoute(routeByName('POST /api/delivery/orders/[id]/pod')), 403, 'ASSIGNMENT_REVOKED');
    expect(h.uploads).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it.each(['POST /api/delivery/orders/[id]/complete', 'POST /api/delivery/orders/[id]/fail'])(
    '%s -> 403 ASSIGNMENT_REVOKED when the RPC rejects a non-assignee',
    async (name) => {
      h.rpcError = 'ASSIGNMENT_REVOKED: order is not assigned to this partner';
      await expectError(await callRoute(routeByName(name)), 403, 'ASSIGNMENT_REVOKED');
      expect(h.rpcCalls).toHaveLength(1);
    },
  );

  describe('GET /api/delivery/shifts', () => {
    type ShiftOrder = { id: string; customer_phone: string | null; address_snapshot: unknown; navigate_url: string | null };
    const addr = (tag: string) => ({ flat_floor: tag, building_street: `${tag}-ST`, lat: 17.4, lng: 78.4, pincode: '500001' });
    const order = (id: string, status: string, date: string, user: string, tag: string): Row => ({
      id, order_number: `EG-26-${id.slice(0, 2)}`, status, delivery_date: date, slot_id: SLOT, payment_mode: 'COD',
      payment_status: 'PENDING', total_amount_paise: 10000, cod_settlement_id: null, delivered_at: null,
      failure_reason: null, pod_storage_path: null, route_sequence: 1, address_snapshot: addr(tag),
      handover_mode: 'DOORSTEP_DROP', pod_uploaded_at: null, pod_gps_distance_m: null, user_id: user,
      assigned_partner_id: 'u1', updated_at: '2026-12-24T05:00:00.000Z', version: 1,
    });
    const ids = [
      'a1111111-1111-4111-8111-111111111111',
      'a2222222-2222-4222-8222-222222222222',
      'a3333333-3333-4333-8333-333333333333',
      'a4444444-4444-4444-8444-444444444444',
      'a5555555-5555-4555-8555-555555555555',
    ] as [string, string, string, string, string];
    const getShift = async (date: string) =>
      (await p4ShiftsGET(
        new Request(`${ORIGIN}/api/delivery/shifts?date=${date}`, { headers: { cookie: SESSION_COOKIE } }),
      ).then((r) => r.json())) as { orders: ShiftOrder[] };

    beforeEach(() => {
      h.usersList = [
        { id: 'c-active-1', phone: '+919000000001' },
        { id: 'c-active-2', phone: '+919000000002' },
        { id: 'c-term', phone: '+919000000009' },
      ];
    });

    it("exposes phone/address for active orders and strips them for today's terminal orders", async () => {
      h.tables.orders = [
        order(ids[0], 'ASSIGNED', TODAY, 'c-active-1', 'ACTIVE1'),
        order(ids[1], 'OUT_FOR_DELIVERY', TODAY, 'c-active-2', 'ACTIVE2'),
        { ...order(ids[2], 'DELIVERED', TODAY, 'c-term', 'TERMINAL1'), delivered_at: '2026-12-24T06:00:00.000Z' },
        order(ids[3], 'FAILED_UNDELIVERED', TODAY, 'c-term', 'TERMINAL2'),
        order(ids[4], 'DISPUTED_HOLD', TODAY, 'c-term', 'TERMINAL3'),
        { ...order('a6666666-6666-4666-8666-666666666666', 'ASSIGNED', TODAY, 'c-term', 'OTHERRIDER'), assigned_partner_id: 'u2' },
      ];
      const res = await getShift(TODAY);
      const byId = new Map(res.orders.map((o) => [o.id, o]));
      expect(res.orders).toHaveLength(5);
      for (const [id, phone] of [[ids[0], '+919000000001'], [ids[1], '+919000000002']] as const) {
        const o = byId.get(id);
        expect(o?.customer_phone).toBe(phone);
        expect(o?.address_snapshot).not.toBeNull();
        expect(typeof o?.navigate_url).toBe('string');
      }
      for (const id of [ids[2], ids[3], ids[4]]) {
        const o = byId.get(id);
        expect(o?.customer_phone).toBeNull();
        expect(o?.address_snapshot).toBeNull();
        expect(o?.navigate_url).toBeNull();
      }
      const raw = JSON.stringify(res);
      expect(raw).not.toContain('TERMINAL');
      expect(raw).not.toContain('OTHERRIDER');
      expect(raw).not.toContain('+919000000009');
    });

    it('past-date queries exclude terminal orders', async () => {
      h.tables.orders = [
        order(ids[0], 'ASSIGNED', '2020-01-01', 'c-active-1', 'ACTIVE1'),
        order(ids[2], 'DELIVERED', '2020-01-01', 'c-term', 'TERMINAL1'),
        order(ids[3], 'FAILED_UNDELIVERED', '2020-01-01', 'c-term', 'TERMINAL2'),
        order(ids[4], 'DISPUTED_HOLD', '2020-01-01', 'c-term', 'TERMINAL3'),
      ];
      const res = await getShift('2020-01-01');
      expect(res.orders.map((o) => o.id)).toEqual([ids[0]]);
      expect(JSON.stringify(res)).not.toContain('TERMINAL');
    });
  });
});

// ---------------------------------------------------------------- P4.4 POD upload defenses

describe('Phase 4 — POD upload magic-byte, 1 MB streaming cap & path-injection defenses (PRD-108, PRD-161, PRD-162, PRD-182)', () => {
  const pod = routeByName('POST /api/delivery/orders/[id]/pod');
  const complete = routeByName('POST /api/delivery/orders/[id]/complete');

  beforeEach(() => {
    setRole('DELIVERY_PARTNER');
    h.tables.orders = [
      { id: ORD, status: 'OUT_FOR_DELIVERY', assigned_partner_id: 'u1', delivery_date: TODAY, address_snapshot: { lat: 17.4, lng: 78.4 } },
    ];
  });

  it('control: a genuine JPEG is accepted and stored at the server-derived extensionless path', async () => {
    const res = await callRoute(pod, { body: podForm(new Blob([JPEG_BYTES], { type: 'image/jpeg' }), '../../evil/path.php') });
    expect(res.status).toBe(200);
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0]).toMatch(new RegExp(`^${TODAY}/${ORD}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`));
    expect(h.uploadOpts[0]).toMatchObject({ upsert: false });
  });

  it('streaming 1.5 MB body with no Content-Length -> 413 PAYLOAD_TOO_LARGE before any upload', async () => {
    const res = await callRoute(pod, {
      body: chunkedStream(1.5 * 1024 * 1024),
      contentType: 'multipart/form-data; boundary=x',
      duplex: true,
    });
    await expectError(res, 413, 'PAYLOAD_TOO_LARGE');
    expect(h.uploads).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it.each([
    ['SVG renamed to pod.jpg with spoofed image/jpeg', '<svg onload="alert(1)"/>'],
    ['HTML renamed to pod.jpg with spoofed image/jpeg', '<html><script>alert(1)</script></html>'],
  ])('%s -> 400 INVALID_MEDIA_TYPE (zero upload, zero DB write)', async (_label, text) => {
    const res = await callRoute(pod, { body: podForm(new Blob([text], { type: 'image/jpeg' }), 'pod.jpg') });
    await expectError(res, 400, 'INVALID_MEDIA_TYPE');
    expect(h.uploads).toEqual([]);
    expect(h.writes).toEqual([]);
    expect(h.rpcCalls).toEqual([]);
  });

  it('spoofed pod_storage_path multipart key -> 400 VALIDATION_ERROR', async () => {
    const form = podForm();
    form.append('pod_storage_path', '../../other/order');
    await expectError(await callRoute(pod, { body: form }), 400, 'VALIDATION_ERROR');
    expect(h.uploads).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it('application/json Content-Type -> 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const res = await callRoute(pod, { body: JSON.stringify({ pod_storage_path: 'x' }), contentType: 'application/json' });
    await expectError(res, 415, 'UNSUPPORTED_MEDIA_TYPE');
    expect(h.uploads).toEqual([]);
  });

  it('complete: client-supplied pod_storage_path in JSON -> 400 VALIDATION_ERROR (Zod .strict())', async () => {
    const res = await callRoute(complete, {
      body: JSON.stringify({ idempotency_key: IDEM, pod_storage_path: '2026-12-24/other' }),
      contentType: 'application/json',
    });
    await expectError(res, 400, 'VALIDATION_ERROR');
    expect(h.rpcCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------- P4.5 CSV formula injection

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"' && text.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text.charAt(i + 1) === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe('Phase 4 — CSV formula-injection neutralization (PRD-162, PRD-182)', () => {
  const FORMULA_START = /^\s*[=+\-@]/;
  const GSTR1_HEADERS = [
    'invoice_number', 'order_number', 'delivered_date_ist', 'place_of_supply', 'payment_mode', 'hsn_code', 'total_packs',
    'items_subtotal_inr', 'delivery_fee_inr', 'exempt_total_inr', 'taxable_total_inr', 'cgst_inr', 'sgst_inr', 'bill_total_inr',
  ];

  it('shift-sheet: formula payloads in name/flat/building/landmark are prefixed with a single quote', async () => {
    setRole('OPERATIONS_STAFF');
    const payloads = ["=CMD|' /C calc'!A0", '+1+1', '-2+3', '@SUM(1+1)', '  =HYPERLINK(http://evil.example)'];
    h.tables.orders = payloads.map((p, i) => ({
      id: `b000000${i}-0000-4000-8000-000000000000`, order_number: `EG-26A${i}`, status: 'CONFIRMED', slot_id: SLOT,
      assigned_partner_id: null, user_id: `cust-${i}`, route_sequence: i + 1,
      address_snapshot: { flat_floor: p, building_street: p, landmark: p, pincode: '500001' },
      handover_mode: 'DOORSTEP_DROP', payment_mode: 'COD', total_amount_paise: 10000, delivery_date: TODAY,
    }));
    h.usersList = payloads.map((p, i) => ({ id: `cust-${i}`, full_name: p, phone: '+919999999999' }));

    const res = await p4ShiftSheetGET(
      new Request(`${ORIGIN}/api/admin/orders/shift-sheet?delivery_date=${TODAY}`, { headers: { cookie: SESSION_COOKIE } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(NO_STORE);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const rows = parseCsv(await res.text());
    const header = rows[0] ?? [];
    const data = rows.slice(1);
    expect(data).toHaveLength(payloads.length);
    const col = (name: string) => header.indexOf(name);
    const textCols = ['customer_name', 'flat_floor', 'building_street', 'landmark'];
    for (const name of textCols) expect(col(name), name).toBeGreaterThan(-1);
    for (const r of data) {
      const seq = Number(r[col('route_sequence')]);
      const payload = payloads[seq - 1] as string;
      for (const name of textCols) expect(r[col(name)], name).toBe(`'${payload}`);
      for (const cell of r) expect(cell).not.toMatch(FORMULA_START);
    }
  });

  it('gstr1-export: exact 14 PRD-104 headers, 36-Telangana, no-store, nosniff, formula-neutralized text columns', async () => {
    setRole('SUPER_ADMIN');
    const base = {
      payment_mode: 'COD', subtotal_paise: 10000, delivery_fee_paise: 0, exempt_total_paise: 10000, taxable_total_paise: 0,
      cgst_total_paise: 0, sgst_total_paise: 0, total_amount_paise: 10000, status: 'DELIVERED', delivered_at: '2026-04-10T05:00:00.000Z',
    };
    h.tables.orders = [
      { ...base, id: ORD, invoice_number: 'EG/26-27/00001', order_number: '@EVIL' },
      { ...base, id: ORD2, invoice_number: '=EG/26-27/00002', order_number: 'EG-26D0002' },
    ];
    const res = await p4Gstr1GET(
      new Request(`${ORIGIN}/api/admin/orders/gstr1-export?from_date=2026-04-01&to_date=2026-04-30`, { headers: { cookie: SESSION_COOKIE } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(NO_STORE);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toContain('text/csv');
    const rows = parseCsv(await res.text());
    expect(rows[0]).toEqual(GSTR1_HEADERS);
    const data = rows.slice(1);
    expect(data).toHaveLength(2);
    for (const r of data) {
      expect(r).toHaveLength(14);
      expect(r[3]).toBe('36-Telangana');
      for (const cell of r) expect(cell).not.toMatch(FORMULA_START);
    }
    const flat = data.flat();
    expect(flat).toContain("'@EVIL");
    expect(flat).toContain("'=EG/26-27/00002");
  });
});

// ---------------------------------------------------------------- P4.6 CSRF, byte caps, strict mass-assignment

describe('Phase 4 — CSRF origin, streaming byte caps & Zod .strict() matrix on all mutating routes (PRD-161, PRD-182)', () => {
  const asAllowed = (r: P4Route) => setRole(r.allowed[r.allowed.length - 1] as AppRole);

  it.each(routeCases(P4_JSON_POSTS.filter((r) => r.schema)))('fixture body for %s is schema-valid (so strict-key failures are meaningful)', (_n, route) => {
    expect(route.schema?.safeParse(route.body).success).toBe(true);
    expect(route.schema?.safeParse({ ...route.body, role: 'SUPER_ADMIN' }).success).toBe(false);
  });

  describe('CSRF', () => {
    it.each(routeCases(P4_POSTS))('%s: missing Origin and Referer -> 403 ORIGIN_MISMATCH', async (_n, route) => {
      asAllowed(route);
      await expectError(await callRoute(route, { origin: null }), 403, 'ORIGIN_MISMATCH');
      expectNoSideEffects();
    });

    it.each(routeCases(P4_POSTS))('%s: forged cross-origin Origin -> 403 ORIGIN_MISMATCH', async (_n, route) => {
      asAllowed(route);
      await expectError(await callRoute(route, { origin: EVIL_ORIGIN }), 403, 'ORIGIN_MISMATCH');
      expectNoSideEffects();
    });

    it.each(routeCases(P4_POSTS))('%s: forged cross-origin Referer (no Origin) -> 403 ORIGIN_MISMATCH', async (_n, route) => {
      asAllowed(route);
      await expectError(await callRoute(route, { origin: null, referer: `${EVIL_ORIGIN}/page` }), 403, 'ORIGIN_MISMATCH');
      expectNoSideEffects();
    });
  });

  describe('streaming byte caps (no Content-Length)', () => {
    it.each(routeCases(P4_POSTS))('%s: chunked oversized body -> 413 PAYLOAD_TOO_LARGE', async (_n, route) => {
      asAllowed(route);
      const total = route.multipart ? 1.5 * 1024 * 1024 : route.cap === 16 * 1024 ? 40 * 1024 : 100 * 1024;
      const res = await callRoute(route, {
        body: chunkedStream(total, 8 * 1024),
        contentType: route.multipart ? 'multipart/form-data; boundary=x' : 'application/json',
        duplex: true,
      });
      await expectError(res, 413, 'PAYLOAD_TOO_LARGE');
      expect(h.rpcCalls).toEqual([]);
      expect(h.writes).toEqual([]);
      expect(h.uploads).toEqual([]);
    });
  });

  describe('Zod .strict() mass-assignment', () => {
    it.each(routeCases(P4_JSON_POSTS))('%s: unknown key { role: "SUPER_ADMIN" } -> 400 VALIDATION_ERROR', async (_n, route) => {
      asAllowed(route);
      const res = await callRoute(route, { body: JSON.stringify({ ...route.body, role: 'SUPER_ADMIN' }), contentType: 'application/json' });
      await expectError(res, 400, 'VALIDATION_ERROR');
      expect(h.rpcCalls).toEqual([]);
      expect(h.writes).toEqual([]);
    });

    it('manual: payment_mode "WALLET" -> 400 VALIDATION_ERROR', async () => {
      setRole('SUPER_ADMIN');
      const res = await callRoute(routeByName('POST /api/admin/orders/manual'), {
        body: JSON.stringify({ ...MANUAL_BODY, payment_mode: 'WALLET' }),
        contentType: 'application/json',
      });
      await expectError(res, 400, 'VALIDATION_ERROR');
      expect(h.rpcCalls).toEqual([]);
      expect(h.writes).toEqual([]);
    });

    it.each(routeCases(P4_JSON_POSTS))('%s: malformed JSON -> 400 VALIDATION_ERROR', async (_n, route) => {
      asAllowed(route);
      await expectError(await callRoute(route, { body: '{not json', contentType: 'application/json' }), 400, 'VALIDATION_ERROR');
    });
  });

  describe('Cache-Control: private, no-store on Phase 4 API responses', () => {
    it.each(routeCases(P4_ROUTES))('%s -> no-store on its response, no Set-Cookie', async (_n, route) => {
      setRole('CUSTOMER');
      const res = await callRoute(route);
      expect(res.headers.get('cache-control')).toBe(NO_STORE);
      expect(res.headers.get('set-cookie')).toBeNull();
    });
  });
});
