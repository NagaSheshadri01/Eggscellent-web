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
  class FakeQuery implements PromiseLike<{ data: null; error: null; count: number }> {
    private cols: string[] | null = null;
    constructor(private readonly table: string) {}
    select(columns?: string) {
      this.cols = columns ? columns.split(',').map((c) => c.trim()) : null;
      return this;
    }
    update(row: unknown) {
      h.writes.push({ table: this.table, op: 'update', row });
      return this;
    }
    insert(row: unknown) {
      h.writes.push({ table: this.table, op: 'insert', row });
      return this;
    }
    eq() {
      return this;
    }
    is() {
      return this;
    }
    private row(): Row | null {
      const src = this.table === 'user_sessions' ? h.db.session : this.table === 'users' ? h.db.user : null;
      if (!src || !this.cols) return src;
      return Object.fromEntries(this.cols.filter((c) => c in src).map((c) => [c, src[c]]));
    }
    maybeSingle() {
      return Promise.resolve({ data: this.row(), error: null });
    }
    single() {
      return Promise.resolve({ data: this.row(), error: null });
    }
    then<A = { data: null; error: null; count: number }, B = never>(
      onfulfilled?: ((v: { data: null; error: null; count: number }) => A | PromiseLike<A>) | null,
      onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
      return Promise.resolve({ data: null, error: null, count: 0 }).then(onfulfilled, onrejected);
    }
  }
  return { getAdminClient: () => ({ from: (table: string) => new FakeQuery(table) }) };
});

import { middleware } from '@/middleware';
import AdminLayout from '@/app/admin/layout';
import AdminPage from '@/app/admin/page';
import DeliveryLayout from '@/app/delivery/layout';
import DeliveryPage from '@/app/delivery/page';
import { requireApiRole } from '@/server/auth/guards';
import { assertSafeMockOtpConfig } from '@/server/auth/otp.service';
import { BODY_CAPS, readBoundedBytes } from '@/server/http/request';
import { GET as meGET, PATCH as mePATCH } from '@/app/api/me/route';
import { SafeMarkdown } from '@/components/storefront/SafeMarkdown';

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
