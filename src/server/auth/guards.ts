import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { HttpError } from '@/server/http/errors';
import {
  buildClearSessionCookieHeader,
  getSessionCookieName,
  readCookieValue,
  resolveSessionByToken,
  type AppRole,
  type AuthenticatedSession,
  type SessionResolution,
} from '@/server/auth/sessions';

export const getCurrentSession = cache(async (): Promise<SessionResolution> => {
  const store = await cookies();
  return resolveSessionByToken(store.get(getSessionCookieName())?.value ?? null);
});

export async function requireRole(allowedRoles: readonly AppRole[]): Promise<AuthenticatedSession> {
  const result = await getCurrentSession();
  if (result.status !== 'valid' || !allowedRoles.includes(result.session.role)) notFound();
  return result.session;
}

function resolveFromRequest(request: Request): Promise<SessionResolution> {
  return resolveSessionByToken(readCookieValue(request.headers.get('cookie'), getSessionCookieName()));
}

export async function requireApiRole(
  request: Request,
  allowedRoles: readonly AppRole[],
): Promise<AuthenticatedSession> {
  const result = await resolveFromRequest(request);
  if (result.status === 'missing') {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required.');
  }
  if (result.status === 'invalid') {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required.', {
      headers: { 'Set-Cookie': buildClearSessionCookieHeader() },
    });
  }
  if (!allowedRoles.includes(result.session.role)) {
    throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this resource.');
  }
  return result.session;
}

export async function getOptionalApiSession(
  request: Request,
): Promise<{ session: AuthenticatedSession | null; shouldClearCookie: boolean }> {
  const result = await resolveFromRequest(request);
  if (result.status === 'valid') return { session: result.session, shouldClearCookie: false };
  return { session: null, shouldClearCookie: result.status === 'invalid' };
}
