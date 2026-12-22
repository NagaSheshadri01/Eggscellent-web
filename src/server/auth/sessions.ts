import 'server-only';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Database } from '@/shared/types/database.types';

export type AppRole = Database['public']['Enums']['user_role_enum'];

export interface SessionTtl {
  idleMs: number;
  absoluteMs: number;
  touchThrottleMs: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STAFF_TTL: SessionTtl = { idleMs: 4 * HOUR, absoluteMs: 12 * HOUR, touchThrottleMs: 15 * 60_000 };

export const SESSION_TTLS: Record<AppRole, SessionTtl> = {
  CUSTOMER: { idleMs: 7 * DAY, absoluteMs: 30 * DAY, touchThrottleMs: HOUR },
  DELIVERY_PARTNER: STAFF_TTL,
  OPERATIONS_STAFF: STAFF_TTL,
  SUPER_ADMIN: STAFF_TTL,
};

export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  role: AppRole;
  phone: string;
  fullName: string;
}

export type SessionResolution =
  | { status: 'missing' }
  | { status: 'invalid'; shouldClearCookie: true }
  | { status: 'valid'; session: AuthenticatedSession };

export function isDevCookieMode(): boolean {
  return process.env.APP_ENV === 'development';
}

export const getSessionCookieName = (): string => (isDevCookieMode() ? 'eg_session' : '__Host-eg_session');
export const getPinGateCookieName = (): string => (isDevCookieMode() ? 'eg_pin_gate' : '__Host-eg_pin_gate');

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateOpaqueToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildCookie(name: string, value: string, sameSite: 'Lax' | 'Strict', maxAgeSeconds: number): string {
  const parts = [`${name}=${value}`, 'HttpOnly', 'Path=/', `SameSite=${sameSite}`, `Max-Age=${maxAgeSeconds}`];
  if (!isDevCookieMode()) parts.push('Secure');
  return parts.join('; ');
}

export const buildSessionCookieHeader = (token: string, maxAgeSeconds: number): string =>
  buildCookie(getSessionCookieName(), token, 'Lax', maxAgeSeconds);
export const buildClearSessionCookieHeader = (): string => buildCookie(getSessionCookieName(), '', 'Lax', 0);
export const buildPinGateCookieHeader = (value: string, maxAgeSeconds: number): string =>
  buildCookie(getPinGateCookieName(), value, 'Strict', maxAgeSeconds);
export const buildClearPinGateCookieHeader = (): string => buildCookie(getPinGateCookieName(), '', 'Strict', 0);

export function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      return value === '' ? null : value;
    }
  }
  return null;
}

export async function createSessionRecord(
  userId: string,
  role: AppRole,
): Promise<{ token: string; cookieHeader: string; expiresAt: Date }> {
  const ttl = SESSION_TTLS[role];
  const token = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + ttl.absoluteMs);
  const { error } = await getAdminClient()
    .from('user_sessions')
    .insert({ user_id: userId, token_hash: await sha256Hex(token), expires_at: expiresAt.toISOString() });
  if (error) throw new Error(`Failed to create session: ${error.message}`);
  return {
    token,
    expiresAt,
    cookieHeader: buildSessionCookieHeader(token, Math.floor(ttl.absoluteMs / 1000)),
  };
}

export async function resolveSessionByToken(token: string | null): Promise<SessionResolution> {
  if (!token) return { status: 'missing' };
  const db = getAdminClient();
  const { data: row, error } = await db
    .from('user_sessions')
    .select('id, user_id, last_seen_at, expires_at, revoked_at')
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle();
  if (error) throw new Error(`Session lookup failed: ${error.message}`);
  const invalid = { status: 'invalid', shouldClearCookie: true } as const;
  if (!row || row.revoked_at !== null) return invalid;

  const now = Date.now();
  if (new Date(row.expires_at).getTime() <= now) return invalid;

  const { data: user, error: userErr } = await db
    .from('users')
    .select('id, role, phone, full_name, is_active, anonymized_at')
    .eq('id', row.user_id)
    .maybeSingle();
  if (userErr) throw new Error(`Session user lookup failed: ${userErr.message}`);
  if (!user || user.is_active !== true || user.anonymized_at !== null) return invalid;

  const ttl = SESSION_TTLS[user.role];
  const sinceSeen = now - new Date(row.last_seen_at).getTime();
  if (sinceSeen > ttl.idleMs) {
    await db
      .from('user_sessions')
      .update({ revoked_at: new Date(now).toISOString() })
      .eq('id', row.id)
      .is('revoked_at', null);
    return invalid;
  }
  if (sinceSeen >= ttl.touchThrottleMs) {
    await db.from('user_sessions').update({ last_seen_at: new Date(now).toISOString() }).eq('id', row.id);
  }
  return {
    status: 'valid',
    session: { sessionId: row.id, userId: user.id, role: user.role, phone: user.phone, fullName: user.full_name },
  };
}
