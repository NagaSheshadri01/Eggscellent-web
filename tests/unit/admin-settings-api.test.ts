import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
let insertError: { code: string; message: string } | null = null;
let idSeq = 0;
const writes: Array<{ table: string; mode: string }> = [];

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const orders: Array<[string, boolean]> = [];
  let mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  let payload: Row = {};
  const run = () => {
    const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (mode === 'insert') {
      writes.push({ table, mode });
      if (insertError) return { data: null, error: insertError };
      const row = { id: `00000000-0000-4000-8000-${String(++idSeq).padStart(12, '0')}`, is_active: true, ...payload };
      (store[table] ??= []).push(row);
      return { data: row, error: null };
    }
    if (mode === 'upsert') {
      writes.push({ table, mode });
      const list = (store[table] ??= []);
      const found = list.find((r) => r.key === payload.key);
      if (found) Object.assign(found, payload);
      else list.push({ ...payload });
      return { data: found ?? payload, error: null };
    }
    if (mode === 'update') {
      writes.push({ table, mode });
      if (insertError) return { data: null, error: insertError };
      const row = rows[0];
      if (row) Object.assign(row, payload);
      return { data: row ?? null, error: null };
    }
    let out = rows.map((r) => ({ ...r }));
    for (const [c, asc] of [...orders].reverse()) {
      out = out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
    }
    return { data: out, error: null };
  };
  const q: any = {
    select: () => q,
    insert: (p: Row) => ((mode = 'insert'), (payload = p), q),
    update: (p: Row) => ((mode = 'update'), (payload = p), q),
    upsert: (p: Row) => ((mode = 'upsert'), (payload = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    order: (c: string, o: { ascending: boolean }) => (orders.push([c, o.ascending]), q),
    single: () => Promise.resolve(run()),
    maybeSingle: () => {
      const r = run() as { data: Row[] | Row | null; error: unknown };
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({ getAdminClient: () => ({ from: builder }) }));
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));
const writeAuditLog = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/server/domain/export.service', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLog(...a) }));
const reevaluate = vi.fn();
vi.mock('@/server/domain/geo.service', async (orig) => ({
  ...(await orig<typeof import('@/server/domain/geo.service')>()),
  reevaluateAllActiveAddresses: (...a: unknown[]) => reevaluate(...a),
}));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { GET as zonesGET, POST as zonesPOST } from '@/app/api/admin/zones/route';
import { PATCH as zonePATCH } from '@/app/api/admin/zones/[id]/route';
import { GET as slotsGET, POST as slotsPOST } from '@/app/api/admin/slots/route';
import { PATCH as slotPATCH } from '@/app/api/admin/slots/[id]/route';
import { GET as feesGET, PUT as feesPUT } from '@/app/api/admin/fees/route';
import * as feesRoute from '@/app/api/admin/fees/route';
import { GET as cmsGET, PUT as cmsPUT } from '@/app/api/admin/cms/route';
import { GET as lpGET, POST as lpPOST } from '@/app/api/admin/legal-profiles/route';
import * as lpRoute from '@/app/api/admin/legal-profiles/route';
import {
  createStoreLegalProfile,
  listStoreLegalProfiles,
  updateAdminCmsSetting,
  updateDeliveryFeeConfig,
} from '@/server/domain/admin-settings.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const Z1 = '11111111-1111-4111-8111-111111111111';
const S1 = '22222222-2222-4222-8222-222222222222';
const S2 = '33333333-3333-4333-8333-333333333333';
let role = 'SUPER_ADMIN';
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const actor = { userId: ADMIN, role: 'SUPER_ADMIN' as const };

const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const ring = [[78.5, 17.5], [78.6, 17.5], [78.6, 17.6], [78.5, 17.5]];
const zoneBody = {
  name: 'Alwal', hub_lat: 17.5, hub_lng: 78.5,
  polygon_geojson: { type: 'Polygon', coordinates: [ring] },
};
const morningBody = {
  name: 'Morning', slot_type: 'MORNING_SUB', window_start: '06:00', window_end: '08:00', cutoff_time: null,
};
const oneTimeBody = {
  name: 'Express', slot_type: 'ONE_TIME', window_start: '10:00', window_end: '12:00', cutoff_time: '09:00',
  is_express: true, express_modifier_type: 'SURCHARGE', express_modifier_paise: 2000,
};

beforeEach(() => {
  vi.clearAllMocks();
  insertError = null;
  idSeq = 0;
  writes.length = 0;
  role = 'SUPER_ADMIN';
  reevaluate.mockResolvedValue({ totalEvaluated: 7, newlyUnserviceableActiveSubscriberCount: 2, skipped: false });
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919876543210', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  store.service_zones = [{ id: Z1, name: 'Existing', hub_lat: 17.5, hub_lng: 78.5, is_active: true, created_at: '1', polygon_geojson: zoneBody.polygon_geojson }];
  store.delivery_slots = [];
  store.delivery_fee_configs = [];
  store.cms_and_settings = [];
  store.store_legal_profiles = [];
});

describe('zones API', () => {
  it('GET lists zones with no-store', async () => {
    const res = await zonesGET(req('GET', '/api/admin/zones'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).zones).toHaveLength(1);
  });

  it('POST creates, re-evaluates synchronously and audits', async () => {
    const res = await zonesPOST(req('POST', '/api/admin/zones', zoneBody));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).reevaluation.newlyUnserviceableActiveSubscriberCount).toBe(2);
    expect(reevaluate).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SERVICE_ZONE_CREATED',
        metadata: expect.objectContaining({ zone_name: 'Alwal', total_evaluated: 7, newly_unserviceable_subscribers: 2 }),
      }),
    );
  });

  it('POST duplicate name -> 409 without SQL leak', async () => {
    insertError = { code: '23505', message: 'duplicate key value violates unique constraint "zones_name_key"' };
    const res = await zonesPOST(req('POST', '/api/admin/zones', zoneBody));
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('DUPLICATE_ZONE_NAME');
    expect(JSON.stringify(body)).not.toContain('zones_name_key');
  });

  it.each([
    ['unclosed ring', { ...zoneBody, polygon_geojson: { type: 'Polygon', coordinates: [[[78.5, 17.5], [78.6, 17.5], [78.6, 17.6], [78.7, 17.7]]] } }],
    ['<4 vertices', { ...zoneBody, polygon_geojson: { type: 'Polygon', coordinates: [[[78.5, 17.5], [78.6, 17.5], [78.5, 17.5]]] } }],
    ['(0,0) hub', { ...zoneBody, hub_lat: 0, hub_lng: 0 }],
  ])('POST %s -> 400 with zero DB write', async (_n, body) => {
    const res = await zonesPOST(req('POST', '/api/admin/zones', body));
    expect(res.status).toBe(400);
    expect(writes).toHaveLength(0);
  });

  it('PATCH name-only skips re-evaluation, returns zeroed skipped summary and still audits', async () => {
    const res = await zonePATCH(req('PATCH', `/api/admin/zones/${Z1}`, { name: 'Renamed Zone' }), ctx(Z1));
    expect(res.status).toBe(200);
    expect(store.service_zones![0]!.name).toBe('Renamed Zone');
    expect(reevaluate).not.toHaveBeenCalled();
    expect((await json(res)).reevaluation).toEqual({
      totalEvaluated: 0, updatedCount: 0, serviceableCount: 0, unserviceableCount: 0,
      newlyUnserviceableAddressCount: 0, newlyUnserviceableActiveSubscriberCount: 0,
      affectedSubscriberUserIds: [], skipped: true,
    });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SERVICE_ZONE_UPDATED', metadata: expect.objectContaining({ changed_fields: 'name' }) }),
    );
  });

  it('PATCH with unchanged is_active skips re-evaluation', async () => {
    const res = await zonePATCH(req('PATCH', `/api/admin/zones/${Z1}`, { is_active: true }), ctx(Z1));
    expect(res.status).toBe(200);
    expect(reevaluate).not.toHaveBeenCalled();
    expect((await json(res)).reevaluation.skipped).toBe(true);
  });

  it.each([
    ['is_active change', { is_active: false }],
    ['hub move', { hub_lat: 17.55, hub_lng: 78.55 }],
    ['polygon change', { polygon_geojson: zoneBody.polygon_geojson }],
  ])('PATCH %s re-evaluates synchronously and audits', async (_n, body) => {
    const res = await zonePATCH(req('PATCH', `/api/admin/zones/${Z1}`, body), ctx(Z1));
    expect(res.status).toBe(200);
    expect(reevaluate).toHaveBeenCalledTimes(1);
    expect((await json(res)).reevaluation.skipped).toBe(false);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SERVICE_ZONE_UPDATED', metadata: expect.objectContaining({ total_evaluated: 7 }) }),
    );
  });

  it('PATCH duplicate -> 409, missing -> 404, bad uuid -> 400', async () => {
    insertError = { code: '23505', message: 'dup' };
    expect((await zonePATCH(req('PATCH', `/api/admin/zones/${Z1}`, { name: 'Dup' }), ctx(Z1))).status).toBe(409);
    insertError = null;
    expect((await zonePATCH(req('PATCH', `/api/admin/zones/${S2}`, { name: 'Zed' }), ctx(S2))).status).toBe(404);
    expect((await zonePATCH(req('PATCH', '/api/admin/zones/nope', { name: 'Zed' }), ctx('nope'))).status).toBe(400);
  });

  it('PATCH with only hub (0,0) merged geometry rejected', async () => {
    const res = await zonePATCH(req('PATCH', `/api/admin/zones/${Z1}`, { hub_lat: 0, hub_lng: 0 }), ctx(Z1));
    expect(res.status).toBe(400);
    expect(writes).toHaveLength(0);
  });

  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s -> 403', async (r) => {
    role = r;
    expect((await zonesGET(req('GET', '/api/admin/zones'))).status).toBe(403);
    expect((await zonesPOST(req('POST', '/api/admin/zones', zoneBody))).status).toBe(403);
  });

  it('unauth -> 401, CSRF -> 403, oversize -> 413', async () => {
    role = 'NONE';
    expect((await zonesGET(req('GET', '/api/admin/zones'))).status).toBe(401);
    role = 'SUPER_ADMIN';
    const csrf = await zonesPOST(req('POST', '/api/admin/zones', zoneBody, { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    const big = await zonesPOST(req('POST', '/api/admin/zones', { ...zoneBody, name: 'x'.repeat(40000) }));
    expect(big.status).toBe(413);
  });
});

describe('slots API', () => {
  it('creates MORNING_SUB and ONE_TIME express slots', async () => {
    expect((await slotsPOST(req('POST', '/api/admin/slots', morningBody))).status).toBe(201);
    const res = await slotsPOST(req('POST', '/api/admin/slots', oneTimeBody));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELIVERY_SLOT_CREATED' }));
    expect((await json(await slotsGET(req('GET', '/api/admin/slots')))).slots).toHaveLength(2);
  });

  it('second active MORNING_SUB -> 409; PG 23505 also -> 409', async () => {
    await slotsPOST(req('POST', '/api/admin/slots', morningBody));
    const res = await slotsPOST(req('POST', '/api/admin/slots', { ...morningBody, name: 'M2' }));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ACTIVE_MORNING_SLOT_EXISTS');
    store.delivery_slots = [];
    insertError = { code: '23505', message: 'idx_one_active_morning' };
    const pg = await slotsPOST(req('POST', '/api/admin/slots', morningBody));
    expect(pg.status).toBe(409);
    expect(JSON.stringify(await json(pg))).not.toContain('idx_one_active');
  });

  it('PATCH updates, activating a 2nd MORNING_SUB -> 409', async () => {
    store.delivery_slots = [
      { id: S1, name: 'M1', slot_type: 'MORNING_SUB', window_start: '06:00', window_end: '08:00', cutoff_time: null, is_express: false, express_modifier_type: 'NONE', express_modifier_paise: 0, is_active: true, sort_order: 0, created_at: '1' },
      { id: S2, name: 'M2', slot_type: 'MORNING_SUB', window_start: '06:00', window_end: '08:00', cutoff_time: null, is_express: false, express_modifier_type: 'NONE', express_modifier_paise: 0, is_active: false, sort_order: 1, created_at: '2' },
    ];
    expect((await slotPATCH(req('PATCH', `/api/admin/slots/${S1}`, { name: 'Renamed' }), ctx(S1))).status).toBe(200);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELIVERY_SLOT_UPDATED' }));
    const res = await slotPATCH(req('PATCH', `/api/admin/slots/${S2}`, { is_active: true }), ctx(S2));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ACTIVE_MORNING_SLOT_EXISTS');
  });

  it('merged invariant violations -> 400; missing -> 404', async () => {
    store.delivery_slots = [
      { id: S1, name: 'M1', slot_type: 'MORNING_SUB', window_start: '06:00', window_end: '08:00', cutoff_time: null, is_express: false, express_modifier_type: 'NONE', express_modifier_paise: 0, is_active: true, sort_order: 0, created_at: '1' },
    ];
    expect((await slotPATCH(req('PATCH', `/api/admin/slots/${S1}`, { cutoff_time: '05:00' }), ctx(S1))).status).toBe(400);
    expect((await slotPATCH(req('PATCH', `/api/admin/slots/${S1}`, { window_end: '05:00' }), ctx(S1))).status).toBe(400);
    expect((await slotPATCH(req('PATCH', `/api/admin/slots/${S2}`, { name: 'x1' }), ctx(S2))).status).toBe(404);
  });

  it('OPERATIONS_STAFF -> 403, CSRF -> 403', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await slotsPOST(req('POST', '/api/admin/slots', morningBody))).status).toBe(403);
    role = 'SUPER_ADMIN';
    expect((await slotsPOST(req('POST', '/api/admin/slots', morningBody, { origin: 'https://evil.test' }))).status).toBe(403);
  });
});

