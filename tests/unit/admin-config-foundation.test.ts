import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const pageQueries: Array<{ limit: number | undefined; gt: unknown }> = [];
const updates: Array<{ id: unknown; patch: Row }> = [];
const upserts: Array<{ table: string; rows: Row[]; opts: unknown }> = [];
const inCalls: Array<{ table: string; size: number }> = [];
const selects: Array<{ table: string; cols: string }> = [];
const rpcCalls: Array<{ name: string; args: Row }> = [];
const rpcOverride: { omitCount: boolean; error: unknown; beforeApply: (() => void) | null } = {
  omitCount: false,
  error: null,
  beforeApply: null,
};

/** Mirrors rpc_bulk_update_address_serviceability: pure UPDATE, non-deleted, CAS on expected lat/lng. */
function fakeRpc(name: string, args: Row) {
  rpcCalls.push({ name, args: JSON.parse(JSON.stringify(args)) });
  if (rpcOverride.error) return Promise.resolve({ data: null, error: rpcOverride.error });
  rpcOverride.beforeApply?.();
  let updated = 0;
  for (const u of (args.p_updates ?? []) as Row[]) {
    const found = (store.addresses ?? []).find(
      (r) => r.id === u.id && r.is_deleted === false && r.lat === u.expected_lat && r.lng === u.expected_lng,
    );
    if (!found) continue;
    Object.assign(found, { is_serviceable: u.is_serviceable, service_zone_id: u.service_zone_id, distance_km: u.distance_km });
    updated += 1;
  }
  return Promise.resolve({ data: rpcOverride.omitCount ? null : { updated_count: updated }, error: null });
}

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let max = Infinity;
  let gtVal: unknown;
  let sortById = false;
  let patch: Row | null = null;
  let upsertRows: Row[] | null = null;
  let cols: string | undefined;
  const run = () => {
    if (upsertRows) {
      for (const row of upsertRows) {
        const found = (store[table] ?? []).find((r) => r.id === row.id);
        if (found) Object.assign(found, row);
        else (store[table] ??= []).push({ ...row });
      }
      return [];
    }
    if (patch) {
      const target = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
      for (const r of target) {
        updates.push({ id: r.id, patch: patch });
        Object.assign(r, patch);
      }
      return [];
    }
    if (table === 'addresses') pageQueries.push({ limit: max, gt: gtVal });
    let out = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (sortById) out = [...out].sort((a, b) => (a.id < b.id ? -1 : 1));
    const pick = cols && cols !== '*' ? cols.split(',').map((c) => c.trim()) : null;
    return out.slice(0, max).map((r) => (pick ? Object.fromEntries(pick.map((c) => [c, r[c]])) : { ...r }));
  };
  const q: any = {
    select: (c?: string) => ((cols = c), selects.push({ table, cols: c ?? '*' }), q),
    update: (p: Row) => ((patch = p), q),
    upsert: (rows: Row[], opts: unknown) => (
      upserts.push({ table, rows: rows.map((r) => ({ ...r })), opts }), (upsertRows = rows), q
    ),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (inCalls.push({ table, size: vs.length }), filters.push((r) => vs.includes(r[c])), q),
    gt: (c: string, v: string) => ((gtVal = v), filters.push((r) => r[c] > v), q),
    order: (c: string) => ((sortById = sortById || c === 'id'), q),
    limit: (n: number) => ((max = n), q),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: run(), error: null }).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({ from: (t: string) => builder(t), rpc: (n: string, a: Row) => fakeRpc(n, a) }),
}));

import {
  GEO_REEVAL_IN_CHUNK_SIZE,
  GEO_REEVAL_MAX_BATCH_SIZE,
  reevaluateAllActiveAddresses,
  validateServiceZoneGeometry,
} from '@/server/domain/geo.service';
import {
  approveAccountDeletionSchema,
  archiveVariantSchema,
  automationJobKeySchema,
  createCampaignSchema,
  createDeliverySlotSchema,
  createParentProductSchema,
  createServiceZoneSchema,
  createStaffSchema,
  createStoreLegalProfileSchema,
  createVariantSchema,
  safeProductImageUrlSchema,
  staffVariantStockToggleSchema,
  updateAutomationScheduleSchema,
  updateCmsSettingSchema,
  updateDeliveryFeeConfigSchema,
  updateServiceZoneSchema,
  updateStaffSchema,
  updateVariantSchema,
  validateContiguousSlabs,
} from '@/shared/schemas/admin-config';

