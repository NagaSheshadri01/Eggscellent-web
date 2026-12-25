import 'server-only';
import { revalidatePath } from 'next/cache';
import { writeAuditLog } from '@/server/domain/export.service';
import {
  reevaluateAllActiveAddresses,
  validateServiceZoneGeometry,
  type AddressReevaluationSummary,
} from '@/server/domain/geo.service';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { AppRole } from '@/server/auth/sessions';
import {
  validateContiguousSlabs,
  type CreateDeliverySlotInput,
  type CreateServiceZoneInput,
  type CreateStoreLegalProfileInput,
  type UpdateCmsSettingInput,
  type UpdateDeliveryFeeConfigInput,
  type UpdateDeliverySlotInput,
  type UpdateServiceZoneInput,
} from '@/shared/schemas/admin-config';
import type { Json } from '@/shared/types/database.types';

export interface SettingsActor {
  userId: string;
  role: AppRole;
}

export function revalidateStorefrontSettings(policySlug?: string): void {
  try {
    revalidatePath('/');
    revalidatePath('/products/[slug]', 'page');
    if (policySlug) revalidatePath('/policies/' + policySlug);
  } catch {
    // No-op outside a Next.js request context (e.g. unit tests).
  }
}

const internal = (scope: string, error: unknown): HttpError => {
  logError(scope, error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
};

const isUniqueViolation = (error: { code?: string } | null | undefined): boolean => error?.code === '23505';
const notFound = (what: string): HttpError => new HttpError(404, 'NOT_FOUND', `${what} not found.`);
const duplicateZone = (): HttpError =>
  new HttpError(409, 'DUPLICATE_ZONE_NAME', 'A service zone with this name already exists.');
const activeMorningExists = (): HttpError =>
  new HttpError(409, 'ACTIVE_MORNING_SLOT_EXISTS', 'Only one active morning subscription slot is allowed.');

/* ───────────── Service zones ───────────── */

export async function listAdminServiceZones() {
  const { data, error } = await getAdminClient()
    .from('service_zones')
    .select('*')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw internal('list service zones failed', error);
  return { zones: data ?? [] };
}

export async function createServiceZone(actor: SettingsActor, input: CreateServiceZoneInput, ipAddress?: string | null) {
  validateServiceZoneGeometry(input.polygon_geojson, input.hub_lat, input.hub_lng);
  const { data, error } = await getAdminClient()
    .from('service_zones')
    .insert({ ...input, polygon_geojson: input.polygon_geojson as unknown as NonNullable<Json> })
    .select('*')
    .single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw duplicateZone();
    throw internal('create service zone failed', error);
  }
  const reevaluation = await reevaluateAllActiveAddresses();
  await writeAuditLog({
    action: 'SERVICE_ZONE_CREATED',
    actor_user_id: actor.userId,
    target_type: 'service_zone',
    target_id: data.id,
    metadata: {
      zone_name: data.name,
      is_active: data.is_active ? 1 : 0,
      total_evaluated: reevaluation.totalEvaluated,
      newly_unserviceable_subscribers: reevaluation.newlyUnserviceableActiveSubscriberCount,
    },
    ipAddress,
  });
  return { zone: data, reevaluation };
}

export async function updateServiceZone(
  actor: SettingsActor,
  zoneId: string,
  input: UpdateServiceZoneInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const existing = await db.from('service_zones').select('*').eq('id', zoneId).maybeSingle();
  if (existing.error) throw internal('load service zone failed', existing.error);
  if (!existing.data) throw notFound('Service zone');
  const current = existing.data;
  const geometryOrActiveChanged =
    input.polygon_geojson !== undefined ||
    input.hub_lat !== undefined ||
    input.hub_lng !== undefined ||
    (input.is_active !== undefined && input.is_active !== current.is_active);
  if (geometryOrActiveChanged) {
    validateServiceZoneGeometry(
      input.polygon_geojson ?? current.polygon_geojson,
      input.hub_lat ?? current.hub_lat,
      input.hub_lng ?? current.hub_lng,
    );
  }
  const patch = {
    ...input,
    ...(input.polygon_geojson ? { polygon_geojson: input.polygon_geojson as unknown as NonNullable<Json> } : {}),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await db.from('service_zones').update(patch).eq('id', zoneId).select('*').single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw duplicateZone();
    throw internal('update service zone failed', error);
  }
  const reevaluation: AddressReevaluationSummary = geometryOrActiveChanged
    ? await reevaluateAllActiveAddresses()
    : {
        totalEvaluated: 0,
        updatedCount: 0,
        serviceableCount: 0,
        unserviceableCount: 0,
        newlyUnserviceableAddressCount: 0,
        newlyUnserviceableActiveSubscriberCount: 0,
        affectedSubscriberUserIds: [],
        skipped: true,
      };
  await writeAuditLog({
    action: 'SERVICE_ZONE_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'service_zone',
    target_id: zoneId,
    metadata: {
      changed_fields: Object.keys(input).sort().join(','),
      total_evaluated: reevaluation.totalEvaluated,
      newly_unserviceable_subscribers: reevaluation.newlyUnserviceableActiveSubscriberCount,
    },
    ipAddress,
  });
  return { zone: data, reevaluation };
}

