import 'server-only';
import { ZodError } from 'zod';
import { getAdminClient } from '@/server/supabase/adminClient';
import { getMessagingProvider } from '@/server/integrations/messaging.adapter';
import { HttpError, errorToResponse } from '@/server/http/errors';
import { logError } from '@/server/http/redact';

const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';
const TURNSTILE_ACTION = 'otp_request';
const SEND_FAILED_MARKER = 'SEND_FAILED';
const WINDOW_MS = 15 * 60_000;
const OTP_TTL_MS = 5 * 60_000;
const MAX_SENDS_PER_PHONE = 3;
const MAX_TOTAL_PER_PHONE = 6;
const MAX_PER_IP = 15;
const DAILY_SPEND_THRESHOLD = 500;
const PROVIDER_TIMEOUT_MS = 6000;
const MAX_IP_LENGTH = 64;

export function assertSafeMockOtpConfig(): void {
  if (process.env.ENABLE_MOCK_OTP === 'true' && process.env.APP_ENV !== 'development') {
    throw new Error('FATAL: ENABLE_MOCK_OTP=true is forbidden when APP_ENV is not "development".');
  }
}

export function generateSixDigitOtp(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const value = buf[0] ?? limit;
    if (value < limit) return String(value % 1_000_000).padStart(6, '0');
  }
}

export async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function requireEnv(name: 'OTP_PEPPER' | 'PHONE_RESTRICTION_HMAC_KEY'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing; refusing to run OTP crypto.`);
  return value;
}

export async function hashOtp(challengeId: string, otp: string): Promise<string> {
  return hmacSha256Hex(requireEnv('OTP_PEPPER'), `${challengeId}:${otp}`);
}

export async function hashPhoneRestriction(canonicalPhone: string): Promise<string> {
  return hmacSha256Hex(requireEnv('PHONE_RESTRICTION_HMAC_KEY'), canonicalPhone);
}

export function extractClientIp(request: Request): string | null {
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  const raw = cf || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return raw ? raw.slice(0, MAX_IP_LENGTH) : null;
}

const turnstileFailed = (): HttpError =>
  new HttpError(400, 'TURNSTILE_FAILED', 'Verification failed. Please try again.');

export async function verifyTurnstileToken(
  token: string,
  remoteIp: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) throw new Error('TURNSTILE_SECRET_KEY is missing; refusing to verify Turnstile.');

  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set('remoteip', remoteIp);

  let result: { success?: unknown; hostname?: unknown; action?: unknown };
  try {
    const res = await fetchImpl(TURNSTILE_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw turnstileFailed();
    result = (await res.json()) as typeof result;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw turnstileFailed();
  }

  if (result.success !== true) throw turnstileFailed();

  const devTestKey = secret === TURNSTILE_TEST_SECRET && process.env.APP_ENV === 'development';
  if (devTestKey) {
    const action = result.action;
    if (result.hostname !== 'example.com' && result.hostname !== expectedHostname()) throw turnstileFailed();
    if (action !== undefined && action !== '' && action !== TURNSTILE_ACTION) throw turnstileFailed();
    return;
  }
  if (result.hostname !== expectedHostname() || result.action !== TURNSTILE_ACTION) throw turnstileFailed();
}

function expectedHostname(): string | null {
  const origin = process.env.APP_ORIGIN;
  return origin && URL.canParse(origin) ? new URL(origin).hostname : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Provider timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface RequestOtpResult {
  challenge_id: string;
  dev_otp?: string;
}

export async function requestOtp(input: {
  phone: string;
  turnstileToken: string;
  ipAddress: string | null;
}): Promise<RequestOtpResult> {
  assertSafeMockOtpConfig();
  const { phone, ipAddress } = input;
  await verifyTurnstileToken(input.turnstileToken, ipAddress);

  const db = getAdminClient();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const rateLimited = (): HttpError =>
    new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');

  const countPhone = async (successOnly: boolean): Promise<number> => {
    let q = db
      .from('otp_challenges')
      .select('id', { count: 'exact', head: true })
      .eq('phone', phone)
      .gte('created_at', since);
    if (successOnly) q = q.neq('otp_hash', SEND_FAILED_MARKER);
    const { count, error } = await q;
    if (error) throw new Error(`OTP rate-limit lookup failed: ${error.message}`);
    return count ?? 0;
  };

  const [sent, total] = await Promise.all([countPhone(true), countPhone(false)]);
  if (sent >= MAX_SENDS_PER_PHONE || total >= MAX_TOTAL_PER_PHONE) throw rateLimited();

  if (ipAddress) {
    const { count, error } = await db
      .from('otp_challenges')
      .select('id', { count: 'exact', head: true })
      .eq('request_ip', ipAddress)
      .gte('created_at', since);
    if (error) throw new Error(`OTP IP rate-limit lookup failed: ${error.message}`);
    if ((count ?? 0) >= MAX_PER_IP) throw rateLimited();
  }

  const daySince = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count: dailyCount, error: dailyErr } = await db
    .from('otp_challenges')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', daySince);
  if (dailyErr) throw new Error(`OTP daily count lookup failed: ${dailyErr.message}`);
  if ((dailyCount ?? 0) > DAILY_SPEND_THRESHOLD) {
    logError('OTP_DAILY_SPEND_THRESHOLD_EXCEEDED', { count: dailyCount, threshold: DAILY_SPEND_THRESHOLD });
  }

  const { error: invalidateErr } = await db
    .from('otp_challenges')
    .update({ consumed_at: new Date().toISOString() })
    .eq('phone', phone)
    .is('consumed_at', null);
  if (invalidateErr) throw new Error(`OTP invalidation failed: ${invalidateErr.message}`);

  const challengeId = crypto.randomUUID();
  const otp = generateSixDigitOtp();
  const { error: insertErr } = await db.from('otp_challenges').insert({
    id: challengeId,
    phone,
    otp_hash: await hashOtp(challengeId, otp),
    expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    request_ip: ipAddress,
  });
  if (insertErr) throw new Error(`OTP challenge insert failed: ${insertErr.message}`);

  try {
    await withTimeout(getMessagingProvider().sendSyncOtp(phone, otp), PROVIDER_TIMEOUT_MS);
  } catch (err) {
    logError('OTP_PROVIDER_SEND_FAILED', { phone, err });
    await db
      .from('otp_challenges')
      .update({ otp_hash: SEND_FAILED_MARKER, consumed_at: new Date().toISOString() })
      .eq('id', challengeId);
    throw new HttpError(503, 'OTP_DELIVERY_FAILED', 'Could not send the code. Please try again.');
  }

  const devOtp = process.env.APP_ENV === 'development' && process.env.ENABLE_MOCK_OTP === 'true';
  return { challenge_id: challengeId, ...(devOtp ? { dev_otp: otp } : {}) };
}

/** Shared route catch: logs unexpected failures, then maps to the standard error envelope. */
export function authErrorResponse(scope: string, err: unknown) {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(`${scope}_UNEXPECTED_ERROR`, { err });
  return errorToResponse(err);
}
