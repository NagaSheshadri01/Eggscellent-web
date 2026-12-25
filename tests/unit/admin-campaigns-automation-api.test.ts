import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const inserts: Array<{ table: string; payload: Row }> = [];
const rpc = vi.fn();

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const orders: Array<[string, boolean]> = [];
  let mode: 'select' | 'insert' | 'update' = 'select';
  let payload: Row = {};
  let head = false;
  let max = Infinity;
  const run = () => {
    if (mode === 'insert') {
      const row = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', created_at: '2026-01-01T00:00:00Z', ...payload };
      (store[table] ??= []).push(row);
      inserts.push({ table, payload });
      return { data: row, error: null };
    }
    const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (mode === 'update') {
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
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    gt: (c: string, v: string) => (filters.push((r) => r[c] > v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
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
vi.mock('@/server/http/redact', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  redactString: (s: string) => s.replace(/Bearer\s+\S+/g, 'Bearer [REDACTED]'),
}));
const writeAuditLog = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/server/domain/export.service', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLog(...a) }));
let cronEnv: Record<string, unknown> | null = null;
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => {
    if (!cronEnv) throw new Error('no cloudflare context');
    return { env: cronEnv };
  },
}));

import { GET as listGET, POST as createPOST } from '@/app/api/admin/campaigns/route';
import { PATCH as togglePATCH } from '@/app/api/admin/campaigns/[id]/route';
import { POST as sendPOST } from '@/app/api/admin/campaigns/[id]/send/route';
import {
  listAutomationSchedules,
  resolveMorningCutoffTargetDate,
  runAutomationJob,
  updateAutomationSchedule,
} from '@/server/domain/admin-automation.service';
import { GET as automationGET } from '@/app/api/admin/automation/route';
import { PATCH as automationPATCH } from '@/app/api/admin/automation/[job_key]/route';
import { POST as automationRunPOST } from '@/app/api/admin/automation/[job_key]/run/route';
import { HttpError } from '@/server/http/errors';
import type { AutomationJobKey } from '@/shared/schemas/admin-config';
import { addIstDays, formatIstDate } from '@/shared/utils/istTime';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAMP = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MISSING = '99999999-9999-4999-8999-999999999999';
const actor = { userId: ADMIN, role: 'SUPER_ADMIN' as const };
let role = 'SUPER_ADMIN';
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const auditActions = () => writeAuditLog.mock.calls.map((c) => (c[0] as Row).action);
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const validCampaign = {
  name: 'Promo',
  channel: 'BOTH',
  template_name: 'promo_v1',
  message_body: 'Hello',
  schedule_type: 'INSTANT',
};

beforeEach(() => {
  vi.clearAllMocks();
  cronEnv = null;
  inserts.length = 0;
  role = 'SUPER_ADMIN';
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919876543210', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  store.notification_campaigns = [
    { id: CAMP, name: 'C', channel: 'IN_APP', is_enabled: true, filter_json: {}, created_at: '2026-01-01' },
    { id: uid(500), name: 'Off', channel: 'IN_APP', is_enabled: false, filter_json: {}, created_at: '2026-01-02' },
  ];
  store.users = [];
  store.automation_schedules = [
    { job_key: 'PG_EXPIRY', is_enabled: true, config_json: { timeout_minutes: 15 } },
    { job_key: 'MORNING_CUTOFF', is_enabled: true, config_json: {} },
    { job_key: 'WHATSAPP_OUTBOX', is_enabled: true, config_json: { batch_size: 10 } },
    { job_key: 'POD_CLEANUP', is_enabled: true, config_json: { retention_days: 30 } },
    { job_key: 'DB_HYGIENE_CLEANUP', is_enabled: true, config_json: { last_db_size_bytes: 400 * 1024 * 1024 } },
  ];
  store.notification_outbox = [];
  rpc.mockResolvedValue({ data: { ok: true, in_app_inserted: 3, outbox_inserted: 2 }, error: null });
});

