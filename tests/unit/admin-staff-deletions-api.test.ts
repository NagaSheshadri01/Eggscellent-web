import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
let insertError: { code: string; message: string } | null = null;
const orFilters: string[] = [];
const updates: Array<{ table: string; payload: Row; filters: Row }> = [];
const rpc = vi.fn();

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const eqs: Row = {};
  const orders: Array<[string, boolean]> = [];
  let mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  let payload: Row = {};
  let head = false;
  let max = Infinity;
  const run = () => {
    const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (mode === 'insert') {
      if (insertError) return { data: null, error: insertError };
      const row = { created_at: '2026-01-01T00:00:00Z', ...payload };
      (store[table] ??= []).push(row);
      return { data: row, error: null };
    }
    if (mode === 'upsert') {
      const list = (store[table] ??= []);
      if (!list.some((r) => r.user_id === payload.user_id)) list.push({ ...payload });
      return { data: null, error: null };
    }
    if (mode === 'update') {
      updates.push({ table, payload, filters: { ...eqs } });
      for (const r of rows) Object.assign(r, payload);
      return { data: rows[0] ?? null, error: null };
    }
    let out = rows.map((r) => ({ ...r }));
    for (const [c, asc] of [...orders].reverse()) {
      out = out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
    }
    if (head) return { data: null, count: out.length, error: null };
    return { data: out.slice(0, max), error: null };
  };
  const q: any = {
    select: (_c?: string, o?: { head?: boolean }) => ((head = !!o?.head), q),
    insert: (p: Row) => ((mode = 'insert'), (payload = p), q),
    update: (p: Row) => ((mode = 'update'), (payload = p), q),
    upsert: (p: Row) => ((mode = 'upsert'), (payload = p), q),
    eq: (c: string, v: unknown) => ((eqs[c] = v), filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    or: (expr: string) => (orFilters.push(expr), q),
    order: (c: string, o: { ascending: boolean }) => (orders.push([c, o.ascending]), q),
    limit: (n: number) => ((max = n), q),
    single: () => Promise.resolve(run()),
    maybeSingle: () => {
      const r = run() as { data: Row[] | Row | null; error: unknown };
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({ from: builder, rpc: (...a: unknown[]) => rpc(...a) }),
}));
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));
const writeAuditLog = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/server/domain/export.service', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLog(...a) }));
const checkBlockers = vi.fn();
vi.mock('@/server/domain/account.service', () => ({
  checkAccountDeletionBlockers: (...a: unknown[]) => checkBlockers(...a),
}));
vi.mock('@/server/domain/admin-orders.service', () => ({
  sanitizeSearchTerm: (raw: string) =>
    raw.replace(/[,()\\"*]/g, '').trim().replace(/[%_]/g, (c) => `\\${c}`),
}));

import { GET as staffGET, POST as staffPOST } from '@/app/api/admin/staff/route';
import { PATCH as staffPATCH } from '@/app/api/admin/staff/[id]/route';
import { POST as revealPOST } from '@/app/api/admin/staff/[id]/reveal-pin/route';
import { GET as deletionsGET } from '@/app/api/admin/deletions/route';
import { POST as approvePOST } from '@/app/api/admin/deletions/[id]/approve/route';
import { approveAccountDeletion, listPendingAccountDeletions } from '@/server/domain/admin-staff.service';
import { decryptPin, encryptPin } from '@/server/auth/pinCrypto';
import { hashPhoneRestriction } from '@/server/auth/otp.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
process.env.PIN_ENCRYPTION_KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.PHONE_RESTRICTION_HMAC_KEY = 'test-phone-hmac-key';
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN2 = 'aaaaaaaa-aaaa-4aaa-8aaa-bbbbbbbbbbbb';
const RIDER = '11111111-1111-4111-8111-111111111111';
const CUST = '22222222-2222-4222-8222-222222222222';
const CUST2 = '33333333-3333-4333-8333-333333333333';
const MISSING = '99999999-9999-4999-8999-999999999999';
let role = 'SUPER_ADMIN';
const actor = { userId: ADMIN, role: 'SUPER_ADMIN' as const };
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const auditActions = () => writeAuditLog.mock.calls.map((c) => (c[0] as Row).action);
const staffRpcCalls = () => rpc.mock.calls.filter((c) => c[0] === 'rpc_admin_update_staff').map((c) => c[1] as Row);

/** Faithful in-memory emulation of public.rpc_admin_update_staff (0008). */
function emulateUpdateStaff(a: Row) {
  const fail = (message: string) => ({ data: null, error: { code: 'P0001', message } });
  const users = store.users ?? [];
  const actorRow = users.find((u) => u.id === a.p_actor_user_id);
  if (!actorRow || actorRow.role !== 'SUPER_ADMIN' || !actorRow.is_active || actorRow.anonymized_at) {
    return fail('FORBIDDEN: Only an active SUPER_ADMIN can update staff accounts.');
  }
  const t = users.find((u) => u.id === a.p_target_user_id && (u.anonymized_at ?? null) === null);
  if (!t) return fail('NOT_FOUND: Staff account not found.');
  if (t.role === 'CUSTOMER') return fail('VALIDATION_ERROR: Use the customer COD block control in public.users.');
  const newRole = a.p_role ?? t.role;
  const newActive = a.p_is_active ?? t.is_active;
  const loses = newActive === false || newRole !== 'SUPER_ADMIN';
  if (a.p_actor_user_id === a.p_target_user_id && loses) {
    return fail('SELF_LOCKOUT_FORBIDDEN: You cannot deactivate or demote your own Super Admin account.');
  }
  if (t.role === 'SUPER_ADMIN' && t.is_active && loses) {
    const others = users.filter((u) => u.id !== t.id && u.role === 'SUPER_ADMIN' && u.is_active && !u.anonymized_at);
    if (others.length === 0) return fail('SOLE_SUPER_ADMIN_REQUIRED: Cannot deactivate or demote the last active Super Admin.');
  }
  const revoke = a.p_pin_encrypted !== undefined || newRole !== t.role || newActive === false;
  Object.assign(t, {
    role: newRole,
    is_active: newActive,
    ...(a.p_full_name !== undefined ? { full_name: a.p_full_name } : {}),
    ...(a.p_pin_encrypted !== undefined
      ? { pin_encrypted: a.p_pin_encrypted, pin_failed_attempts: 0, pin_locked_until: null }
      : {}),
  });
  const now = new Date().toISOString();
  if (revoke) {
    for (const s of store.user_sessions ?? []) if (s.user_id === t.id && s.revoked_at === null) s.revoked_at = now;
    for (const c of store.pin_gate_challenges ?? []) if (c.user_id === t.id && c.consumed_at === null) c.consumed_at = now;
  }
  (store.security_audit_logs ??= []).push({ action: 'STAFF_ACCOUNT_UPDATED', actor_user_id: a.p_actor_user_id, target_id: t.id });
  const { pin_encrypted: _omit, ...staff } = t;
  return { data: { staff, sessions_revoked: revoke, revoked_sessions_count: 0, revoked_challenges_count: 0 }, error: null };
}

beforeEach(async () => {
  vi.clearAllMocks();
  insertError = null;
  orFilters.length = 0;
  updates.length = 0;
  role = 'SUPER_ADMIN';
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919876543210', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  const base = { is_active: true, cod_blocked: false, pin_failed_attempts: 0, pin_locked_until: null, anonymized_at: null, deletion_requested_at: null };
  store.users = [
    { ...base, id: ADMIN, phone: '+919000000001', full_name: 'Root', role: 'SUPER_ADMIN', pin_encrypted: await encryptPin('111111', ADMIN), created_at: '1' },
    { ...base, id: RIDER, phone: '+919000000002', full_name: 'Rider', role: 'DELIVERY_PARTNER', pin_encrypted: await encryptPin('654321', RIDER), pin_failed_attempts: 5, pin_locked_until: '2999-01-01T00:00:00Z', created_at: '2' },
    { ...base, id: CUST, phone: '+919000000003', full_name: 'Cust', role: 'CUSTOMER', pin_encrypted: null, created_at: '3' },
    { ...base, id: CUST2, phone: '+919000000004', full_name: 'Gone', role: 'CUSTOMER', pin_encrypted: null, created_at: '4', cod_blocked: true, deletion_requested_at: '2026-12-01T00:00:00Z' },
  ];
  store.user_sessions = [
    { user_id: RIDER, revoked_at: null },
    { user_id: ADMIN, revoked_at: null },
  ];
  store.pin_gate_challenges = [{ user_id: RIDER, consumed_at: null }];
  store.wallets = [];
  checkBlockers.mockResolvedValue({ can_request: true, blockers: [] });
  rpc.mockImplementation(async (name: string, args: Row) =>
    name === 'rpc_admin_update_staff' ? emulateUpdateStaff(args) : { data: { ok: true }, error: null },
  );
});

describe('GET/POST /api/admin/staff', () => {
  it('lists staff without any PIN material', async () => {
    const res = await staffGET(req('GET', '/api/admin/staff'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.users).toHaveLength(2);
    for (const u of body.users) {
      expect(u).not.toHaveProperty('pin_encrypted');
      expect(u).not.toHaveProperty('pin');
    }
    expect(body.users.find((u: Row) => u.id === RIDER).is_pin_locked).toBe(true);
    expect(JSON.stringify(body)).not.toContain('v1:');
  });

  it('lists customers with sanitized search', async () => {
    const res = await staffGET(req('GET', '/api/admin/staff?view=customers&q=a,b(c)%25&limit=500'));
    expect(res.status).toBe(400);
    const ok = await staffGET(req('GET', '/api/admin/staff?view=customers&q=a,b(c)%25&limit=10'));
    expect(ok.status).toBe(200);
    expect((await json(ok)).users.every((u: Row) => u.role === 'CUSTOMER')).toBe(true);
    expect(orFilters[0]).toBe('phone.ilike.%abc\\%%,full_name.ilike.%abc\\%%');
  });

  it('creates staff with AAD-bound PIN and audits without PIN', async () => {
    const res = await staffPOST(req('POST', '/api/admin/staff', { phone: '9876543210', full_name: 'New Rider', role: 'DELIVERY_PARTNER', pin: '123456' }));
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.staff).not.toHaveProperty('pin_encrypted');
    const row = store.users!.find((u) => u.id === body.staff.id)!;
    expect(await decryptPin(row.pin_encrypted, row.id)).toBe('123456');
    await expect(decryptPin(row.pin_encrypted, ADMIN)).rejects.toThrow();
    const log = writeAuditLog.mock.calls[0]![0] as Row;
    expect(log.action).toBe('STAFF_ACCOUNT_CREATED');
    expect(JSON.stringify(log)).not.toContain('123456');
    expect(store.wallets).toHaveLength(1);
  });

  it('maps duplicate phone to 409', async () => {
    insertError = { code: '23505', message: 'duplicate key value violates unique constraint users_phone_key' };
    const res = await staffPOST(req('POST', '/api/admin/staff', { phone: '9876543210', full_name: 'X', role: 'OPERATIONS_STAFF', pin: '123456' }));
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('DUPLICATE_PHONE');
    expect(JSON.stringify(body)).not.toContain('users_phone_key');
  });

  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('rejects %s with 403', async (r) => {
    role = r;
    expect((await staffGET(req('GET', '/api/admin/staff'))).status).toBe(403);
    expect((await staffPOST(req('POST', '/api/admin/staff', {}))).status).toBe(403);
  });

  it('rejects unauth, CSRF, oversize, unknown keys', async () => {
    const good = { phone: '9876543210', full_name: 'X', role: 'OPERATIONS_STAFF', pin: '123456' };
    role = 'NONE';
    expect((await staffPOST(req('POST', '/api/admin/staff', good))).status).toBe(401);
    role = 'SUPER_ADMIN';
    expect((await staffPOST(req('POST', '/api/admin/staff', good, { origin: 'https://evil.test' }))).status).toBe(403);
    expect((await staffPOST(req('POST', '/api/admin/staff', { ...good, full_name: 'x'.repeat(5000) }))).status).toBe(413);
    expect((await staffPOST(req('POST', '/api/admin/staff', { ...good, extra: 1 }))).status).toBe(400);
  });
});

describe('PATCH /api/admin/staff/[id]', () => {
  it('PIN update re-encrypts, clears lockout, revokes sessions and challenges', async () => {
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { pin: '222222' }), ctx(RIDER));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.sessions_revoked).toBe(1);
    expect(body.staff).not.toHaveProperty('pin_encrypted');
    const row = store.users!.find((u) => u.id === RIDER)!;
    expect(await decryptPin(row.pin_encrypted, RIDER)).toBe('222222');
    expect(row.pin_failed_attempts).toBe(0);
    expect(row.pin_locked_until).toBeNull();
    expect(store.user_sessions!.find((s) => s.user_id === RIDER)!.revoked_at).not.toBeNull();
    expect(store.pin_gate_challenges![0]!.consumed_at).not.toBeNull();
    const args = staffRpcCalls();
    expect(args).toHaveLength(1);
    expect(Object.keys(args[0]!).sort()).toEqual(['p_actor_user_id', 'p_pin_encrypted', 'p_target_user_id']);
    expect(args[0]).toMatchObject({ p_actor_user_id: ADMIN, p_target_user_id: RIDER });
    expect(String(args[0]!.p_pin_encrypted).startsWith('v1:')).toBe(true);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('222222');
    expect(JSON.stringify(body)).not.toContain('222222');
    // The RPC writes STAFF_ACCOUNT_UPDATED atomically; the service must not duplicate it.
    expect(auditActions()).not.toContain('STAFF_ACCOUNT_UPDATED');
  });

  it('omits undefined optional params and forwards the client IP', async () => {
    await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { full_name: 'Renamed' }, { 'x-forwarded-for': '1.2.3.4' }), ctx(RIDER));
    expect(staffRpcCalls()[0]).toEqual({
      p_actor_user_id: ADMIN,
      p_target_user_id: RIDER,
      p_full_name: 'Renamed',
      p_ip_address: '1.2.3.4',
    });
    await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { role: 'OPERATIONS_STAFF', is_active: true }), ctx(RIDER));
    expect(staffRpcCalls()[1]).toEqual({
      p_actor_user_id: ADMIN,
      p_target_user_id: RIDER,
      p_role: 'OPERATIONS_STAFF',
      p_is_active: true,
    });
  });

  it('role change and deactivation revoke sessions', async () => {
    await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { role: 'OPERATIONS_STAFF' }), ctx(RIDER));
    expect(store.user_sessions!.find((s) => s.user_id === RIDER)!.revoked_at).not.toBeNull();
    store.user_sessions![0]!.revoked_at = null;
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { is_active: false }), ctx(RIDER));
    expect((await json(res)).sessions_revoked).toBe(1);
    expect(store.user_sessions![0]!.revoked_at).not.toBeNull();
  });

  it('name-only change does not revoke', async () => {
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { full_name: 'Renamed' }), ctx(RIDER));
    expect((await json(res)).sessions_revoked).toBe(0);
    expect(store.user_sessions![0]!.revoked_at).toBeNull();
  });

  it('blocks self-deactivation and self-demotion', async () => {
    for (const body of [{ is_active: false }, { role: 'OPERATIONS_STAFF' }]) {
      const res = await staffPATCH(req('PATCH', `/api/admin/staff/${ADMIN}`, body), ctx(ADMIN));
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('SELF_LOCKOUT_FORBIDDEN');
    }
  });

  it('allows removing a SUPER_ADMIN when another active one exists', async () => {
    store.users!.push({ id: ADMIN2, phone: '+919000000009', full_name: 'Two', role: 'SUPER_ADMIN', is_active: true, anonymized_at: null, pin_encrypted: null, pin_locked_until: null, created_at: '9' });
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${ADMIN2}`, { is_active: false }), ctx(ADMIN2));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.sessions_revoked).toBe(1);
    expect(body.staff.is_active).toBe(false);
  });

  it.each([
    ['SOLE_SUPER_ADMIN_REQUIRED: Cannot demote; 0 rows in public.users', 409, 'SOLE_SUPER_ADMIN_REQUIRED'],
    ['SELF_LOCKOUT_FORBIDDEN: blocked in public.users', 409, 'SELF_LOCKOUT_FORBIDDEN'],
    ['FORBIDDEN: actor not active in public.users', 403, 'FORBIDDEN'],
    ['VALIDATION_ERROR: bad payload in public.users', 400, 'VALIDATION_ERROR'],
    ['NOT_FOUND: no row in public.users', 404, 'NOT_FOUND'],
    ['deadlock detected on relation public.users', 500, 'INTERNAL_ERROR'],
  ])('maps RPC error "%s" to %i %s with zero SQL leak', async (message, status, code) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message } });
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { role: 'OPERATIONS_STAFF' }), ctx(RIDER));
    expect(res.status).toBe(status);
    const body = await json(res);
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain('public.users');
  });

  it('rejects a malformed RPC result with 500', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { full_name: 'Renamed' }), ctx(RIDER));
    expect(res.status).toBe(500);
  });

  it('toggles customer cod_blocked and rejects non-customers', async () => {
    const res = await staffPATCH(req('PATCH', `/api/admin/staff/${CUST}`, { cod_blocked: true, reason: 'Repeated rejection' }), ctx(CUST));
    expect(res.status).toBe(200);
    expect((await json(res)).customer.cod_blocked).toBe(true);
    expect(auditActions()).toContain('CUSTOMER_COD_BLOCK_UPDATED');
    const bad = await staffPATCH(req('PATCH', `/api/admin/staff/${RIDER}`, { cod_blocked: true, reason: 'nope nope' }), ctx(RIDER));
    expect(bad.status).toBe(400);
  });

  it('rejects staff-style update on customer, bad id, missing user', async () => {
    expect((await staffPATCH(req('PATCH', `/api/admin/staff/${CUST}`, { full_name: 'x' }), ctx(CUST))).status).toBe(400);
    expect((await staffPATCH(req('PATCH', '/api/admin/staff/bad', { full_name: 'x' }), ctx('bad'))).status).toBe(400);
    expect((await staffPATCH(req('PATCH', `/api/admin/staff/${MISSING}`, { full_name: 'x' }), ctx(MISSING))).status).toBe(404);
  });
});

describe('POST /api/admin/staff/[id]/reveal-pin', () => {
  it('reveals exact PIN and audits without it', async () => {
    const res = await revealPOST(req('POST', `/api/admin/staff/${RIDER}/reveal-pin`), ctx(RIDER));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ user_id: RIDER, pin: '654321' });
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(store.security_audit_logs).toHaveLength(1);
    const log = store.security_audit_logs![0]!;
    expect(log).toMatchObject({
      actor_user_id: ADMIN,
      actor_role: 'SUPER_ADMIN',
      action: 'STAFF_PIN_REVEALED',
      target_type: 'user',
      target_id: RIDER,
      metadata_json: { target_role: 'DELIVERY_PARTNER' },
      ip_address: null,
    });
    expect(JSON.stringify(log)).not.toContain('654321');
  });

  it('fails closed with 500 AUDIT_LOG_FAILED and zero plaintext PIN when the audit insert fails', async () => {
    insertError = { code: '08006', message: 'connection failure writing public.security_audit_logs' };
    const res = await revealPOST(req('POST', `/api/admin/staff/${RIDER}/reveal-pin`), ctx(RIDER));
    expect(res.status).toBe(500);
    const raw = await res.text();
    expect((JSON.parse(raw) as Row).error.code).toBe('AUDIT_LOG_FAILED');
    expect(raw).not.toContain('654321');
    expect(raw).not.toContain('security_audit_logs');
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('rejects customer, missing, wrong role, CSRF', async () => {
    expect((await revealPOST(req('POST', `/x`), ctx(CUST))).status).toBe(400);
    expect((await revealPOST(req('POST', `/x`), ctx(MISSING))).status).toBe(404);
    expect((await revealPOST(req('POST', `/x`, undefined, { origin: 'https://evil.test' }), ctx(RIDER))).status).toBe(403);
    role = 'OPERATIONS_STAFF';
    expect((await revealPOST(req('POST', `/x`), ctx(RIDER))).status).toBe(403);
  });
});

describe('DPDP deletion service', () => {
  it('lists pending deletions with blockers, banner and no PIN', async () => {
    checkBlockers.mockResolvedValue({ can_request: false, blockers: [{ code: 'OPEN_ORDERS', count: 1, message: 'x' }] });
    const out = await listPendingAccountDeletions();
    expect(checkBlockers).toHaveBeenCalledWith(CUST2);
    expect(out.requests).toHaveLength(1);
    expect(out.requests[0]!.can_approve).toBe(false);
    expect(out.warning_banner).toContain('14 days');
    expect(out.requests[0]).not.toHaveProperty('pin_encrypted');
  });

  it('computes HMAC only for cod_blocked and calls the RPC', async () => {
    const out = await approveAccountDeletion(actor, CUST2, { confirm_no_recent_pg_refund_or_debit: true }, '1.2.3.4');
    expect(rpc).toHaveBeenCalledWith('rpc_approve_account_deletion', {
      p_actor_user_id: ADMIN,
      p_target_user_id: CUST2,
      p_phone_restriction_hash: await hashPhoneRestriction('+919000000004'),
      p_ip_address: '1.2.3.4',
    });
    expect(out.cod_blocked_hash_stored).toBe(true);
    const log = writeAuditLog.mock.calls[0]![0] as Row;
    expect(log.action).toBe('ACCOUNT_DELETION_APPROVED');
    expect(JSON.stringify(log)).not.toContain('9000000004');

    rpc.mockClear();
    store.users!.find((u) => u.id === CUST)!.deletion_requested_at = '2026-12-02T00:00:00Z';
    await approveAccountDeletion(actor, CUST, { confirm_no_recent_pg_refund_or_debit: true });
    expect(rpc.mock.calls[0]![1]).toEqual({ p_actor_user_id: ADMIN, p_target_user_id: CUST });
  });

  it('maps blocker RPC errors to 409 without SQL leak', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'BLOCKED_OPEN_ORDERS: Customer has 2 open order(s)' } });
    await expect(approveAccountDeletion(actor, CUST2, { confirm_no_recent_pg_refund_or_debit: true })).rejects.toMatchObject({
      status: 409,
      code: 'BLOCKED_OPEN_ORDERS',
    });
  });

  it('rejects no pending request, non-customer, missing', async () => {
    const input = { confirm_no_recent_pg_refund_or_debit: true as const };
    await expect(approveAccountDeletion(actor, CUST, input)).rejects.toMatchObject({ status: 409, code: 'NO_PENDING_DELETION_REQUEST' });
    await expect(approveAccountDeletion(actor, RIDER, input)).rejects.toMatchObject({ status: 400 });
    await expect(approveAccountDeletion(actor, MISSING, input)).rejects.toMatchObject({ status: 404 });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/deletions', () => {
  it('returns the queue with blockers, banner, no PIN and no-store', async () => {
    checkBlockers.mockResolvedValue({ can_request: false, blockers: [{ code: 'OPEN_ORDERS', count: 1, message: 'x' }] });
    const res = await deletionsGET(req('GET', '/api/admin/deletions'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.warning_banner).toContain('14 days');
    expect(body.requests).toHaveLength(1);
    expect(body.requests[0].id).toBe(CUST2);
    expect(body.requests[0].can_approve).toBe(false);
    expect(body.requests[0].blockers).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('pin_encrypted');
  });

  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('rejects %s with 403', async (r) => {
    role = r;
    expect((await deletionsGET(req('GET', '/api/admin/deletions'))).status).toBe(403);
  });

  it('rejects unauthenticated with 401', async () => {
    role = 'NONE';
    expect((await deletionsGET(req('GET', '/api/admin/deletions'))).status).toBe(401);
  });
});

describe('POST /api/admin/deletions/[id]/approve', () => {
  const url = (id: string) => `/api/admin/deletions/${id}/approve`;
  const ok = { confirm_no_recent_pg_refund_or_debit: true };

  it('approves a cod_blocked customer with salted hash and no raw phone in audit', async () => {
    const res = await approvePOST(req('POST', url(CUST2), ok, { 'x-forwarded-for': '1.2.3.4' }), ctx(CUST2));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const args = rpc.mock.calls[0]![1] as Row;
    expect(args.p_phone_restriction_hash).toBe(await hashPhoneRestriction('+919000000004'));
    expect(args.p_actor_user_id).toBe(ADMIN);
    expect(auditActions()).toContain('ACCOUNT_DELETION_APPROVED');
    expect(JSON.stringify(writeAuditLog.mock.calls)).not.toContain('9000000004');
  });

  it('omits the hash when cod_blocked is false', async () => {
    store.users!.find((u) => u.id === CUST)!.deletion_requested_at = '2026-12-02T00:00:00Z';
    const res = await approvePOST(req('POST', url(CUST), ok), ctx(CUST));
    expect(res.status).toBe(200);
    expect(rpc.mock.calls[0]![1]).not.toHaveProperty('p_phone_restriction_hash');
  });

  it.each([
    ['false', { confirm_no_recent_pg_refund_or_debit: false }],
    ['missing', {}],
    ['unknown key', { ...ok, extra: 1 }],
  ])('rejects %s confirmation with 400', async (_n, body) => {
    const res = await approvePOST(req('POST', url(CUST2), body), ctx(CUST2));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects >2 KB body with 413', async () => {
    const res = await approvePOST(req('POST', url(CUST2), { ...ok, pad: 'x'.repeat(3000) }), ctx(CUST2));
    expect(res.status).toBe(413);
    expect((await json(res)).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects invalid uuid with 400', async () => {
    expect((await approvePOST(req('POST', url('bad'), ok), ctx('bad'))).status).toBe(400);
  });

  it('returns 404 for missing and already-anonymized users', async () => {
    expect((await approvePOST(req('POST', url(MISSING), ok), ctx(MISSING))).status).toBe(404);
    store.users!.find((u) => u.id === CUST2)!.anonymized_at = '2026-12-10T00:00:00Z';
    expect((await approvePOST(req('POST', url(CUST2), ok), ctx(CUST2))).status).toBe(404);
  });

  it('returns 409 when no deletion request is pending', async () => {
    const res = await approvePOST(req('POST', url(CUST), ok), ctx(CUST));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('NO_PENDING_DELETION_REQUEST');
  });

  it('maps RPC BLOCKED_* to 409 without SQL leak', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'BLOCKED_NONZERO_WALLET: balance 500 in public.wallets' } });
    const res = await approvePOST(req('POST', url(CUST2), ok), ctx(CUST2));
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('BLOCKED_NONZERO_WALLET');
    expect(JSON.stringify(body)).not.toContain('public.wallets');
  });

  it('rejects CSRF, wrong roles and unauthenticated', async () => {
    expect((await approvePOST(req('POST', url(CUST2), ok, { origin: 'https://evil.test' }), ctx(CUST2))).status).toBe(403);
    for (const r of ['OPERATIONS_STAFF', 'CUSTOMER']) {
      role = r;
      expect((await approvePOST(req('POST', url(CUST2), ok), ctx(CUST2))).status).toBe(403);
    }
    role = 'NONE';
    expect((await approvePOST(req('POST', url(CUST2), ok), ctx(CUST2))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
