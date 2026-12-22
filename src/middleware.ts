import { NextResponse, type NextRequest } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export type MaintenanceMode = 'OFF' | 'STOREFRONT' | 'FULL';

export interface MiddlewareEnv {
  MAINTENANCE_MODE?: string;
  APP_ENV?: string;
}

const NO_STORE = 'private, no-store';

const FONT_STACK = "Inter, Arial, sans-serif";

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#faf9f5"><meta name="robots" content="noindex"><title>${title}</title></head><body style="margin:0;background:#e9eee8;font-family:${FONT_STACK};color:#0a3622"><div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 0"><main style="box-sizing:border-box;width:min(390px,100%);min-width:320px;min-height:480px;background:#faf9f5;border:1px solid #dee3d9;border-radius:18px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:16px">${body}</main></div></body></html>`;
}

const NOT_FOUND_HTML = page(
  '404',
  '<p style="margin:0;font-size:48px;font-weight:800;color:#0a3622">404</p><p style="margin:8px 0 0;font-size:14px;color:#6e786f">This page could not be found.</p>',
);

const MAINTENANCE_MESSAGE =
  'Eggscellent is currently undergoing scheduled maintenance. Please try again shortly.';

const MAINTENANCE_HTML = page(
  'Eggscellent — Maintenance',
  `<div style="width:56px;height:56px;border-radius:50%;background:#f4b41a"></div><h1 style="margin:20px 0 0;font-size:24px;font-weight:800">Eggscellent</h1><p style="margin:12px 0 0;font-size:14px;line-height:1.5;color:#0a3622">${MAINTENANCE_MESSAGE}</p>`,
);

export function normalizeMaintenanceMode(raw: string | undefined | null): MaintenanceMode {
  const v = (raw ?? '').trim().toUpperCase();
  return v === 'FULL' || v === 'STOREFRONT' ? v : 'OFF';
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

const isPortalPage = (p: string): boolean => matchesPrefix(p, '/admin') || matchesPrefix(p, '/delivery');
const isApi = (p: string): boolean => matchesPrefix(p, '/api');

const STOREFRONT_MODE_ALLOWED = [
  '/admin',
  '/delivery',
  '/api/admin',
  '/api/delivery',
  '/api/webhooks/pg',
  '/api/webhooks/whatsapp',
  '/api/auth/logout',
];

function maintenanceResponse(pathname: string): NextResponse {
  const headers = { 'Cache-Control': NO_STORE, 'Retry-After': '300' };
  if (isApi(pathname)) {
    return NextResponse.json(
      { error: { code: 'MAINTENANCE_MODE', message: MAINTENANCE_MESSAGE } },
      { status: 503, headers },
    );
  }
  return new NextResponse(MAINTENANCE_HTML, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function stealthNotFound(): NextResponse {
  return new NextResponse(NOT_FOUND_HTML, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': NO_STORE,
      'X-Robots-Tag': 'noindex',
    },
  });
}

function hasSessionCookie(request: NextRequest, name: string): boolean {
  return (request.cookies.get(name)?.value ?? '').trim().length > 0;
}

export function evaluateMiddleware(request: NextRequest, env: MiddlewareEnv): NextResponse {
  const { pathname } = request.nextUrl;
  const mode = normalizeMaintenanceMode(env.MAINTENANCE_MODE);

  if (mode === 'FULL') return maintenanceResponse(pathname);
  if (mode === 'STOREFRONT' && !STOREFRONT_MODE_ALLOWED.some((p) => matchesPrefix(pathname, p))) {
    return maintenanceResponse(pathname);
  }

  if (isPortalPage(pathname)) {
    const cookieName = env.APP_ENV === 'development' ? 'eg_session' : '__Host-eg_session';
    if (!hasSessionCookie(request, cookieName)) return stealthNotFound();
  }
  return NextResponse.next();
}

async function readEnv(): Promise<MiddlewareEnv> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const cf = env as unknown as MiddlewareEnv;
    return { MAINTENANCE_MODE: cf.MAINTENANCE_MODE, APP_ENV: cf.APP_ENV };
  } catch (error) {
    // Outside Cloudflare Workers (next dev / next start / Vitest) there is no Cloudflare context.
    void error;
    return { MAINTENANCE_MODE: process.env.MAINTENANCE_MODE, APP_ENV: process.env.APP_ENV };
  }
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  return evaluateMiddleware(request, await readEnv());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|assets/|favicon.ico).*)'],
};