describe('GET/POST /api/admin/campaigns', () => {
  it('lists campaigns', async () => {
    const res = await listGET(req('GET', '/api/admin/campaigns'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).campaigns).toHaveLength(2);
  });

  it('previews across >500 users with opt-in/anonymized filtering and no insert', async () => {
    for (let i = 1; i <= 1100; i += 1) {
      store.users!.push({
        id: uid(i),
        role: 'CUSTOMER',
        is_active: true,
        anonymized_at: null,
        deletion_requested_at: null,
        marketing_whatsapp_opt_in: i % 2 === 0,
      });
    }
    store.users!.push({ id: uid(2000), role: 'CUSTOMER', is_active: true, anonymized_at: 'x', deletion_requested_at: null, marketing_whatsapp_opt_in: true });
    const res = await createPOST(req('POST', '/api/admin/campaigns?preview=1', { channel: 'BOTH', filter_json: {} }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.in_app_recipient_count).toBe(1100);
    expect(body.whatsapp_recipient_count).toBe(550);
    expect(body.per_message_cost_paise).toBe(88);
    expect(body.estimated_whatsapp_cost_paise).toBe(550 * 88);
    expect(inserts.filter((i) => i.table === 'notification_campaigns')).toHaveLength(0);
  });

  it('creates a campaign and audits', async () => {
    const res = await createPOST(req('POST', '/api/admin/campaigns', validCampaign));
    expect(res.status).toBe(201);
    expect(auditActions()).toContain('NOTIFICATION_CAMPAIGN_CREATED');
    expect(inserts.some((i) => i.table === 'notification_campaigns' && i.payload.created_by === ADMIN)).toBe(true);
  });

  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('rejects %s with 403', async (r) => {
    role = r;
    expect((await createPOST(req('POST', '/api/admin/campaigns', validCampaign))).status).toBe(403);
    expect((await listGET(req('GET', '/api/admin/campaigns'))).status).toBe(403);
  });

  it('rejects unauth, CSRF, oversize and unknown keys', async () => {
    role = 'NONE';
    expect((await listGET(req('GET', '/api/admin/campaigns'))).status).toBe(401);
    role = 'SUPER_ADMIN';
    expect((await createPOST(req('POST', '/api/admin/campaigns', validCampaign, { origin: 'https://evil.test' }))).status).toBe(403);
    expect((await createPOST(req('POST', '/api/admin/campaigns', { ...validCampaign, message_body: 'x'.repeat(17000) }))).status).toBe(413);
    expect((await createPOST(req('POST', '/api/admin/campaigns', { ...validCampaign, extra: 1 }))).status).toBe(400);
  });
});

describe('PATCH /api/admin/campaigns/[id]', () => {
  it('toggles and audits', async () => {
    const res = await togglePATCH(req('PATCH', `/api/admin/campaigns/${CAMP}`, { is_enabled: false }), ctx(CAMP));
    expect(res.status).toBe(200);
    expect(store.notification_campaigns![0]!.is_enabled).toBe(false);
    expect(auditActions()).toContain('NOTIFICATION_CAMPAIGN_UPDATED');
  });
  it('404 / 403 / CSRF / bad uuid', async () => {
    expect((await togglePATCH(req('PATCH', `/api/admin/campaigns/${MISSING}`, { is_enabled: true }), ctx(MISSING))).status).toBe(404);
    expect((await togglePATCH(req('PATCH', '/x', { is_enabled: true }), ctx('nope'))).status).toBe(400);
    expect((await togglePATCH(req('PATCH', '/x', { is_enabled: true }, { origin: 'https://evil.test' }), ctx(CAMP))).status).toBe(403);
    role = 'OPERATIONS_STAFF';
    expect((await togglePATCH(req('PATCH', '/x', { is_enabled: true }), ctx(CAMP))).status).toBe(403);
  });
});

describe('POST /api/admin/campaigns/[id]/send', () => {
  it('invokes rpc_fanout_campaign and audits', async () => {
    const res = await sendPOST(req('POST', `/api/admin/campaigns/${CAMP}/send`), ctx(CAMP));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('rpc_fanout_campaign', { p_campaign_id: CAMP, p_actor_user_id: ADMIN });
    expect(auditActions()).toContain('NOTIFICATION_CAMPAIGN_SENT');
  });
  it('409 disabled, 404 missing, safe RPC error, 403, CSRF', async () => {
    const off = uid(500);
    const r1 = await sendPOST(req('POST', '/x'), ctx(off));
    expect(r1.status).toBe(409);
    expect((await json(r1)).error.code).toBe('CAMPAIGN_DISABLED');
    expect((await sendPOST(req('POST', '/x'), ctx(MISSING))).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'duplicate key value violates constraint "secret_table_pkey"' } });
    const r2 = await sendPOST(req('POST', '/x'), ctx(CAMP));
    expect(r2.status).toBe(500);
    expect(JSON.stringify(await json(r2))).not.toContain('secret_table');
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'VALIDATION_ERROR: template_name is required' } });
    expect((await sendPOST(req('POST', '/x'), ctx(CAMP))).status).toBe(400);
    expect((await sendPOST(req('POST', '/x', undefined, { origin: 'https://evil.test' }), ctx(CAMP))).status).toBe(403);
    role = 'OPERATIONS_STAFF';
    expect((await sendPOST(req('POST', '/x'), ctx(CAMP))).status).toBe(403);
  });
});