const UUID = '11111111-1111-4111-8111-111111111111';
const ring = [[78.0, 17.0], [78.1, 17.0], [78.1, 17.1], [78.0, 17.1], [78.0, 17.0]];
const poly = { type: 'Polygon', coordinates: [ring] };

describe('admin-config schemas', () => {
  const parent = {
    slug: 'white-eggs', name: 'White Eggs', category: 'Eggs', description: 'Fresh', batch_number: 'B1',
    food_type_symbol: 'NON_VEG', shelf_life_text: '21 days', storage_instructions: 'Cool', packer_details: 'Sahasra',
    country_of_origin: 'India', image_url: '/assets/5-2377.webp', sort_order: 1,
  };
  const variant = {
    parent_product_id: UUID, label: 'Tray', net_quantity: '30 eggs', mrp_paise: 20000, one_time_price_paise: 19000,
    subscription_price_paise: 18000, hsn_code: '0407', gst_rate_bps: 0, one_time_stock_count: null,
  };

  it('rejects unknown keys (.strict) across schemas', () => {
    expect(createParentProductSchema.safeParse({ ...parent, extra: 1 }).success).toBe(false);
    expect(createVariantSchema.safeParse({ ...variant, extra: 1 }).success).toBe(false);
    expect(archiveVariantSchema.safeParse({ x: 1 }).success).toBe(false);
    expect(approveAccountDeletionSchema.safeParse({ confirm_no_recent_pg_refund_or_debit: true, a: 1 }).success).toBe(false);
    expect(createParentProductSchema.safeParse(parent).success).toBe(true);
  });

  it('enforces image URL safety and pricing invariants', () => {
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AA', '//evil.com/a.png', 'http://x.com/a.png', '/assets/../x']) {
      expect(safeProductImageUrlSchema.safeParse(bad).success).toBe(false);
    }
    expect(safeProductImageUrlSchema.safeParse('https://cdn.example.com/a.webp').success).toBe(true);
    expect(createVariantSchema.safeParse(variant).success).toBe(true);
    expect(createVariantSchema.safeParse({ ...variant, one_time_price_paise: 20001 }).success).toBe(false);
    expect(createVariantSchema.safeParse({ ...variant, subscription_price_paise: 20001 }).success).toBe(false);
    expect(updateVariantSchema.safeParse({}).success).toBe(false);
    expect(updateVariantSchema.safeParse({ mrp_paise: 100, one_time_price_paise: 200 }).success).toBe(false);
    expect(updateVariantSchema.safeParse({ one_time_price_paise: 200 }).success).toBe(true);
  });

  it('staff stock toggle accepts only stock flags', () => {
    expect(staffVariantStockToggleSchema.safeParse({ one_time_in_stock: false }).success).toBe(true);
    expect(staffVariantStockToggleSchema.safeParse({}).success).toBe(false);
    expect(staffVariantStockToggleSchema.safeParse({ one_time_in_stock: true, mrp_paise: 1 }).success).toBe(false);
    expect(staffVariantStockToggleSchema.safeParse({ one_time_price_paise: 1 }).success).toBe(false);
  });

  it('validates GeoJSON zones and hub pins', () => {
    const base = { name: 'Alwal', hub_lat: 17.05, hub_lng: 78.05 };
    expect(createServiceZoneSchema.safeParse({ ...base, polygon_geojson: poly }).success).toBe(true);
    expect(createServiceZoneSchema.safeParse({ ...base, polygon_geojson: { type: 'MultiPolygon', coordinates: [[ring]] } }).success).toBe(true);
    const unclosed = { type: 'Polygon', coordinates: [ring.slice(0, 4).concat([[78.0, 17.05]])] };
    expect(createServiceZoneSchema.safeParse({ ...base, polygon_geojson: unclosed }).success).toBe(false);
    expect(createServiceZoneSchema.safeParse({ ...base, polygon_geojson: { type: 'Polygon', coordinates: [ring.slice(0, 3)] } }).success).toBe(false);
    const degenerate = { type: 'Polygon', coordinates: [[[78, 17], [78.1, 17], [78, 17], [78, 17]]] };
    expect(createServiceZoneSchema.safeParse({ ...base, polygon_geojson: degenerate }).success).toBe(false);
    expect(createServiceZoneSchema.safeParse({ ...base, hub_lat: 0, hub_lng: 0, polygon_geojson: poly }).success).toBe(false);
    expect(updateServiceZoneSchema.safeParse({ hub_lat: 17 }).success).toBe(false);
    expect(updateServiceZoneSchema.safeParse({ hub_lat: 17, hub_lng: 78 }).success).toBe(true);
    expect(updateServiceZoneSchema.safeParse({}).success).toBe(false);
  });

  it('enforces slot invariants', () => {
    const slot = { name: 'Morning', slot_type: 'MORNING_SUB', window_start: '06:00', window_end: '08:00', cutoff_time: null };
    expect(createDeliverySlotSchema.safeParse(slot).success).toBe(true);
    expect(createDeliverySlotSchema.safeParse({ ...slot, cutoff_time: '22:00' }).success).toBe(false);
    expect(createDeliverySlotSchema.safeParse({ ...slot, is_express: true, express_modifier_type: 'SURCHARGE', express_modifier_paise: 1000 }).success).toBe(false);
    expect(createDeliverySlotSchema.safeParse({ ...slot, window_end: '06:00' }).success).toBe(false);
    expect(createDeliverySlotSchema.safeParse({ ...slot, window_start: '25:00' }).success).toBe(false);
    const oneTime = { ...slot, slot_type: 'ONE_TIME' };
    expect(createDeliverySlotSchema.safeParse(oneTime).success).toBe(false);
    expect(createDeliverySlotSchema.safeParse({ ...oneTime, cutoff_time: '12:00:00' }).success).toBe(true);
    expect(createDeliverySlotSchema.safeParse({ ...oneTime, cutoff_time: '12:00', express_modifier_paise: 500 }).success).toBe(false);
    expect(createDeliverySlotSchema.safeParse({ ...oneTime, cutoff_time: '12:00', is_express: true, express_modifier_type: 'MIN_FLOOR', express_modifier_paise: 500 }).success).toBe(true);
  });

  it('validates contiguous slabs', () => {
    const ok = [{ min_km: 0, max_km: 2, fee_paise: 0 }, { min_km: 2, max_km: 5, fee_paise: 1000 }, { min_km: 5, max_km: null, fee_paise: 2000 }];
    expect(validateContiguousSlabs(ok).ok).toBe(true);
    expect(validateContiguousSlabs([{ min_km: 1, max_km: null, fee_paise: 0 }]).ok).toBe(false);
    expect(validateContiguousSlabs([ok[0]!, { min_km: 3, max_km: null, fee_paise: 1 }]).ok).toBe(false);
    expect(validateContiguousSlabs([ok[0]!, { min_km: 1, max_km: null, fee_paise: 1 }]).ok).toBe(false);
    expect(validateContiguousSlabs([{ min_km: 0, max_km: null, fee_paise: 0 }, { min_km: 2, max_km: null, fee_paise: 1 }]).ok).toBe(false);
    expect(validateContiguousSlabs([ok[0]!, { min_km: 2, max_km: 5, fee_paise: 1 }]).ok).toBe(false);
    expect(validateContiguousSlabs([]).ok).toBe(false);
    const cfg = { applies_to: 'ONE_TIME', mov_free_above_paise: 30000, grace_buffer_km: 0.5, pricing_mode: 'SLABS' };
    expect(updateDeliveryFeeConfigSchema.safeParse({ ...cfg, slabs_json: ok }).success).toBe(true);
    expect(updateDeliveryFeeConfigSchema.safeParse({ ...cfg, slabs_json: [ok[0], ok[2]] }).success).toBe(false);
    expect(updateDeliveryFeeConfigSchema.safeParse({ ...cfg, slabs_json: [] }).success).toBe(false);
    expect(updateDeliveryFeeConfigSchema.safeParse({ ...cfg, grace_buffer_km: 11, slabs_json: ok }).success).toBe(false);
    expect(updateDeliveryFeeConfigSchema.safeParse({ ...cfg, pricing_mode: 'BASE_PLUS_KM', base_fee_paise: 1000, per_km_fee_paise: 500 }).success).toBe(true);
  });

  it('whitelists CMS keys and policy slugs', () => {
    const policy = (slug: string, key = `policy:${slug}`) => ({
      key, value_json: { slug, title: 'T', version: '1.0', effective_date: '2026-12-18', markdown: '# x' },
    });
    expect(updateCmsSettingSchema.safeParse(policy('refund-policy')).success).toBe(true);
    expect(updateCmsSettingSchema.safeParse(policy('cookies')).success).toBe(false);
    expect(updateCmsSettingSchema.safeParse(policy('terms', 'policy:privacy')).success).toBe(false);
    expect(updateCmsSettingSchema.safeParse({ key: 'wallet_caps', value_json: { global_max_wallet_balance_paise: 500000, type1_low_balance_warning_paise: 15000 } }).success).toBe(true);
    expect(updateCmsSettingSchema.safeParse({ key: 'wallet_caps', value_json: { global_max_wallet_balance_paise: 1 } }).success).toBe(false);
    expect(updateCmsSettingSchema.safeParse({ key: 'cod_limits', value_json: { max_cod_order_paise: 200000, max_open_cod_orders: 2, cod_cooldown_seconds: 60 } }).success).toBe(true);
  });

  it('validates legal profile GSTIN / FSSAI / state code', () => {
    const profile = {
      legal_name: 'Sahasra Group', trade_name: 'Eggscellent', gstin: '36ABCDE1234F1Z5', fssai_number: '12345678901234',
      address_text: 'Alwal, Secunderabad', state_code: '36',
    };
    expect(createStoreLegalProfileSchema.safeParse(profile).success).toBe(true);
    expect(createStoreLegalProfileSchema.safeParse({ ...profile, gstin: '36abcde1234f1z5' }).success).toBe(false);
    expect(createStoreLegalProfileSchema.safeParse({ ...profile, fssai_number: '1234567890123' }).success).toBe(false);
    expect(createStoreLegalProfileSchema.safeParse({ ...profile, state_code: '3' }).success).toBe(false);
  });

  it('never accepts a client-supplied legal profile effective_from (server stamps NOW())', () => {
    const profile = {
      legal_name: 'Sahasra Group', trade_name: 'Eggscellent', gstin: '36ABCDE1234F1Z5', fssai_number: '12345678901234',
      address_text: 'Alwal, Secunderabad', state_code: '36',
    };
    const ok = createStoreLegalProfileSchema.safeParse(profile);
    expect(ok.success).toBe(true);
    expect(ok.success && 'effective_from' in ok.data).toBe(false);
    for (const effective_from of ['2026-01-01T00:00:00Z', '2999-01-01T00:00:00+05:30', '2000-01-01T00:00:00.000Z', null, '']) {
      expect(createStoreLegalProfileSchema.safeParse({ ...profile, effective_from }).success).toBe(false);
    }
  });

  it('validates staff PIN, phone and update minimum', () => {
    const staff = { phone: '9876543210', full_name: 'Ravi', role: 'DELIVERY_PARTNER', pin: '123456' };
    expect(createStaffSchema.parse(staff).phone).toBe('+919876543210');
    expect(createStaffSchema.safeParse({ ...staff, pin: '12345' }).success).toBe(false);
    expect(createStaffSchema.safeParse({ ...staff, phone: '1234567890' }).success).toBe(false);
    expect(createStaffSchema.safeParse({ ...staff, role: 'CUSTOMER' }).success).toBe(false);
    expect(updateStaffSchema.safeParse({}).success).toBe(false);
    expect(updateStaffSchema.safeParse({ pin: '654321' }).success).toBe(true);
  });

  it('validates campaigns, automation keys and deletion approval', () => {
    const base = { name: 'Promo', channel: 'IN_APP', message_body: 'Hi', schedule_type: 'INSTANT' };
    expect(createCampaignSchema.safeParse(base).success).toBe(true);
    expect(createCampaignSchema.safeParse({ ...base, channel: 'WHATSAPP' }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...base, channel: 'BOTH', template_name: 'promo_v1' }).success).toBe(true);
    expect(createCampaignSchema.safeParse({ ...base, schedule_type: 'ONCE', run_time_ist: '09:00' }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...base, schedule_type: 'ONCE', scheduled_date: '2026-12-30', run_time_ist: '09:00' }).success).toBe(true);
    expect(createCampaignSchema.safeParse({ ...base, schedule_type: 'RECURRING_DAILY' }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...base, filter_json: { bogus: 1 } }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...base, filter_json: { audience: 'ACTIVE_SUBSCRIBERS' } }).success).toBe(true);
    expect(automationJobKeySchema.options).toHaveLength(7);
    expect(automationJobKeySchema.safeParse('NOPE').success).toBe(false);
    expect(updateAutomationScheduleSchema.safeParse({}).success).toBe(false);
    expect(updateAutomationScheduleSchema.safeParse({ is_enabled: false }).success).toBe(true);
    expect(approveAccountDeletionSchema.safeParse({ confirm_no_recent_pg_refund_or_debit: false }).success).toBe(false);
    expect(approveAccountDeletionSchema.safeParse({ confirm_no_recent_pg_refund_or_debit: true }).success).toBe(true);
  });
});