/* ───────────── Delivery slots ───────────── */

export interface MergedSlot {
  slot_type: 'MORNING_SUB' | 'ONE_TIME';
  window_start: string;
  window_end: string;
  cutoff_time: string | null;
  is_express: boolean;
  express_modifier_type: 'NONE' | 'SURCHARGE' | 'MIN_FLOOR';
  express_modifier_paise: number;
}

const toSeconds = (t: string): number => {
  const [h, m, s] = t.split(':').map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
};

export function assertMergedSlotInvariants(slot: MergedSlot): void {
  const bad = (message: string): never => {
    throw new HttpError(400, 'VALIDATION_ERROR', message);
  };
  if (toSeconds(slot.window_end) <= toSeconds(slot.window_start)) bad('window_end must be after window_start.');
  if (slot.slot_type === 'MORNING_SUB') {
    if (slot.cutoff_time !== null) bad('A morning subscription slot cannot have a cutoff time.');
    if (slot.is_express !== false) bad('A morning subscription slot cannot be express.');
    if (slot.express_modifier_type !== 'NONE' || slot.express_modifier_paise !== 0) {
      bad('A morning subscription slot cannot have an express modifier.');
    }
  }
  if (slot.slot_type === 'ONE_TIME' && slot.cutoff_time === null) bad('A one-time slot requires a cutoff time.');
  if (slot.is_express === false && (slot.express_modifier_type !== 'NONE' || slot.express_modifier_paise !== 0)) {
    bad('A non-express slot cannot have an express modifier.');
  }
}

async function otherActiveMorningSlotExists(excludeId?: string): Promise<boolean> {
  const { data, error } = await getAdminClient()
    .from('delivery_slots')
    .select('id')
    .eq('slot_type', 'MORNING_SUB')
    .eq('is_active', true);
  if (error) throw internal('active morning slot check failed', error);
  return (data ?? []).some((row) => row.id !== excludeId);
}

export async function listAdminDeliverySlots() {
  const { data, error } = await getAdminClient()
    .from('delivery_slots')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw internal('list delivery slots failed', error);
  return { slots: data ?? [] };
}

export async function createDeliverySlot(actor: SettingsActor, input: CreateDeliverySlotInput, ipAddress?: string | null) {
  assertMergedSlotInvariants(input);
  if (input.slot_type === 'MORNING_SUB' && input.is_active !== false && (await otherActiveMorningSlotExists())) {
    throw activeMorningExists();
  }
  const { data, error } = await getAdminClient().from('delivery_slots').insert(input).select('*').single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw activeMorningExists();
    throw internal('create delivery slot failed', error);
  }
  await writeAuditLog({
    action: 'DELIVERY_SLOT_CREATED',
    actor_user_id: actor.userId,
    target_type: 'delivery_slot',
    target_id: data.id,
    metadata: { name: data.name, slot_type: data.slot_type, is_active: data.is_active ? 1 : 0 },
    ipAddress,
  });
  return { slot: data };
}

export async function updateDeliverySlot(
  actor: SettingsActor,
  slotId: string,
  input: UpdateDeliverySlotInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const existing = await db.from('delivery_slots').select('*').eq('id', slotId).maybeSingle();
  if (existing.error) throw internal('load delivery slot failed', existing.error);
  if (!existing.data) throw notFound('Delivery slot');
  const merged = { ...existing.data, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  assertMergedSlotInvariants(merged);
  if (merged.slot_type === 'MORNING_SUB' && merged.is_active === true && (await otherActiveMorningSlotExists(slotId))) {
    throw activeMorningExists();
  }
  const { data, error } = await db
    .from('delivery_slots')
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq('id', slotId)
    .select('*')
    .single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw activeMorningExists();
    throw internal('update delivery slot failed', error);
  }
  await writeAuditLog({
    action: 'DELIVERY_SLOT_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'delivery_slot',
    target_id: slotId,
    metadata: { changed_fields: Object.keys(input).sort().join(',') },
    ipAddress,
  });
  return { slot: data };
}

/* ───────────── Delivery fee configs ───────────── */

export async function listAdminFeeConfigs() {
  const { data, error } = await getAdminClient()
    .from('delivery_fee_configs')
    .select('*')
    .order('applies_to', { ascending: true });
  if (error) throw internal('list fee configs failed', error);
  return { fee_configs: data ?? [] };
}