describe('automation service', () => {
  it('lists jobs with dead-letter and DB size badges', async () => {
    store.notification_outbox = Array.from({ length: 11 }, (_, i) => ({ id: String(i), status: 'FAILED' }));
    const out = await listAutomationSchedules(new Date('2026-12-25T10:00:00Z'));
    expect(out.jobs.map((j) => j.job_key)).toEqual(['DB_HYGIENE_CLEANUP', 'MORNING_CUTOFF', 'PG_EXPIRY', 'POD_CLEANUP', 'WHATSAPP_OUTBOX']);
    expect(out.badges.whatsapp_dead_letter_failed_count).toBe(11);
    expect(out.badges.whatsapp_dead_letter_alert).toBe(true);
    expect(out.badges.db_size_alert).toBe(true);
    expect(out.morning_cutoff_window.default_target_date).toBe('2026-12-26');
    expect(out.morning_cutoff_window.can_run_today).toBe(false);
  });

  it('updates schedules, enforces bounds, audits', async () => {
    const { job } = await updateAutomationSchedule(actor, 'PG_EXPIRY', { config_json: { timeout_minutes: 30 }, is_enabled: false });
    expect(job.is_enabled).toBe(false);
    expect((job.config_json as Row).timeout_minutes).toBe(30);
    expect(auditActions()).toContain('AUTOMATION_SCHEDULE_UPDATED');
    await expect(updateAutomationSchedule(actor, 'PG_EXPIRY', { config_json: { timeout_minutes: 2 } })).rejects.toMatchObject({ status: 400 });
    await expect(updateAutomationSchedule(actor, 'POD_CLEANUP', { config_json: { retention_days: -1 } })).rejects.toMatchObject({ status: 400 });
    await expect(updateAutomationSchedule(actor, 'POD_CLEANUP', { config_json: { retention_days: 7.5 } })).rejects.toMatchObject({ status: 400 });
    await expect(updateAutomationSchedule(actor, 'NOPE', { is_enabled: true })).rejects.toMatchObject({ status: 404 });
  });

  it('resolves morning cutoff target dates', () => {
    // 2026-12-25 00:00 UTC = 05:30 IST ; 00:30 UTC = 06:00 IST ; 16:45 UTC = 22:15 IST
    const early = new Date('2026-12-25T00:00:00Z');
    const late = new Date('2026-12-25T00:30:00Z');
    const postCutoff = new Date('2026-12-25T16:45:00Z');
    expect(resolveMorningCutoffTargetDate(undefined, postCutoff)).toBe('2026-12-26');
    expect(resolveMorningCutoffTargetDate('2026-12-26', postCutoff)).toBe('2026-12-26');
    expect(resolveMorningCutoffTargetDate('2026-12-25', early)).toBe('2026-12-25');
    expect(() => resolveMorningCutoffTargetDate('2026-12-25', late)).toThrow(HttpError);
    expect(() => resolveMorningCutoffTargetDate('2026-12-24', early)).toThrow(HttpError);
    expect(() => resolveMorningCutoffTargetDate('2026-12-27', early)).toThrow(HttpError);
  });

  it('rejects D+1 before schedule.run_time_ist and allows it at/after', () => {
    // 2026-12-25 16:00 UTC = 21:30 IST ; 16:30 UTC = 22:00 IST ; 15:00 UTC = 20:30 IST
    const before = new Date('2026-12-25T16:00:00Z');
    const at = new Date('2026-12-25T16:30:00Z');
    for (const requested of [undefined, '2026-12-26']) {
      expect(() => resolveMorningCutoffTargetDate(requested, before)).toThrow(
        expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }),
      );
      expect(() => resolveMorningCutoffTargetDate(requested, before, '22:00:00')).toThrow(/before the scheduled cutoff time \(22:00 IST\)/);
      expect(resolveMorningCutoffTargetDate(requested, at, '22:00:00')).toBe('2026-12-26');
    }
    expect(resolveMorningCutoffTargetDate(undefined, new Date('2026-12-25T15:00:00Z'), '20:30')).toBe('2026-12-26');
    expect(() => resolveMorningCutoffTargetDate(undefined, at, '22:30')).toThrow(/22:30 IST/);
  });

  it('runAutomationJob(MORNING_CUTOFF) honours schedule.run_time_ist for D+1', async () => {
    const runJob = vi.fn(async (jobKey: string) => ({
      ok: true as const,
      skipped: false as const,
      jobKey: jobKey as AutomationJobKey,
      executedAt: 'now',
    }));
    store.automation_schedules!.find((j) => j.job_key === 'MORNING_CUTOFF')!.run_time_ist = '22:30:00';
    // 22:15 IST is before the configured 22:30 cutoff.
    await expect(
      runAutomationJob(actor, 'MORNING_CUTOFF', {}, null, { cronBinding: { runJob }, now: new Date('2026-12-25T16:45:00Z') }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    await expect(
      runAutomationJob(actor, 'MORNING_CUTOFF', { target_delivery_date: '2026-12-26' }, null, {
        cronBinding: { runJob },
        now: new Date('2026-12-25T16:45:00Z'),
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(runJob).not.toHaveBeenCalled();
    // 22:35 IST is after the configured cutoff.
    const out = await runAutomationJob(actor, 'MORNING_CUTOFF', { target_delivery_date: '2026-12-26' }, null, {
      cronBinding: { runJob },
      now: new Date('2026-12-25T17:05:00Z'),
    });
    expect(out.target_delivery_date).toBe('2026-12-26');
    expect(runJob).toHaveBeenCalledWith('MORNING_CUTOFF', { targetDeliveryDate: '2026-12-26' });
  });

  it('runs jobs through the private binding only', async () => {
    const runJob = vi.fn(async (jobKey: string) => ({
      ok: true as const,
      skipped: false as const,
      jobKey: jobKey as AutomationJobKey,
      executedAt: 'now',
    }));
    // 2026-12-25 16:45 UTC = 22:15 IST (post-cutoff)
    const now = new Date('2026-12-25T16:45:00Z');
    const out = await runAutomationJob(actor, 'MORNING_CUTOFF', {}, null, { cronBinding: { runJob }, now });
    expect(runJob).toHaveBeenCalledWith('MORNING_CUTOFF', { targetDeliveryDate: '2026-12-26' });
    expect(out.target_delivery_date).toBe('2026-12-26');
    expect(auditActions()).toContain('AUTOMATION_JOB_TRIGGERED');
    await runAutomationJob(actor, 'PG_EXPIRY', {}, null, { cronBinding: { runJob } });
    expect(runJob).toHaveBeenLastCalledWith('PG_EXPIRY', undefined);
    await expect(
      runAutomationJob(actor, 'PG_EXPIRY', { target_delivery_date: '2026-12-26' }, null, { cronBinding: { runJob } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(runAutomationJob(actor, 'PG_EXPIRY', {})).rejects.toMatchObject({ status: 503, code: 'CRON_BINDING_UNAVAILABLE' });
    await expect(runAutomationJob(actor, 'NOPE', {}, null, { cronBinding: { runJob } })).rejects.toMatchObject({ status: 404 });
  });
});

const jctx = (job_key: string) => ({ params: Promise.resolve({ job_key }) });
const BAD_ORIGIN = { origin: 'https://evil.test' };

describe('GET /api/admin/automation', () => {
  it('returns jobs, badges and cutoff window for SUPER_ADMIN', async () => {
    store.notification_outbox = Array.from({ length: 11 }, (_, i) => ({ id: String(i), status: 'FAILED' }));
    const res = await automationGET(req('GET', '/api/admin/automation'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.jobs).toHaveLength(5);
    expect(body.badges.whatsapp_dead_letter_failed_count).toBe(11);
    expect(body.badges.whatsapp_dead_letter_alert).toBe(true);
    expect(body.badges.db_size_alert).toBe(true);
    expect(body.morning_cutoff_window.default_target_date).toBeTruthy();
  });

  it('rejects other roles and unauthenticated', async () => {
    for (const r of ['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER']) {
      role = r;
      expect((await automationGET(req('GET', '/api/admin/automation'))).status).toBe(403);
    }
    role = 'NONE';
    expect((await automationGET(req('GET', '/api/admin/automation'))).status).toBe(401);
  });
});

describe('PATCH /api/admin/automation/[job_key]', () => {
  const patch = (key: string, body: unknown, headers: Record<string, string> = {}) =>
    automationPATCH(req('PATCH', `/api/admin/automation/${key}`, body, headers), jctx(key));

  it('updates MORNING_CUTOFF, PG_EXPIRY and WHATSAPP_OUTBOX and audits', async () => {
    const a = await patch('MORNING_CUTOFF', { is_enabled: false });
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('private, no-store');
    const b = await patch('PG_EXPIRY', { config_json: { timeout_minutes: 30 } });
    expect(b.status).toBe(200);
    expect((await json(b)).job.config_json).toEqual({ timeout_minutes: 30 });
    const c = await patch('WHATSAPP_OUTBOX', { config_json: { extra: 'x' } });
    expect((await json(c)).job.config_json).toEqual({ batch_size: 10, extra: 'x' });
    expect(auditActions().filter((x) => x === 'AUTOMATION_SCHEDULE_UPDATED')).toHaveLength(3);
  });

  it('rejects invalid input', async () => {
    expect((await patch('NOPE', { is_enabled: true })).status).toBe(400);
    expect((await patch('PG_EXPIRY', { config_json: { timeout_minutes: 2 } })).status).toBe(400);
    expect((await patch('POD_CLEANUP', { config_json: { retention_days: 1000 } })).status).toBe(400);
    expect((await patch('PG_EXPIRY', { bogus: 1 })).status).toBe(400);
    const big = await patch('PG_EXPIRY', { config_json: { note: 'x'.repeat(5000) } });
    expect(big.status).toBe(413);
    store.automation_schedules = store.automation_schedules!.filter((j) => j.job_key !== 'POD_CLEANUP');
    expect((await patch('POD_CLEANUP', { is_enabled: true })).status).toBe(404);
  });

  it('rejects CSRF, wrong role and unauthenticated', async () => {
    const csrf = await patch('PG_EXPIRY', { is_enabled: true }, BAD_ORIGIN);
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    role = 'OPERATIONS_STAFF';
    expect((await patch('PG_EXPIRY', { is_enabled: true })).status).toBe(403);
    role = 'NONE';
    expect((await patch('PG_EXPIRY', { is_enabled: true })).status).toBe(401);
  });
});

describe('POST /api/admin/automation/[job_key]/run', () => {
  const run = (key: string, body?: unknown, headers: Record<string, string> = {}) =>
    automationRunPOST(req('POST', `/api/admin/automation/${key}/run`, body, headers), jctx(key));
  const bind = () => {
    const runJob = vi.fn(async (jobKey: string) => ({ ok: true as const, skipped: false as const, jobKey, executedAt: 'now' }));
    cronEnv = { CRON_WORKER: { runJob } };
    return runJob;
  };

  it('runs PG_EXPIRY with empty body or {}', async () => {
    const runJob = bind();
    const a = await run('PG_EXPIRY');
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('private, no-store');
    expect((await run('PG_EXPIRY', {})).status).toBe(200);
    expect(runJob).toHaveBeenCalledWith('PG_EXPIRY', undefined);
    expect(auditActions().filter((x) => x === 'AUTOMATION_JOB_TRIGGERED')).toHaveLength(2);
  });

  it('runs MORNING_CUTOFF with a valid target date (post-cutoff 22:15 IST)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-25T16:45:00Z'));
      const runJob = bind();
      const tomorrow = addIstDays(formatIstDate(new Date()), 1);
      expect(tomorrow).toBe('2026-12-26');
      const res = await run('MORNING_CUTOFF', { target_delivery_date: tomorrow });
      expect(res.status).toBe(200);
      expect(runJob).toHaveBeenCalledWith('MORNING_CUTOFF', { targetDeliveryDate: tomorrow });
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects MORNING_CUTOFF D+1 before the scheduled cutoff (14:00 IST)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-25T08:30:00Z'));
      const runJob = bind();
      const res = await run('MORNING_CUTOFF', { target_delivery_date: '2026-12-26' });
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
      expect(runJob).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects invalid input', async () => {
    bind();
    expect((await run('PG_EXPIRY', { target_delivery_date: addIstDays(formatIstDate(new Date()), 1) })).status).toBe(400);
    expect((await run('NOPE', {})).status).toBe(400);
    expect((await run('PG_EXPIRY', { bogus: 1 })).status).toBe(400);
    expect((await run('PG_EXPIRY', '{not json')).status).toBe(400);
    expect((await run('PG_EXPIRY', { pad: 'x'.repeat(3000) })).status).toBe(413);
  });

  it('maps binding failures', async () => {
    expect(cronEnv).toBeNull();
    const missing = await run('PG_EXPIRY', {});
    expect(missing.status).toBe(503);
    expect((await json(missing)).error.code).toBe('CRON_BINDING_UNAVAILABLE');
    cronEnv = {
      CRON_WORKER: {
        runJob: async () => {
          throw new Error('boom');
        },
      },
    };
    const failed = await run('PG_EXPIRY', {});
    expect(failed.status).toBe(502);
    expect((await json(failed)).error.code).toBe('CRON_JOB_FAILED');
  });

  const auditMeta = () =>
    (writeAuditLog.mock.calls.map((c) => c[0] as Row).find((a) => a.action === 'AUTOMATION_JOB_TRIGGERED') ?? {}).metadata as Row;

  it('maps a failed cron result to 502 CRON_JOB_FAILED with a redacted message and audit ok: 0', async () => {
    cronEnv = {
      CRON_WORKER: {
        runJob: async (jobKey: string) => ({
          ok: false,
          skipped: false,
          jobKey,
          executedAt: 'now',
          error: 'upstream rejected Authorization: Bearer sk_live_abcdefgh1234',
        }),
      },
    };
    const res = await run('PG_EXPIRY', {});
    expect(res.status).toBe(502);
    const body = await json(res);
    expect(body.error.code).toBe('CRON_JOB_FAILED');
    expect(body.error.message).toContain('upstream rejected');
    expect(body.error.message).not.toContain('sk_live_abcdefgh1234');
    expect(body.error.message.length).toBeLessThanOrEqual(240);
    expect(auditMeta()).toMatchObject({ job_key: 'PG_EXPIRY', ok: 0, skipped: 0, reason: null });
  });

  it('maps MAINTENANCE_MODE_FULL skip to 503', async () => {
    cronEnv = { CRON_WORKER: { runJob: async () => ({ ok: false, skipped: true, reason: 'MAINTENANCE_MODE_FULL' }) } };
    const res = await run('PG_EXPIRY', {});
    expect(res.status).toBe(503);
    expect((await json(res)).error.code).toBe('MAINTENANCE_MODE_FULL');
    expect(auditMeta()).toMatchObject({ ok: 0, skipped: 1, reason: 'MAINTENANCE_MODE_FULL' });
  });

  it('maps UNKNOWN_JOB_KEY skip to 400', async () => {
    cronEnv = { CRON_WORKER: { runJob: async () => ({ ok: false, skipped: true, reason: 'UNKNOWN_JOB_KEY' }) } };
    const res = await run('PG_EXPIRY', {});
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 200 with skipped LEASE_HELD', async () => {
    cronEnv = {
      CRON_WORKER: {
        runJob: async (jobKey: string) => ({ ok: true, skipped: true, jobKey, reason: 'LEASE_HELD', executedAt: 'now' }),
      },
    };
    const res = await run('PG_EXPIRY', {});
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ ok: true, skipped: true, reason: 'LEASE_HELD', job_key: 'PG_EXPIRY' });
    expect(auditMeta()).toMatchObject({ ok: 1, skipped: 1, reason: 'LEASE_HELD' });
  });

  it('rejects CSRF, wrong role and unauthenticated', async () => {
    bind();
    expect((await run('PG_EXPIRY', {}, BAD_ORIGIN)).status).toBe(403);
    role = 'OPERATIONS_STAFF';
    expect((await run('PG_EXPIRY', {})).status).toBe(403);
    role = 'NONE';
    expect((await run('PG_EXPIRY', {})).status).toBe(401);
  });
});