describe('fee config service', () => {
  const base = { applies_to: 'ONE_TIME' as const, mov_free_above_paise: 30000, grace_buffer_km: 1, base_fee_paise: 0, per_km_fee_paise: 0 };
  it('saves SLABS and BASE_PLUS_KM with audit', async () => {
    const slabs = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 3, max_km: null, fee_paise: 4000 }];
    const a = await updateDeliveryFeeConfig(actor, { ...base, pricing_mode: 'SLABS', slabs_json: slabs });
    expect(a.fee_config.pricing_mode).toBe('SLABS');
    await updateDeliveryFeeConfig(actor, { ...base, pricing_mode: 'BASE_PLUS_KM', slabs_json: [], base_fee_paise: 1000, per_km_fee_paise: 500 });
    expect(store.delivery_fee_configs).toHaveLength(1);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELIVERY_FEE_CONFIG_UPDATED', metadata: expect.objectContaining({ pricing_mode: 'BASE_PLUS_KM' }) }),
    );
  });
  it('non-contiguous slab -> 400', async () => {
    const slabs = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 4, max_km: null, fee_paise: 4000 }];
    await expect(updateDeliveryFeeConfig(actor, { ...base, pricing_mode: 'SLABS', slabs_json: slabs })).rejects.toMatchObject({ status: 400 });
    expect(writes).toHaveLength(0);
  });
});