export async function updateDeliveryFeeConfig(
  actor: SettingsActor,
  input: UpdateDeliveryFeeConfigInput,
  ipAddress?: string | null,
) {
  if (input.pricing_mode === 'SLABS') {
    const result = validateContiguousSlabs(input.slabs_json);
    if (!result.ok) throw new HttpError(400, 'VALIDATION_ERROR', result.message);
  }
  const db = getAdminClient();
  const row = {
    ...input,
    slabs_json: input.slabs_json as unknown as NonNullable<Json>,
    updated_by: actor.userId,
    updated_at: new Date().toISOString(),
  };
  const existing = await db.from('delivery_fee_configs').select('id').eq('applies_to', input.applies_to).maybeSingle();
  if (existing.error) throw internal('load fee config failed', existing.error);
  const res = existing.data
    ? await db.from('delivery_fee_configs').update(row).eq('applies_to', input.applies_to).select('*').single()
    : await db.from('delivery_fee_configs').insert(row).select('*').single();
  if (res.error || !res.data) throw internal('save fee config failed', res.error);
  await writeAuditLog({
    action: 'DELIVERY_FEE_CONFIG_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'delivery_fee_config',
    target_id: res.data.id,
    metadata: {
      applies_to: input.applies_to,
      pricing_mode: input.pricing_mode,
      mov_free_above_paise: input.mov_free_above_paise,
    },
    ipAddress,
  });
  return { fee_config: res.data };
}

/* ───────────── CMS settings & policies ───────────── */

const UNSAFE_MD_LINK = /\]\s*\(\s*<?\s*(?:javascript|vbscript|data)\s*:/i;

export async function listAdminCmsSettings() {
  const { data, error } = await getAdminClient().from('cms_and_settings').select('*').order('key', { ascending: true });
  if (error) throw internal('list cms settings failed', error);
  return { settings: data ?? [] };
}

export async function updateAdminCmsSetting(actor: SettingsActor, input: UpdateCmsSettingInput, ipAddress?: string | null) {
  let policySlug: string | undefined;
  if (input.key.startsWith('policy:')) {
    policySlug = input.key.slice('policy:'.length);
    const markdown = (input.value_json as { markdown?: unknown }).markdown;
    if (typeof markdown === 'string' && UNSAFE_MD_LINK.test(markdown)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Policy links may only use https:, mailto:, or tel: URLs.');
    }
  }
  const { data, error } = await getAdminClient()
    .from('cms_and_settings')
    .upsert(
      {
        key: input.key,
        value_json: input.value_json as unknown as NonNullable<Json>,
        updated_by: actor.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' },
    )
    .select('*')
    .single();
  if (error || !data) throw internal('save cms setting failed', error);
  await writeAuditLog({
    action: 'CMS_SETTING_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'cms_setting',
    metadata: { key: input.key },
    ipAddress,
  });
  revalidateStorefrontSettings(policySlug);
  return { setting: data };
}

/* ───────────── Store legal profiles (append-only) ───────────── */

export async function listStoreLegalProfiles() {
  const { data, error } = await getAdminClient()
    .from('store_legal_profiles')
    .select('*')
    .order('effective_from', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw internal('list legal profiles failed', error);
  const profiles = data ?? [];
  const now = Date.now();
  const active = profiles.find((p) => new Date(p.effective_from).getTime() <= now);
  return { profiles, active_profile_id: active?.id ?? null };
}

export async function createStoreLegalProfile(
  actor: SettingsActor,
  input: CreateStoreLegalProfileInput,
  ipAddress?: string | null,
) {
  // effective_from is always the server clock (never client-supplied) so the newest row is the one
  // rpc_complete_order_delivery picks via ORDER BY effective_from DESC LIMIT 1, matching the Admin UI.
  const { data, error } = await getAdminClient()
    .from('store_legal_profiles')
    .insert({
      legal_name: input.legal_name,
      trade_name: input.trade_name,
      gstin: input.gstin,
      fssai_number: input.fssai_number,
      address_text: input.address_text,
      state_code: input.state_code,
      effective_from: new Date().toISOString(),
      created_by: actor.userId,
    })
    .select('*')
    .single();
  if (error || !data) throw internal('create legal profile failed', error);
  await writeAuditLog({
    action: 'STORE_LEGAL_PROFILE_CREATED',
    actor_user_id: actor.userId,
    target_type: 'store_legal_profile',
    target_id: String(data.id),
    metadata: {
      profile_id: data.id,
      gstin: data.gstin,
      fssai_number: data.fssai_number,
      state_code: data.state_code,
    },
    ipAddress,
  });
  revalidateStorefrontSettings();
  return { profile: data };
}
