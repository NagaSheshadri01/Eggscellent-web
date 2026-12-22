/**
 * Auth routes + session resolution (PRD-157, PRD-158, PRD-159).
 * Zero live DB / network: the admin client, messaging adapter, logger and global fetch (Turnstile) are faked.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
interface Filter {
  kind: 'eq' | 'neq' | 'gte' | 'is';
  col: string;
  val: unknown;
}
interface Recorded {
  table: string;
  op: 'select' | 'update' | 'insert';
  payload: unknown;
  filters: Filter[];
}
interface Result {
  data: unknown;
  error: { message: string } | null;
  count?: number | null;
}
type ResolveFn = (q: Recorded) => Result;
type RpcFn = (name: string, args: Record<string, unknown>) => Result;

const h = vi.hoisted(() => ({
  queries: [] as Recorded[],
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  state: {
    session: null as Record<string, unknown> | null,
    user: null as Record<string, unknown> | null,
    counts: { sent: 0, total: 0, ip: 0, daily: 0 },
  },
  resolve: (() => ({ data: null, error: null, count: 0 })) as unknown as ResolveFn,
  rpc: (() => ({ data: null, error: null })) as unknown as RpcFn,
  send: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

vi.mock('@/server/http/redact', () => ({
  logError: h.logError,
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  redactForLog: (value: unknown) => value,
}));

vi.mock('@/server/integrations/messaging.adapter', () => ({
  getMessagingProvider: () => ({ sendSyncOtp: h.send }),
}));

vi.mock('@/server/supabase/adminClient', () => {
  class FakeQuery implements PromiseLike<Result> {
    private readonly rec: Recorded;
    constructor(table: string) {
      this.rec = { table, op: 'select', payload: null, filters: [] };
    }
    select() {
      return this;
    }
    update(row: unknown) {
      this.rec.op = 'update';
      this.rec.payload = row;
      return this;
    }
    insert(row: unknown) {
      this.rec.op = 'insert';
      this.rec.payload = row;
      return this;
    }
    eq(col: string, val: unknown) {
      this.rec.filters.push({ kind: 'eq', col, val });
      return this;
    }
    neq(col: string, val: unknown) {
      this.rec.filters.push({ kind: 'neq', col, val });
      return this;
    }
    gte(col: string, val: unknown) {
      this.rec.filters.push({ kind: 'gte', col, val });
      return this;
    }
    is(col: string, val: unknown) {
      this.rec.filters.push({ kind: 'is', col, val });
      return this;
    }
    private run(): Result {
      h.queries.push(this.rec);
      return h.resolve(this.rec);
    }
    maybeSingle() {
      return Promise.resolve(this.run());
    }
    single() {
      return Promise.resolve(this.run());
    }
    then<A = Result, B = never>(
      onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
      onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
      return Promise.resolve(this.run()).then(onfulfilled, onrejected);
    }
  }
  return {
    getAdminClient: () => ({
      from: (table: string) => new FakeQuery(table),
      rpc: async (name: string, args: Record<string, unknown>) => {
        h.rpcCalls.push({ name, args });
        return h.rpc(name, args);
      },
    }),
  };
});

import { POST as logoutPOST } from '@/app/api/auth/logout/route';
import { POST as otpRequestPOST } from '@/app/api/auth/otp/request/route';
import { POST as otpVerifyPOST } from '@/app/api/auth/otp/verify/route';
import { POST as pinVerifyPOST } from '@/app/api/auth/pin/verify/route';
import { encryptPin } from '@/server/auth/pinCrypto';
import { resolveSessionByToken, sha256Hex } from '@/server/auth/sessions';

const ORIGIN = 'https://eggscellent.test';
const HEX_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const USER = '11111111-1111-4111-8111-111111111111';
const CHALLENGE = '3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a3b';
const SESSION_COOKIE = '__Host-eg_session';
const GATE_COOKIE = '__Host-eg_pin_gate';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function defaultResolve(q: Recorded): Result {
  if (q.table === 'user_sessions' && q.op === 'select') return { data: h.state.session, error: null };
  if (q.table === 'users' && q.op === 'select') return { data: h.state.user, error: null };
  if (q.table === 'otp_challenges' && q.op === 'select') {
    const c = h.state.counts;
    const has = (col: string) => q.filters.some((f) => f.col === col);
    const count = q.filters.some((f) => f.kind === 'neq') ? c.sent : has('phone') ? c.total : has('request_ip') ? c.ip : c.daily;
    return { data: null, error: null, count };
  }
  return { data: null, error: null, count: 0 };
}

const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number): string => new Date(Date.now() + ms).toISOString();

function sessionRow(over: Row = {}): Row {
  return { id: 's1', user_id: 'u1', last_seen_at: ago(5 * MIN), expires_at: ahead(10 * DAY), revoked_at: null, ...over };
}
function userRow(over: Row = {}): Row {
  return {
    id: 'u1',
    role: 'CUSTOMER',
    phone: '+919876543210',
    full_name: 'Test',
    is_active: true,
    anonymized_at: null,
    ...over,
  };
}

const touches = (): Recorded[] =>
  h.queries.filter((q) => q.table === 'user_sessions' && q.op === 'update' && 'last_seen_at' in (q.payload as Row));
const revokes = (): Recorded[] =>
  h.queries.filter((q) => q.table === 'user_sessions' && q.op === 'update' && 'revoked_at' in (q.payload as Row));
const hasEq = (q: Recorded, col: string, val: unknown): boolean =>
  q.filters.some((f) => f.kind === 'eq' && f.col === col && f.val === val);

function post(path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  const init: RequestInit = {
    method: 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), origin: ORIGIN, ...headers },
  };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request(`${ORIGIN}${path}`, init);
}

const setCookies = (res: Response): string[] => res.headers.getSetCookie();
const cookie = (res: Response, name: string): string | undefined =>
  setCookies(res).find((c) => c.startsWith(`${name}=`));

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}
interface ErrBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

let ENC = '';

beforeAll(async () => {
  vi.stubEnv('PIN_ENCRYPTION_KEY_V1', HEX_KEY);
  ENC = await encryptPin('123456', USER, HEX_KEY);
  vi.unstubAllEnvs();
});

beforeEach(() => {
  h.queries.length = 0;
  h.rpcCalls.length = 0;
  h.state.session = null;
  h.state.user = null;
  h.state.counts = { sent: 0, total: 0, ip: 0, daily: 0 };
  h.resolve = defaultResolve;
  h.rpc = () => ({ data: null, error: null });
  h.send.mockReset();
  h.send.mockResolvedValue({ providerMessageId: 'stub' });
  h.logError.mockReset();
  vi.stubEnv('APP_ORIGIN', ORIGIN);
  vi.stubEnv('APP_ENV', 'production');
  vi.stubEnv('ENABLE_MOCK_OTP', 'false');
  vi.stubEnv('OTP_PEPPER', 'pepper');
  vi.stubEnv('PHONE_RESTRICTION_HMAC_KEY', 'hmac-key');
  vi.stubEnv('PIN_ENCRYPTION_KEY_V1', HEX_KEY);
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'real-secret');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, hostname: 'eggscellent.test', action: 'otp_request' }), {
          status: 200,
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- resolveSessionByToken

describe('resolveSessionByToken', () => {
  const INVALID = { status: 'invalid', shouldClearCookie: true };

  it('returns missing for an absent token without touching the DB', async () => {
    expect(await resolveSessionByToken(null)).toEqual({ status: 'missing' });
    expect(h.queries).toHaveLength(0);
  });

  it('returns invalid for an unknown token', async () => {
    h.state.session = null;
    expect(await resolveSessionByToken('tok')).toEqual(INVALID);
  });

  it('CUSTOMER within the idle/absolute window is valid', async () => {
    h.state.session = sessionRow({ last_seen_at: ago(6 * DAY), expires_at: ahead(24 * DAY) });
    h.state.user = userRow();
    const res = await resolveSessionByToken('tok');
    expect(res).toEqual({
      status: 'valid',
      session: { sessionId: 's1', userId: 'u1', role: 'CUSTOMER', phone: '+919876543210', fullName: 'Test' },
    });
  });

  it('CUSTOMER touches last_seen_at only when >= 1 hour has elapsed', async () => {
    h.state.user = userRow();
    h.state.session = sessionRow({ last_seen_at: ago(30 * MIN) });
    expect((await resolveSessionByToken('tok')).status).toBe('valid');
    expect(touches()).toHaveLength(0);

    h.queries.length = 0;
    h.state.session = sessionRow({ last_seen_at: ago(61 * MIN) });
    expect((await resolveSessionByToken('tok')).status).toBe('valid');
    expect(touches()).toHaveLength(1);
    expect(hasEq(touches()[0] as Recorded, 'id', 's1')).toBe(true);
  });

  it('CUSTOMER idle for more than 7 days is revoked and invalid', async () => {
    h.state.user = userRow();
    h.state.session = sessionRow({ last_seen_at: ago(7 * DAY + HOUR) });
    expect(await resolveSessionByToken('tok')).toEqual(INVALID);
    expect(revokes()).toHaveLength(1);
  });

  it('OPERATIONS_STAFF touches last_seen_at only when >= 15 minutes have elapsed', async () => {
    h.state.user = userRow({ role: 'OPERATIONS_STAFF' });
    h.state.session = sessionRow({ last_seen_at: ago(14 * MIN), expires_at: ahead(6 * HOUR) });
    expect((await resolveSessionByToken('tok')).status).toBe('valid');
    expect(touches()).toHaveLength(0);

    h.queries.length = 0;
    h.state.session = sessionRow({ last_seen_at: ago(16 * MIN), expires_at: ahead(6 * HOUR) });
    expect((await resolveSessionByToken('tok')).status).toBe('valid');
    expect(touches()).toHaveLength(1);
  });

  it('OPERATIONS_STAFF idle for more than 4 hours is revoked and invalid', async () => {
    h.state.user = userRow({ role: 'OPERATIONS_STAFF' });
    h.state.session = sessionRow({ last_seen_at: ago(4 * HOUR + MIN), expires_at: ahead(6 * HOUR) });
    expect(await resolveSessionByToken('tok')).toEqual(INVALID);
    const revoked = revokes();
    expect(revoked).toHaveLength(1);
    expect(hasEq(revoked[0] as Recorded, 'id', 's1')).toBe(true);
    expect(typeof (revoked[0]?.payload as Row).revoked_at).toBe('string');
  });

  it.each([
    ['absolute-expired', () => (h.state.session = sessionRow({ expires_at: ago(1000) }))],
    ['expires_at == now boundary', () => (h.state.session = sessionRow({ expires_at: new Date(Date.now() - 1).toISOString() }))],
    ['revoked', () => (h.state.session = sessionRow({ revoked_at: ago(MIN) }))],
    ['inactive user', () => (h.state.user = userRow({ is_active: false }))],
    ['anonymized user', () => (h.state.user = userRow({ anonymized_at: ago(DAY) }))],
    ['missing user', () => (h.state.user = null)],
  ] as [string, () => void][])('rejects %s sessions', async (_label, arrange) => {
    h.state.session = sessionRow();
    h.state.user = userRow();
    arrange();
    expect(await resolveSessionByToken('tok')).toEqual(INVALID);
    expect(touches()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- POST /api/auth/otp/request

describe('POST /api/auth/otp/request', () => {
  const req = (): Request =>
    post('/api/auth/otp/request', { phone: '9876543210', turnstile_token: 'ts' }, { 'cf-connecting-ip': '1.2.3.4' });

  it('issues a challenge and sends a synchronous OTP (no outbox)', async () => {
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(200);
    const body = await json<{ challenge_id: string }>(res);
    expect(body.challenge_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty('dev_otp');
    expect(h.send).toHaveBeenCalledWith('+919876543210', expect.stringMatching(/^\d{6}$/));
    expect(h.queries.some((q) => q.table === 'notification_outbox')).toBe(false);
    const insert = h.queries.find((q) => q.table === 'otp_challenges' && q.op === 'insert');
    expect(insert?.payload).toMatchObject({ phone: '+919876543210', request_ip: '1.2.3.4' });
  });

  it.each([
    ['3 successful sends in 15m', { sent: 3, total: 3, ip: 0, daily: 0 }, 429],
    ['SEND_FAILED rows are ignored by the 3/15m quota', { sent: 2, total: 5, ip: 0, daily: 0 }, 200],
    ['6 total (incl. SEND_FAILED) hits the hard ceiling', { sent: 2, total: 6, ip: 0, daily: 0 }, 429],
    ['14 per IP is allowed', { sent: 0, total: 0, ip: 14, daily: 0 }, 200],
    ['15 per IP is rate limited', { sent: 0, total: 0, ip: 15, daily: 0 }, 429],
  ])('quota: %s', async (_label, counts, status) => {
    h.state.counts = counts;
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(status);
    if (status === 429) {
      expect((await json<ErrBody>(res)).error.code).toBe('RATE_LIMITED');
      expect(h.send).not.toHaveBeenCalled();
    }
  });

  it('counts SEND_FAILED rows only in the total-ceiling query', async () => {
    await otpRequestPOST(req());
    const phoneCounts = h.queries.filter(
      (q) => q.table === 'otp_challenges' && q.op === 'select' && hasEq(q, 'phone', '+919876543210'),
    );
    expect(phoneCounts).toHaveLength(2);
    const withNeq = phoneCounts.filter((q) => q.filters.some((f) => f.kind === 'neq' && f.val === 'SEND_FAILED'));
    expect(withNeq).toHaveLength(1);
  });

  it('marks the challenge SEND_FAILED + consumed and returns 503 when the provider fails', async () => {
    h.send.mockRejectedValue(new Error('provider down'));
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(503);
    expect((await json<ErrBody>(res)).error.code).toBe('OTP_DELIVERY_FAILED');
    const failed = h.queries.find(
      (q) => q.table === 'otp_challenges' && q.op === 'update' && (q.payload as Row).otp_hash === 'SEND_FAILED',
    );
    expect(failed).toBeDefined();
    expect(typeof (failed?.payload as Row).consumed_at).toBe('string');
  });

  it.each([
    ['development', 'true', true],
    ['development', 'false', false],
  ])('dev_otp with APP_ENV=%s ENABLE_MOCK_OTP=%s -> present=%s', async (appEnv, mock, present) => {
    vi.stubEnv('APP_ENV', appEnv);
    vi.stubEnv('ENABLE_MOCK_OTP', mock);
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(200);
    const body = await json<{ dev_otp?: string }>(res);
    if (present) {
      expect(body.dev_otp).toMatch(/^\d{6}$/);
      expect(h.send).toHaveBeenCalledWith('+919876543210', body.dev_otp);
    } else {
      expect(body).not.toHaveProperty('dev_otp');
    }
  });

  it.each(['production', 'staging'])('hard-fails (500, no dev_otp, no send) with mock OTP in APP_ENV=%s', async (appEnv) => {
    vi.stubEnv('APP_ENV', appEnv);
    vi.stubEnv('ENABLE_MOCK_OTP', 'true');
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('dev_otp');
    expect(h.send).not.toHaveBeenCalled();
  });

  it('logs OTP_DAILY_SPEND_THRESHOLD_EXCEEDED only when the 24h count exceeds 500', async () => {
    h.state.counts.daily = 500;
    expect((await otpRequestPOST(req())).status).toBe(200);
    expect(h.logError).not.toHaveBeenCalledWith('OTP_DAILY_SPEND_THRESHOLD_EXCEEDED', expect.anything());

    h.state.counts.daily = 501;
    expect((await otpRequestPOST(req())).status).toBe(200);
    expect(h.logError).toHaveBeenCalledWith(
      'OTP_DAILY_SPEND_THRESHOLD_EXCEEDED',
      expect.objectContaining({ count: 501, threshold: 500 }),
    );
  });

  it('rejects a failed Turnstile verification', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 200 })),
    );
    const res = await otpRequestPOST(req());
    expect(res.status).toBe(400);
    expect((await json<ErrBody>(res)).error.code).toBe('TURNSTILE_FAILED');
    expect(h.send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- POST /api/auth/otp/verify

describe('POST /api/auth/otp/verify', () => {
  const req = (): Request =>
    post('/api/auth/otp/verify', { challenge_id: CHALLENGE, phone: '9876543210', otp: '123456' });
  const rpcReturns = (data: Row): void => {
    h.rpc = () => ({ data, error: null });
  };

  it('CUSTOMER: sets the session cookie, clears the PIN gate cookie, redirects to /', async () => {
    rpcReturns({ ok: true, pin_required: false, role: 'CUSTOMER' });
    const res = await otpVerifyPOST(req());
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ pin_required: false, role: 'CUSTOMER', redirect_to: '/' });

    const session = cookie(res, SESSION_COOKIE) ?? '';
    expect(session).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43};`));
    expect(session).toContain('HttpOnly');
    expect(session).toContain('Path=/');
    expect(session).toContain('SameSite=Lax');
    expect(session).toContain('Secure');
    expect(session).toContain(`Max-Age=${30 * 24 * 3600}`);
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');

    const call = h.rpcCalls[0];
    expect(call?.name).toBe('rpc_verify_otp_challenge');
    expect(call?.args).toMatchObject({ p_challenge_id: CHALLENGE, p_phone: '+919876543210' });
    expect(call?.args.p_session_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(call?.args.p_otp_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('Staff: clears any prior session cookie and sets a 5-minute Strict PIN gate cookie', async () => {
    rpcReturns({ ok: true, pin_required: true, role: 'OPERATIONS_STAFF' });
    const res = await otpVerifyPOST(req());
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      pin_required: true,
      role: 'OPERATIONS_STAFF',
      redirect_to: '/login?step=pin',
    });
    expect(cookie(res, SESSION_COOKIE)).toMatch(/^__Host-eg_session=;/);
    expect(cookie(res, SESSION_COOKIE)).toContain('Max-Age=0');
    const gate = cookie(res, GATE_COOKIE) ?? '';
    expect(gate).toMatch(new RegExp(`^${GATE_COOKIE}=[A-Za-z0-9_-]{43};`));
    expect(gate).toContain('SameSite=Strict');
    expect(gate).toContain('HttpOnly');
    expect(gate).toContain('Max-Age=300');
  });

  it('maps INVALID_OTP to 401 with attempts_remaining and sets no cookies', async () => {
    rpcReturns({ ok: false, error_code: 'INVALID_OTP', attempts_remaining: 2 });
    const res = await otpVerifyPOST(req());
    expect(res.status).toBe(401);
    const body = await json<ErrBody>(res);
    expect(body.error.code).toBe('INVALID_OTP');
    expect(body.error.details).toEqual({ attempts_remaining: 2 });
    expect(setCookies(res)).toHaveLength(0);
  });

  it('maps ACCOUNT_INACTIVE to a generic 403', async () => {
    rpcReturns({ ok: false, error_code: 'ACCOUNT_INACTIVE' });
    const res = await otpVerifyPOST(req());
    expect(res.status).toBe(403);
    const body = await json<ErrBody>(res);
    expect(body.error.code).toBe('ACCOUNT_INACTIVE');
    expect(body.error.message).toBe('Unable to sign in. Contact support.');
  });
});

// ---------------------------------------------------------------- POST /api/auth/pin/verify

describe('POST /api/auth/pin/verify', () => {
  const NONCE = 'gate-nonce-value';
  const gateHeaders = { cookie: `${GATE_COOKIE}=${NONCE}` };
  const req = (pin: string, headers: Record<string, string> = gateHeaders): Request =>
    post('/api/auth/pin/verify', { pin }, headers);

  const claim = (over: Row = {}): Row => ({
    ok: true,
    challenge_id: 'c1',
    user_id: USER,
    role: 'OPERATIONS_STAFF',
    pin_encrypted: ENC,
    attempts_used: 1,
    attempts_remaining: 4,
    locked_until: null,
    ...over,
  });
  const rpcFlow = (claimResult: Row, complete: Row = { ok: true, role: 'OPERATIONS_STAFF' }): void => {
    h.rpc = (name) => {
      if (name === 'rpc_claim_pin_attempt') return { data: claimResult, error: null };
      if (name === 'rpc_complete_pin_login') return { data: complete, error: null };
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    };
  };
  const completeCalls = (): number => h.rpcCalls.filter((c) => c.name === 'rpc_complete_pin_login').length;
  const gateStamps = (): Recorded[] => h.queries.filter((q) => q.table === 'pin_gate_challenges' && q.op === 'update');

  it('missing PIN gate cookie -> 401 INVALID_PIN_GATE and clears the gate cookie', async () => {
    const res = await pinVerifyPOST(req('123456', {}));
    expect(res.status).toBe(401);
    expect((await json<ErrBody>(res)).error.code).toBe('INVALID_PIN_GATE');
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');
    expect(h.rpcCalls).toHaveLength(0);
  });

  it.each([
    ['OPERATIONS_STAFF', '/admin'],
    ['SUPER_ADMIN', '/admin'],
    ['DELIVERY_PARTNER', '/delivery'],
  ])('valid PIN for %s completes login and redirects to %s', async (role, redirect) => {
    rpcFlow(claim({ role }), { ok: true, role });
    const res = await pinVerifyPOST(req('123456'));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ role, redirect_to: redirect });

    const done = h.rpcCalls.find((c) => c.name === 'rpc_complete_pin_login');
    expect(done?.args.p_nonce_hash).toBe(await sha256Hex(NONCE));
    expect(done?.args.p_session_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');
    const session = cookie(res, SESSION_COOKIE) ?? '';
    expect(session).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43};`));
    expect(session).toContain('HttpOnly');
    expect(session).toContain('Path=/');
    expect(session).toContain(`Max-Age=${12 * 3600}`);
  });

  it.each([1, 2, 3, 4])('wrong PIN on attempt %i -> 401 INVALID_PIN without consuming the challenge', async (n) => {
    rpcFlow(claim({ attempts_used: n, attempts_remaining: 5 - n }));
    const res = await pinVerifyPOST(req('000000'));
    expect(res.status).toBe(401);
    const body = await json<ErrBody>(res);
    expect(body.error.code).toBe('INVALID_PIN');
    expect(body.error.details).toEqual({ attempts_remaining: 5 - n });
    expect(gateStamps()).toHaveLength(0);
    expect(completeCalls()).toBe(0);
    expect(setCookies(res)).toHaveLength(0);
  });

  it('wrong PIN on attempt 5 stamps consumed_at, clears the gate cookie and returns 423', async () => {
    const lockedUntil = '2030-01-01T00:15:00.000Z';
    rpcFlow(claim({ attempts_used: 5, attempts_remaining: 0, locked_until: lockedUntil }));
    const res = await pinVerifyPOST(req('000000'));
    expect(res.status).toBe(423);
    const body = await json<ErrBody>(res);
    expect(body.error.code).toBe('PIN_LOCKED');
    expect(body.error.details).toEqual({ locked_until: lockedUntil, attempts_remaining: 0 });
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');

    const stamps = gateStamps();
    expect(stamps).toHaveLength(1);
    expect(typeof (stamps[0]?.payload as Row).consumed_at).toBe('string');
    expect(hasEq(stamps[0] as Recorded, 'id', 'c1')).toBe(true);
    expect(completeCalls()).toBe(0);
  });

  it('a correct PIN on the 5th claim still succeeds', async () => {
    rpcFlow(claim({ attempts_used: 5, attempts_remaining: 0, locked_until: '2030-01-01T00:15:00.000Z' }));
    const res = await pinVerifyPOST(req('123456'));
    expect(res.status).toBe(200);
    expect(gateStamps()).toHaveLength(0);
  });

  it('already locked (rpc_claim_pin_attempt PIN_LOCKED) -> 423 and clears the gate cookie', async () => {
    rpcFlow({ ok: false, error_code: 'PIN_LOCKED', locked_until: '2030-01-01T00:15:00.000Z', attempts_remaining: 0 });
    const res = await pinVerifyPOST(req('123456'));
    expect(res.status).toBe(423);
    const body = await json<ErrBody>(res);
    expect(body.error.code).toBe('PIN_LOCKED');
    expect(body.error.details).toEqual({ locked_until: '2030-01-01T00:15:00.000Z' });
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');
    expect(gateStamps()).toHaveLength(0);
    expect(completeCalls()).toBe(0);
  });

  it('a PIN encrypted for a different user fails closed (500, no session)', async () => {
    rpcFlow(claim({ user_id: '22222222-2222-4222-8222-222222222222' }));
    const res = await pinVerifyPOST(req('123456'));
    expect(res.status).toBe(500);
    expect(completeCalls()).toBe(0);
    expect(cookie(res, SESSION_COOKIE)).toBeUndefined();
  });
});

// ---------------------------------------------------------------- POST /api/auth/logout

describe('POST /api/auth/logout', () => {
  const authed = { cookie: `${SESSION_COOKIE}=tok` };
  const arrangeSession = (): void => {
    h.state.session = sessionRow();
    h.state.user = userRow();
  };

  it('unauthenticated -> 401 before the body is parsed', async () => {
    const res = await logoutPOST(post('/api/auth/logout', 'definitely not json'));
    expect(res.status).toBe(401);
    expect((await json<ErrBody>(res)).error.code).toBe('UNAUTHENTICATED');
    expect(revokes()).toHaveLength(0);
  });

  it('rejects a forged Origin before authentication', async () => {
    arrangeSession();
    const res = await logoutPOST(post('/api/auth/logout', {}, { ...authed, origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(revokes()).toHaveLength(0);
  });

  it.each([
    ['empty body', undefined],
    ['{ all_devices: false }', { all_devices: false }],
  ])('%s revokes only the current session', async (_label, body) => {
    arrangeSession();
    const res = await logoutPOST(post('/api/auth/logout', body, authed));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });

    const revoked = revokes();
    expect(revoked).toHaveLength(1);
    expect(hasEq(revoked[0] as Recorded, 'id', 's1')).toBe(true);
    expect(hasEq(revoked[0] as Recorded, 'user_id', 'u1')).toBe(false);
    expect(revoked[0]?.filters.some((f) => f.kind === 'is' && f.col === 'revoked_at' && f.val === null)).toBe(true);
    expect(cookie(res, SESSION_COOKIE)).toContain('Max-Age=0');
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');
  });

  it('{ all_devices: true } revokes every active session for the user', async () => {
    arrangeSession();
    const res = await logoutPOST(post('/api/auth/logout', { all_devices: true }, authed));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });

    const revoked = revokes();
    expect(revoked).toHaveLength(1);
    expect(hasEq(revoked[0] as Recorded, 'user_id', 'u1')).toBe(true);
    expect(hasEq(revoked[0] as Recorded, 'id', 's1')).toBe(false);
    expect(cookie(res, SESSION_COOKIE)).toContain('Max-Age=0');
    expect(cookie(res, GATE_COOKIE)).toContain('Max-Age=0');
  });

  it('rejects unknown body keys with 400 and revokes nothing', async () => {
    arrangeSession();
    const res = await logoutPOST(post('/api/auth/logout', { all_devices: true, role: 'SUPER_ADMIN' }, authed));
    expect(res.status).toBe(400);
    expect(revokes()).toHaveLength(0);
  });
});