describe('cms setting service', () => {
  const policy = (markdown: string) => ({
    key: 'policy:privacy' as const,
    value_json: { slug: 'privacy' as const, title: 'Privacy', version: '1', effective_date: '2026-01-01', markdown },
  });
  it('saves wallet_caps and revalidates policy path', async () => {
    const r = await updateAdminCmsSetting(actor, { key: 'wallet_caps', value_json: { global_max_wallet_balance_paise: 500000, type1_low_balance_warning_paise: 10000 } });
    expect(r.setting.key).toBe('wallet_caps');
    await updateAdminCmsSetting(actor, policy('See [terms](https://example.com).'));
    expect(revalidatePath).toHaveBeenCalledWith('/policies/privacy');
    expect(writeAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'CMS_SETTING_UPDATED', metadata: { key: 'policy:privacy' } }));
  });
  it('rejects javascript: links', async () => {
    await expect(updateAdminCmsSetting(actor, policy('[x](javascript:alert(1))'))).rejects.toMatchObject({ status: 400 });
    expect(writes).toHaveLength(0);
  });
});

describe('legal profile service', () => {
  const input = { legal_name: 'L', trade_name: 'T', gstin: '36ABCDE1234F1Z5', fssai_number: '12345678901234', address_text: 'Addr', state_code: '36' };
  it('is append-only and active ignores future effective_from', async () => {
    store.store_legal_profiles = [
      { id: 1, effective_from: '2020-01-01T00:00:00Z' },
      { id: 2, effective_from: '2999-01-01T00:00:00Z' },
    ];
    const { profile } = await createStoreLegalProfile(actor, { ...input });
    expect(profile.effective_from).toBeTruthy();
    expect(writes.every((w) => w.table === 'store_legal_profiles' && w.mode === 'insert')).toBe(true);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'STORE_LEGAL_PROFILE_CREATED' }));
    const listed = await listStoreLegalProfiles();
    expect(listed.profiles).toHaveLength(3);
    expect(listed.active_profile_id).not.toBe(2);
    expect(listed.active_profile_id).toBeTruthy();
  });

  it('always stamps a server-generated effective_from, ignoring any smuggled value', async () => {
    const before = Date.now();
    const smuggled = { ...input, effective_from: '2999-01-01T00:00:00Z' } as typeof input;
    const { profile } = await createStoreLegalProfile(actor, smuggled);
    const stamped = Date.parse(profile.effective_from);
    expect(profile.effective_from).toBe(new Date(stamped).toISOString());
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
    expect(store.store_legal_profiles?.[0]?.effective_from).toBe(profile.effective_from);
  });
});