describe('validateServiceZoneGeometry hardening', () => {
  const bad = (g: unknown, lat = 17.05, lng = 78.05) => () => validateServiceZoneGeometry(g, lat, lng);
  it('rejects malformed geometry with VALIDATION_ERROR', () => {
    const expectInvalid = (fn: () => unknown) => expect(fn).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [[[78, 17], [78.1, 17], [78.1, 17.1], [78, 17.2]]] }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [[[78, 17], [78.1, 17], [78, 17]]] }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [[[78, 17], [78.1, 17], [78, 17], [78, 17]]] }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [[[78, 17], [NaN, 17], [78.1, 17.1], [78, 17]]] }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [[[200, 17], [78.1, 17], [78.1, 17.1], [200, 17]]] }));
    expectInvalid(bad({ type: 'Polygon', coordinates: [] }));
    expectInvalid(bad({ type: 'MultiPolygon', coordinates: [] }));
    expectInvalid(bad({ type: 'MultiPolygon', coordinates: [[]] }));
    expectInvalid(bad(poly, 0, 0));
    expectInvalid(bad(poly, NaN, 78));
  });
  it('accepts valid Polygon and MultiPolygon', () => {
    expect(validateServiceZoneGeometry(poly, 17.05, 78.05).type).toBe('Polygon');
    expect(validateServiceZoneGeometry({ type: 'MultiPolygon', coordinates: [[ring]] }, 17.05, 78.05).type).toBe('MultiPolygon');
  });
});

