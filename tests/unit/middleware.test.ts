import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { evaluateMiddleware, normalizeMaintenanceMode } from '@/middleware';

function req(path: string, cookie?: string): NextRequest {
  return new NextRequest(`https://eggscellent.test${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
}

const PORTAL = ['/admin', '/admin/orders', '/delivery', '/delivery/shifts'];
const PUBLIC_PATHS = ['/', '/api/auth/otp/request', '/api/catalog'];
const ALLOWED_IN_STOREFRONT = ['/api/webhooks/pg', '/api/webhooks/whatsapp', '/api/auth/logout'];
const ALL = [...PUBLIC_PATHS, ...PORTAL, ...ALLOWED_IN_STOREFRONT];
const COOKIE = '__Host-eg_session=abc';

const isPass = (r: Response) => r.headers.get('x-middleware-next') === '1';

describe('normalizeMaintenanceMode', () => {
  it('defaults to OFF', () => {
    expect(normalizeMaintenanceMode(undefined)).toBe('OFF');
    expect(normalizeMaintenanceMode('bogus')).toBe('OFF');
    expect(normalizeMaintenanceMode(' full ')).toBe('FULL');
    expect(normalizeMaintenanceMode('STOREFRONT')).toBe('STOREFRONT');
  });
});

describe('MAINTENANCE_MODE matrix', () => {
  it.each(ALL)('FULL returns 503 on %s', async (path) => {
    const r = evaluateMiddleware(req(path, COOKIE), { MAINTENANCE_MODE: 'FULL' });
    expect(r.status).toBe(503);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('retry-after')).toBe('300');
  });

  it.each([...PUBLIC_PATHS])('STOREFRONT returns 503 on %s', (path) => {
    expect(evaluateMiddleware(req(path, COOKIE), { MAINTENANCE_MODE: 'STOREFRONT' }).status).toBe(503);
  });

  it.each([...PORTAL, ...ALLOWED_IN_STOREFRONT, '/api/admin/x', '/api/delivery/x'])(
    'STOREFRONT allows %s',
    (path) => {
      const r = evaluateMiddleware(req(path, COOKIE), { MAINTENANCE_MODE: 'STOREFRONT' });
      expect(isPass(r)).toBe(true);
    },
  );

  it('STOREFRONT still stealth-404s portals without cookie', () => {
    expect(evaluateMiddleware(req('/admin'), { MAINTENANCE_MODE: 'STOREFRONT' }).status).toBe(404);
  });

  it.each(ALL)('OFF passes %s with cookie', (path) => {
    expect(isPass(evaluateMiddleware(req(path, COOKIE), { MAINTENANCE_MODE: 'OFF' }))).toBe(true);
  });

  it('unset mode behaves as OFF', () => {
    expect(isPass(evaluateMiddleware(req('/'), {}))).toBe(true);
  });

  it('503 JSON on /api/*', async () => {
    const r = evaluateMiddleware(req('/api/catalog'), { MAINTENANCE_MODE: 'FULL' });
    expect(r.headers.get('content-type')).toContain('application/json');
    const body = (await r.json()) as { error: { code: string } };
    expect(body.error.code).toBe('MAINTENANCE_MODE');
  });

  it('503 branded HTML on pages with no portal hints', async () => {
    const r = evaluateMiddleware(req('/'), { MAINTENANCE_MODE: 'FULL' });
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const html = await r.text();
    expect(html).toContain('#0a3622');
    expect(html).toContain('#f4b41a');
    expect(html).not.toMatch(/admin|delivery|login/i);
  });
});

describe('Stealth 404', () => {
  it.each(PORTAL)('missing cookie -> 404 on %s', async (path) => {
    const r = evaluateMiddleware(req(path), { MAINTENANCE_MODE: 'OFF' });
    expect(r.status).toBe(404);
    expect(r.headers.get('location')).toBeNull();
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(await r.text()).not.toMatch(/admin|delivery|login/i);
  });

  it('whitespace-only cookie -> 404', () => {
    expect(evaluateMiddleware(req('/admin', '__Host-eg_session=%20'), {}).status).toBe(404);
  });

  it('eg_session works only in development', () => {
    expect(isPass(evaluateMiddleware(req('/admin', 'eg_session=abc'), { APP_ENV: 'development' }))).toBe(true);
    expect(evaluateMiddleware(req('/admin', 'eg_session=abc'), { APP_ENV: 'production' }).status).toBe(404);
    expect(evaluateMiddleware(req('/admin', 'eg_session=abc'), {}).status).toBe(404);
  });

  it('__Host-eg_session passes in production or unset, not development', () => {
    expect(isPass(evaluateMiddleware(req('/delivery', COOKIE), { APP_ENV: 'production' }))).toBe(true);
    expect(isPass(evaluateMiddleware(req('/delivery', COOKIE), {}))).toBe(true);
    expect(evaluateMiddleware(req('/delivery', COOKIE), { APP_ENV: 'development' }).status).toBe(404);
  });

  it('does not stealth-404 /api/admin/*', () => {
    expect(isPass(evaluateMiddleware(req('/api/admin/staff'), {}))).toBe(true);
  });
});