const feeBase = { applies_to: 'SUBSCRIPTION', mov_free_above_paise: 30000, grace_buffer_km: 1 };
const goodSlabs = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 3, max_km: null, fee_paise: 4000 }];

describe('fees API', () => {
  it('GET reads both scopes with no-store', async () => {
    store.delivery_fee_configs = [{ id: 1, applies_to: 'ONE_TIME' }, { id: 2, applies_to: 'SUBSCRIPTION' }];
    const res = await feesGET(req('GET', '/api/admin/fees'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).fee_configs).toHaveLength(2);
  });

  it('PUT updates SLABS and BASE_PLUS_KM with audit', async () => {
    const a = await feesPUT(req('PUT', '/api/admin/fees', { ...feeBase, pricing_mode: 'SLABS', slabs_json: goodSlabs }));
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('private, no-store');
    const b = await feesPUT(req('PUT', '/api/admin/fees', { ...feeBase, applies_to: 'ONE_TIME', pricing_mode: 'BASE_PLUS_KM', base_fee_paise: 1000, per_km_fee_paise: 500 }));
    expect(b.status).toBe(200);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELIVERY_FEE_CONFIG_UPDATED' }));
  });

  it.each([
    ['gap', [{ min_km: 0, max_km: 3, fee_paise: 1 }, { min_km: 4, max_km: null, fee_paise: 2 }]],
    ['overlap', [{ min_km: 0, max_km: 3, fee_paise: 1 }, { min_km: 2, max_km: null, fee_paise: 2 }]],
    ['non-null tail', [{ min_km: 0, max_km: 3, fee_paise: 1 }, { min_km: 3, max_km: 6, fee_paise: 2 }]],
  ])('PUT %s slabs -> 400 VALIDATION_ERROR', async (_n, slabs) => {
    const res = await feesPUT(req('PUT', '/api/admin/fees', { ...feeBase, pricing_mode: 'SLABS', slabs_json: slabs }));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(writes).toHaveLength(0);
  });

  it('PUT unknown key -> 400, >8KB -> 413, CSRF -> 403', async () => {
    const ok = { ...feeBase, pricing_mode: 'SLABS', slabs_json: goodSlabs };
    expect((await feesPUT(req('PUT', '/api/admin/fees', { ...ok, extra: 1 }))).status).toBe(400);
    expect((await feesPUT(req('PUT', '/api/admin/fees', { ...ok, applies_to: 'x'.repeat(9000) }))).status).toBe(413);
    const csrf = await feesPUT(req('PUT', '/api/admin/fees', ok, { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
  });

  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s -> 403; unauth -> 401', async (r) => {
    role = r;
    expect((await feesGET(req('GET', '/api/admin/fees'))).status).toBe(403);
    expect((await feesPUT(req('PUT', '/api/admin/fees', { ...feeBase, pricing_mode: 'SLABS', slabs_json: goodSlabs }))).status).toBe(403);
    role = 'NONE';
    expect((await feesGET(req('GET', '/api/admin/fees'))).status).toBe(401);
    expect((await feesPUT(req('PUT', '/api/admin/fees', {}))).status).toBe(401);
  });
});

describe('cms API', () => {
  const policyBody = (markdown: string, key = 'policy:privacy', slug = 'privacy') => ({
    key,
    value_json: { slug, title: 'Privacy', version: '1', effective_date: '2026-01-01', markdown },
  });

  it('GET lists settings with no-store', async () => {
    store.cms_and_settings = [{ key: 'wallet_caps', value_json: {} }];
    const res = await cmsGET(req('GET', '/api/admin/cms'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect((await json(res)).settings).toHaveLength(1);
  });

  it('PUT updates all setting kinds; audit omits Markdown; revalidates', async () => {
    const bodies = [
      { key: 'wallet_caps', value_json: { global_max_wallet_balance_paise: 500000, type1_low_balance_warning_paise: 10000 } },
      { key: 'cod_limits', value_json: { max_cod_order_paise: 200000, max_open_cod_orders: 2, cod_cooldown_seconds: 60 } },
      { key: 'cms_banners', value_json: { announcement_bar: '', hero_headline: 'Fresh', hero_subheadline: 'Eggs', doorstep_rejection_notice: 'Notice' } },
      policyBody('SECRET-MARKDOWN-BODY [ok](https://example.com)'),
    ];
    for (const b of bodies) {
      const res = await cmsPUT(req('PUT', '/api/admin/cms', b));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CMS_SETTING_UPDATED' }));
    expect(JSON.stringify(writeAuditLog.mock.calls)).not.toContain('SECRET-MARKDOWN-BODY');
    expect(revalidatePath).toHaveBeenCalledWith('/policies/privacy');
    expect(revalidatePath.mock.calls.length).toBeGreaterThan(0);
  });

  it('PUT rejects unknown slug, unsafe link targets, >32KB, CSRF', async () => {
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('x', 'policy:bogus', 'privacy')))).status).toBe(400);
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('[x](javascript:alert(1))')))).status).toBe(400);
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('[x](data:text/html;base64,AAAA)')))).status).toBe(400);
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('x'.repeat(40000))))).status).toBe(413);
    const csrf = await cmsPUT(req('PUT', '/api/admin/cms', policyBody('ok'), { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect(writes).toHaveLength(0);
  });

  it('OPERATIONS_STAFF -> 403; unauth -> 401', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await cmsGET(req('GET', '/api/admin/cms'))).status).toBe(403);
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('ok')))).status).toBe(403);
    role = 'NONE';
    expect((await cmsGET(req('GET', '/api/admin/cms'))).status).toBe(401);
    expect((await cmsPUT(req('PUT', '/api/admin/cms', policyBody('ok')))).status).toBe(401);
  });
});