describe('reevaluateAllActiveAddresses', () => {
  const zone = { id: 'z1', name: 'Alwal', hub_lat: 17.05, hub_lng: 78.05, polygon_geojson: poly, is_active: true };
  const addr = (id: string, lat: number, lng: number, serviceable: boolean, zoneId: string | null, km: number, extra: Row = {}) => ({
    id, user_id: `user-${id}`, tag: 'Home', recipient_name: 'Ravi', flat_floor: '1A', building_street: 'MG Road',
    landmark: null, pincode: '500010', lat, lng, is_serviceable: serviceable, service_zone_id: zoneId, distance_km: km,
    is_default: true, is_deleted: false, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    ...extra,
  });
  const pad = (n: number) => String(n).padStart(4, '0');

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    pageQueries.length = 0;
    updates.length = 0;
    upserts.length = 0;
    inCalls.length = 0;
    selects.length = 0;
    rpcCalls.length = 0;
    rpcOverride.omitCount = false;
    rpcOverride.error = null;
    rpcOverride.beforeApply = null;
    store.service_zones = [zone, { ...zone, id: 'z2', is_active: false }];
  });

  const RPC = 'rpc_bulk_update_address_serviceability';
  const UPDATE_KEYS = ['distance_km', 'expected_lat', 'expected_lng', 'id', 'is_serviceable', 'service_zone_id'];
  const PII_KEYS = ['user_id', 'tag', 'recipient_name', 'flat_floor', 'building_street', 'landmark', 'pincode', 'is_default'];
  const sentUpdates = () => rpcCalls.flatMap((c) => c.args.p_updates as Row[]);

  it('persists each page with ONE bulk serviceability RPC carrying only non-PII CAS fields (zero upsert/update)', async () => {
    store.addresses = [
      addr('a1', 17.05, 78.05, true, 'z1', 0), // unchanged
      addr('a2', 17.06, 78.06, false, null, 3), // becomes serviceable
      addr('a3', 20, 80, true, 'z1', 4), // becomes unserviceable
      addr('a4', 20, 80, true, 'z1', 2), // becomes unserviceable
    ];
    const summary = await reevaluateAllActiveAddresses({ pageSize: 2 });
    expect(summary.skipped).toBe(false);
    expect(updates).toHaveLength(0);
    expect(upserts).toHaveLength(0);
    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls.every((c) => c.name === RPC && Object.keys(c.args).join() === 'p_updates')).toBe(true);
    expect(rpcCalls.map((c) => (c.args.p_updates as Row[]).map((r) => r.id))).toEqual([['a2'], ['a3', 'a4']]);
    for (const row of sentUpdates()) {
      expect(Object.keys(row).sort()).toEqual(UPDATE_KEYS);
      for (const k of PII_KEYS) expect(row).not.toHaveProperty(k);
      expect(typeof row.distance_km).toBe('number');
      expect(row.distance_km).toBeGreaterThanOrEqual(0);
      expect(row.distance_km).toBeLessThanOrEqual(9999.99);
    }
    expect(rpcCalls[0]!.args.p_updates).toEqual([
      { id: 'a2', is_serviceable: true, service_zone_id: 'z1', distance_km: expect.any(Number), expected_lat: 17.06, expected_lng: 78.06 },
    ]);
    expect(rpcCalls[1]!.args.p_updates).toEqual([
      { id: 'a3', is_serviceable: false, service_zone_id: null, distance_km: 4, expected_lat: 20, expected_lng: 80 },
      { id: 'a4', is_serviceable: false, service_zone_id: null, distance_km: 2, expected_lat: 20, expected_lng: 80 },
    ]);
    expect(summary.updatedCount).toBe(3);
  });

  it('reads strictly the 6 non-PII address columns', async () => {
    store.addresses = [addr('a1', 20, 80, true, 'z1', 1)];
    await reevaluateAllActiveAddresses();
    const addrSelects = selects.filter((s) => s.table === 'addresses');
    expect(addrSelects.length).toBeGreaterThan(0);
    for (const sel of addrSelects) {
      expect(sel.cols.split(',').map((c) => c.trim()).sort()).toEqual(
        ['distance_km', 'id', 'is_serviceable', 'lat', 'lng', 'service_zone_id'],
      );
    }
  });

  it('updatedCount reflects the RPC updated_count when the DB skips concurrently deleted/moved rows', async () => {
    store.addresses = [
      addr('a1', 20, 80, true, 'z1', 1),
      addr('a2', 20, 80, true, 'z1', 1),
      addr('a3', 20, 80, true, 'z1', 1),
    ];
    // Concurrent DPDP delete (a1) and pin move (a2) land between the SELECT and the RPC.
    rpcOverride.beforeApply = () => {
      store.addresses = store.addresses!.filter((r) => r.id !== 'a1');
      store.addresses.find((r) => r.id === 'a2')!.lat = 20.5;
    };
    const summary = await reevaluateAllActiveAddresses();
    expect(rpcCalls).toHaveLength(1);
    expect(sentUpdates().map((r) => r.id)).toEqual(['a1', 'a2', 'a3']);
    expect(summary.updatedCount).toBe(1);
    expect(store.addresses!.map((r) => r.id)).toEqual(['a2', 'a3']); // a1 never resurrected
    expect(store.addresses!.find((r) => r.id === 'a2')).toMatchObject({ lat: 20.5, is_serviceable: true });
    expect(store.addresses!.find((r) => r.id === 'a3')).toMatchObject({ is_serviceable: false, service_zone_id: null });
  });

  it('falls back to pageUpdates.length when a minimal RPC mock omits updated_count', async () => {
    rpcOverride.omitCount = true;
    store.addresses = [addr('a1', 20, 80, true, 'z1', 1), addr('a2', 20, 80, true, 'z1', 1)];
    const summary = await reevaluateAllActiveAddresses();
    expect(summary.updatedCount).toBe(2);
  });

  it('throws INTERNAL_ERROR when the bulk RPC fails', async () => {
    rpcOverride.error = { message: 'boom' };
    store.addresses = [addr('a1', 20, 80, true, 'z1', 1)];
    await expect(reevaluateAllActiveAddresses()).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'Failed to persist address re-evaluation updates.',
    });
  });

  it('chunks every .in() call at <= 100 UUIDs (250 addresses / 250 users -> 100/100/50)', async () => {
    store.addresses = Array.from({ length: 250 }, (_, i) => addr(`a${pad(i)}`, 20, 80, true, 'z1', 1));
    store.users = Array.from({ length: 250 }, (_, i) => ({ id: `u${pad(i)}`, subscription_address_id: `a${pad(i)}` }));
    store.subscriptions = Array.from({ length: 250 }, (_, i) => ({ id: `s${pad(i)}`, user_id: `u${pad(i)}`, status: 'ACTIVE' }));
    const summary = await reevaluateAllActiveAddresses();
    expect(GEO_REEVAL_IN_CHUNK_SIZE).toBe(100);
    expect(inCalls.length).toBeGreaterThan(0);
    expect(inCalls.every((c) => c.size <= GEO_REEVAL_IN_CHUNK_SIZE)).toBe(true);
    expect(inCalls.filter((c) => c.table === 'users').map((c) => c.size)).toEqual([100, 100, 50]);
    expect(inCalls.filter((c) => c.table === 'subscriptions').map((c) => c.size)).toEqual([100, 100, 50]);
    expect(summary.newlyUnserviceableAddressCount).toBe(250);
    expect(summary.newlyUnserviceableActiveSubscriberCount).toBe(250);
  });

  it('keyset-paginates ACTIVE subscriptions so subscribers beyond row 1,000 are never truncated', async () => {
    store.addresses = Array.from({ length: 100 }, (_, i) => addr(`a${pad(i)}`, 20, 80, true, 'z1', 1));
    store.users = Array.from({ length: 100 }, (_, i) => ({ id: `u${pad(i)}`, subscription_address_id: `a${pad(i)}` }));
    // 1,000 rows for u0000 first, then 100 rows (one per user) at positions 1,001-1,100.
    store.subscriptions = [
      ...Array.from({ length: 1000 }, (_, i) => ({ id: `s${pad(i)}`, user_id: 'u0000', status: 'ACTIVE' })),
      ...Array.from({ length: 100 }, (_, i) => ({ id: `s${pad(1000 + i)}`, user_id: `u${pad(i)}`, status: 'ACTIVE' })),
    ];
    const summary = await reevaluateAllActiveAddresses();
    expect(inCalls.filter((c) => c.table === 'subscriptions')).toHaveLength(3);
    expect(summary.newlyUnserviceableActiveSubscriberCount).toBe(100);
    expect(summary.affectedSubscriberUserIds).toHaveLength(100);
    expect(new Set(summary.affectedSubscriberUserIds).size).toBe(100);
    expect(summary.affectedSubscriberUserIds).toContain('u0099');
  });

  it('paginates by keyset and only writes diffs', async () => {
    store.addresses = [
      addr('a1', 17.05, 78.05, true, 'z1', 0), // unchanged
      addr('a2', 17.06, 78.06, false, null, 3), // becomes serviceable
      addr('a3', 20, 80, true, 'z1', 4), // becomes unserviceable
      addr('a4', 20, 80, false, null, 5), // already unserviceable, unchanged
      addr('a5', 17.07, 78.07, true, 'z1', 1.1), // distance corrected
      addr('a6', 17, 78, true, 'z1', 1, { is_deleted: true }), // ignored
    ];
    const summary = await reevaluateAllActiveAddresses({ pageSize: 2 });
    expect(pageQueries.map((p) => p.limit)).toEqual([2, 2, 2]);
    expect(pageQueries.map((p) => p.gt)).toEqual([undefined, 'a2', 'a4']);
    expect(summary).toMatchObject({ totalEvaluated: 5, serviceableCount: 3, unserviceableCount: 2, updatedCount: 3, newlyUnserviceableAddressCount: 1 });
    expect(updates).toHaveLength(0);
    expect(upserts).toHaveLength(0);
    expect(rpcCalls.every((c) => c.name === RPC)).toBe(true);
    expect(sentUpdates().map((r) => r.id).sort()).toEqual(['a2', 'a3', 'a5']);
    const a3 = sentUpdates().find((r) => r.id === 'a3')!;
    expect(a3).toEqual({ id: 'a3', is_serviceable: false, service_zone_id: null, distance_km: 4, expected_lat: 20, expected_lng: 80 });
    expect(store.addresses![2]!.distance_km).toBe(4);
    expect(store.addresses![5]!.is_deleted).toBe(true);
  });

  it('clamps page size to 500', async () => {
    store.addresses = [addr('a1', 17.05, 78.05, true, 'z1', 0)];
    await reevaluateAllActiveAddresses({ pageSize: 999 });
    expect(GEO_REEVAL_MAX_BATCH_SIZE).toBe(500);
    expect(pageQueries[0]!.limit).toBe(500);
    await reevaluateAllActiveAddresses({ pageSize: 0 });
    expect(pageQueries[1]!.limit).toBe(1);
  });

  it('counts distinct ACTIVE subscribers on newly unserviceable canonical flats', async () => {
    store.addresses = [
      addr('a1', 20, 80, true, 'z1', 1), // u1 ACTIVE (+ second ACTIVE sub)
      addr('a2', 20, 80, true, 'z1', 1), // u2 PAUSED
      addr('a3', 20, 80, true, 'z1', 1), // u3 CANCELLED
      addr('a4', 20, 80, false, null, 1), // already unserviceable, u4 ACTIVE
      addr('a5', 20, 80, true, 'z1', 1), // not anyone's canonical address
    ];
    store.users = [
      { id: 'u1', subscription_address_id: 'a1' }, { id: 'u2', subscription_address_id: 'a2' },
      { id: 'u3', subscription_address_id: 'a3' }, { id: 'u4', subscription_address_id: 'a4' },
    ];
    store.subscriptions = [
      { id: 's1', user_id: 'u1', status: 'ACTIVE' }, { id: 's2', user_id: 'u1', status: 'ACTIVE' },
      { id: 's3', user_id: 'u2', status: 'PAUSED' }, { id: 's4', user_id: 'u3', status: 'CANCELLED' },
      { id: 's5', user_id: 'u4', status: 'ACTIVE' },
    ];
    const summary = await reevaluateAllActiveAddresses();
    expect(summary.newlyUnserviceableAddressCount).toBe(4);
    expect(summary.newlyUnserviceableActiveSubscriberCount).toBe(1);
    expect(summary.affectedSubscriberUserIds).toEqual(['u1']);
    expect(inCalls.every((c) => c.size <= 100)).toBe(true);
  });
});