describe('legal-profiles API', () => {
  const lp = { legal_name: 'L', trade_name: 'T', gstin: '36ABCDE1234F1Z5', fssai_number: '12345678901234', address_text: 'Addr', state_code: '36' };

  it('exports only GET and POST', () => {
    for (const m of ['PUT', 'PATCH', 'DELETE']) expect(m in lpRoute).toBe(false);
    expect('POST' in feesRoute).toBe(false);
  });

  it('GET lists history + active_profile_id with no-store', async () => {
    store.store_legal_profiles = [{ id: 1, effective_from: '2020-01-01T00:00:00Z' }];
    const res = await lpGET(req('GET', '/api/admin/legal-profiles'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.profiles).toHaveLength(1);
    expect(body.active_profile_id).toBe(1);
  });

  it('POST appends (INSERT only), audits, revalidates', async () => {
    const res = await lpPOST(req('POST', '/api/admin/legal-profiles', lp));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(writes.every((w) => w.table === 'store_legal_profiles' && w.mode === 'insert')).toBe(true);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'STORE_LEGAL_PROFILE_CREATED' }));
    expect(revalidatePath).toHaveBeenCalled();
  });

  it('POST rejects client-supplied effective_from (400 VALIDATION_ERROR) and stamps server time otherwise', async () => {
    for (const effective_from of ['2999-01-01T00:00:00Z', '2000-01-01T00:00:00Z']) {
      const bad = await lpPOST(req('POST', '/api/admin/legal-profiles', { ...lp, effective_from }));
      expect(bad.status).toBe(400);
      expect((await json(bad)).error.code).toBe('VALIDATION_ERROR');
    }
    expect(writes).toHaveLength(0);

    const before = Date.now();
    const res = await lpPOST(req('POST', '/api/admin/legal-profiles', lp));
    expect(res.status).toBe(201);
    const { profile } = await json(res);
    const stamped = Date.parse(profile.effective_from);
    expect(profile.effective_from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
    expect(store.store_legal_profiles?.[0]?.effective_from).toBe(profile.effective_from);
  });

  it('POST rejects bad FSSAI, GSTIN/state mismatch, >4KB, CSRF', async () => {
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', { ...lp, fssai_number: '123' }))).status).toBe(400);
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', { ...lp, state_code: '27' }))).status).toBe(400);
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', { ...lp, address_text: 'x'.repeat(5000) }))).status).toBe(413);
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', lp, { origin: 'https://evil.test' }))).status).toBe(403);
    expect(writes).toHaveLength(0);
  });

  it('OPERATIONS_STAFF -> 403; unauth -> 401', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await lpGET(req('GET', '/api/admin/legal-profiles'))).status).toBe(403);
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', lp))).status).toBe(403);
    role = 'NONE';
    expect((await lpGET(req('GET', '/api/admin/legal-profiles'))).status).toBe(401);
    expect((await lpPOST(req('POST', '/api/admin/legal-profiles', lp))).status).toBe(401);
  });
});
