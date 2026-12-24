import 'server-only';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type {
  CreateSubscriptionInput,
  UpdateSubscriptionInput,
  UpsertLedgerOverrideInput,
} from '@/shared/schemas/commerce';
import type { Database, Json } from '@/shared/types/database.types';
import { addIstDays, formatIstDate, formatIstTime } from '@/shared/utils/istTime';

type SubscriptionRow = Database['public']['Tables']['subscriptions']['Row'];
type OverrideRow = Database['public']['Tables']['subscription_ledger_overrides']['Row'];
type VariantRow = Database['public']['Tables']['product_variants']['Row'];
type ParentRow = Database['public']['Tables']['parent_products']['Row'];
type AddressRow = Database['public']['Tables']['addresses']['Row'];
type PricingTier = Database['public']['Enums']['pricing_tier_enum'];

const DEFAULT_MORNING_CUTOFF = '22:00:00';
const DEFAULT_LOW_BALANCE_PAISE = 15000;
const DEFAULT_LEDGER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ errors */

interface RpcErrorShape {
  message?: string;
  code?: string;
}

const RPC_ERROR_MAP: Record<string, { status: number; code: string; message: string }> = {
  CUTOFF_PASSED: { status: 423, code: 'CUTOFF_PASSED', message: 'The morning cutoff has passed for this date.' },
  ORPHAN_ADDON_ACTION_REQUIRED: {
    status: 409,
    code: 'ORPHAN_ADDON_ACTION_REQUIRED',
    message: 'Choose what to do with your pending morning add-ons (CANCEL or KEEP_ONE_TIME).',
  },
  DUPLICATE_SUBSCRIPTION: {
    status: 409,
    code: 'DUPLICATE_SUBSCRIPTION',
    message: 'You already have an active or paused subscription for this product.',
  },
  SUBSCRIPTION_ADDRESS_MISMATCH: {
    status: 409,
    code: 'SUBSCRIPTION_ADDRESS_MISMATCH',
    message: 'Subscriptions and morning add-ons must use one delivery address.',
  },
  OUT_OF_SERVICE_AREA: { status: 422, code: 'OUT_OF_SERVICE_AREA', message: 'This address is outside our delivery area.' },
  OUT_OF_STOCK: { status: 409, code: 'OUT_OF_STOCK', message: 'This product is currently unavailable for subscription.' },
  NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Not found.' },
  VALIDATION_ERROR: { status: 400, code: 'VALIDATION_ERROR', message: 'The request is not valid for this subscription.' },
  ACCOUNT_DELETION_PENDING: {
    status: 409,
    code: 'ACCOUNT_DELETION_PENDING',
    message: 'Cancel your account deletion request before changing subscriptions.',
  },
  FORBIDDEN: { status: 403, code: 'FORBIDDEN', message: 'You do not have access to this resource.' },
};

/** Maps an RPC/SQL error to a fixed safe HttpError; unknown errors become plain Errors (500). */
export function mapSubscriptionRpcError(err: RpcErrorShape | Error | null | undefined): Error {
  const message = err?.message ?? '';
  if ((err as RpcErrorShape | undefined)?.code === '23505') return httpFromToken('DUPLICATE_SUBSCRIPTION');
  const token = /^([A-Z_]+):/.exec(message)?.[1];
  if (token === 'VALIDATION_ERROR' && /already scheduled via an active subscription/i.test(message)) {
    return new HttpError(409, 'ADDON_VARIANT_ALREADY_SCHEDULED', 'This product is already part of your subscription on that date. Change its quantity instead.');
  }
  if (token === 'ORPHAN_ADDON_ACTION_REQUIRED') {
    const count = Number(/for (\d+) pending/.exec(message)?.[1]);
    return httpFromToken(token, Number.isFinite(count) ? { unmaterialized_addon_count: count } : undefined);
  }
  if (token && RPC_ERROR_MAP[token]) return httpFromToken(token);
  return new Error(`Subscription RPC failed: ${message}`);
}

function httpFromToken(token: string, details?: Record<string, unknown>): HttpError {
  const mapped = RPC_ERROR_MAP[token]!;
  return new HttpError(mapped.status, mapped.code, mapped.message, details ? { details } : {});
}

function notFound(): HttpError {
  return httpFromToken('NOT_FOUND');
}

function validation(message: string, status = 400): HttpError {
  return new HttpError(status, 'VALIDATION_ERROR', message);
}

/** Interprets a `{ ok: false, error_code }` RPC payload; returns the payload when ok. */
function unwrapRpc(data: Json | null): Record<string, Json | undefined> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Subscription RPC returned an empty payload');
  const result = data as Record<string, Json | undefined>;
  if (result.ok === false) {
    const code = typeof result.error_code === 'string' ? result.error_code : 'UNKNOWN';
    const mapped = mapSubscriptionRpcError({ message: `${code}: rejected` });
    if (mapped instanceof HttpError && code === 'ORPHAN_ADDON_ACTION_REQUIRED' && typeof result.unmaterialized_addon_count === 'number') {
      throw httpFromToken(code, { unmaterialized_addon_count: result.unmaterialized_addon_count });
    }
    throw mapped;
  }
  return result;
}

/* ------------------------------------------------------------- projection */

export type ScheduledSubscription = Pick<SubscriptionRow, 'frequency' | 'start_date' | 'weekdays_mask'>;

function dayIndex(dateIst: string): number {
  return Math.round(Date.parse(`${dateIst}T00:00:00Z`) / DAY_MS);
}

/** Mirrors the scheduling predicate in rpc_upsert_ledger_override / the morning cutoff batch. */
export function isSubscriptionScheduledOnDate(sub: ScheduledSubscription, dateIst: string): boolean {
  if (dateIst < sub.start_date) return false;
  switch (sub.frequency) {
    case 'DAILY':
      return true;
    case 'ALTERNATE_DAYS':
      return (dayIndex(dateIst) - dayIndex(sub.start_date)) % 2 === 0;
    case 'CUSTOM_WEEKDAYS': {
      const weekday = new Date(`${dateIst}T00:00:00Z`).getUTCDay();
      return (sub.weekdays_mask ?? []).includes(weekday);
    }
    default:
      return false;
  }
}

/* ---------------------------------------------------------------- context */

export interface MorningContext {
  morning_cutoff_ist: string;
  today_ist: string;
  time_ist: string;
  is_past_cutoff: boolean;
  d1_ist: string;
  min_start_date_ist: string;
}

function normalizeTime(value: string): string {
  return /^\d{2}:\d{2}$/.test(value) ? `${value}:00` : value.slice(0, 8);
}

export async function getMorningContext(now: Date = new Date()): Promise<MorningContext> {
  const { data, error } = await getAdminClient()
    .from('automation_schedules')
    .select('run_time_ist')
    .eq('job_key', 'MORNING_CUTOFF')
    .maybeSingle();
  if (error) throw new Error(`Schedule read failed: ${error.message}`);
  const cutoff = normalizeTime(data?.run_time_ist ?? DEFAULT_MORNING_CUTOFF);
  const today = formatIstDate(now);
  const time = formatIstTime(now);
  const past = time >= cutoff;
  return {
    morning_cutoff_ist: cutoff,
    today_ist: today,
    time_ist: time,
    is_past_cutoff: past,
    d1_ist: addIstDays(today, 1),
    min_start_date_ist: addIstDays(today, past ? 2 : 1),
  };
}

function assertStartDate(date: string, ctx: MorningContext): void {
  if (date <= ctx.today_ist) throw validation('The date must be in the future.');
  if (date === ctx.d1_ist && ctx.is_past_cutoff) throw httpFromToken('CUTOFF_PASSED');
}

/* ----------------------------------------------------------------- loaders */

interface UserRow {
  subscription_address_id: string | null;
  deletion_requested_at: string | null;
  anonymized_at: string | null;
}

async function loadUser(userId: string): Promise<UserRow> {
  const { data, error } = await getAdminClient()
    .from('users')
    .select('subscription_address_id, deletion_requested_at, anonymized_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(`Profile read failed: ${error.message}`);
  if (!data) throw notFound();
  return data;
}

function assertNotFrozen(user: UserRow): void {
  if (user.deletion_requested_at !== null || user.anonymized_at !== null) {
    throw httpFromToken('ACCOUNT_DELETION_PENDING');
  }
}

async function loadOwnedAddress(userId: string, addressId: string): Promise<AddressRow> {
  const { data, error } = await getAdminClient()
    .from('addresses')
    .select('*')
    .eq('id', addressId)
    .eq('user_id', userId)
    .eq('is_deleted', false)
    .maybeSingle();
  if (error) throw new Error(`Address lookup failed: ${error.message}`);
  if (!data) throw notFound();
  return data;
}

async function loadOwnedSubscription(userId: string, subscriptionId: string): Promise<SubscriptionRow> {
  const { data, error } = await getAdminClient()
    .from('subscriptions')
    .select('*')
    .eq('id', subscriptionId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`Subscription lookup failed: ${error.message}`);
  if (!data) throw notFound();
  return data;
}

async function loadVariantWithParent(variantId: string): Promise<{ variant: VariantRow; parent: ParentRow }> {
  const db = getAdminClient();
  const variantRes = await db.from('product_variants').select('*').eq('id', variantId).maybeSingle();
  if (variantRes.error) throw new Error(`Variant lookup failed: ${variantRes.error.message}`);
  if (!variantRes.data) throw notFound();
  const parentRes = await db.from('parent_products').select('*').eq('id', variantRes.data.parent_product_id).maybeSingle();
  if (parentRes.error) throw new Error(`Product lookup failed: ${parentRes.error.message}`);
  if (!parentRes.data) throw notFound();
  return { variant: variantRes.data, parent: parentRes.data };
}

async function loadMorningSlotId(): Promise<string | null> {
  const { data, error } = await getAdminClient()
    .from('delivery_slots')
    .select('id')
    .eq('slot_type', 'MORNING_SUB')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Slot lookup failed: ${error.message}`);
  return data?.id ?? null;
}

interface WalletInfo {
  available: number;
  locked: number;
  low: number;
}

async function loadWallet(userId: string): Promise<WalletInfo> {
  const db = getAdminClient();
  const [walletRes, capsRes] = await Promise.all([
    db.from('wallets').select('available_balance_paise, locked_balance_paise').eq('user_id', userId).maybeSingle(),
    db.from('cms_and_settings').select('value_json').eq('key', 'wallet_caps').maybeSingle(),
  ]);
  if (walletRes.error) throw new Error(`Wallet read failed: ${walletRes.error.message}`);
  if (capsRes.error) throw new Error(`Wallet caps read failed: ${capsRes.error.message}`);
  const raw = ((capsRes.data?.value_json ?? {}) as Record<string, unknown>).type1_low_balance_warning_paise;
  const low = typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : DEFAULT_LOW_BALANCE_PAISE;
  return {
    available: walletRes.data?.available_balance_paise ?? 0,
    locked: walletRes.data?.locked_balance_paise ?? 0,
    low,
  };
}

interface Core {
  user: UserRow;
  subs: SubscriptionRow[];
  overrides: OverrideRow[];
  variants: Map<string, VariantRow>;
  parents: Map<string, ParentRow>;
  address: AddressRow | null;
}

async function loadCore(userId: string, ctx: MorningContext): Promise<Core> {
  const db = getAdminClient();
  const user = await loadUser(userId);
  const [subsRes, overridesRes, addressRes] = await Promise.all([
    db.from('subscriptions').select('*').eq('user_id', userId).in('status', ['ACTIVE', 'PAUSED']).order('created_at', { ascending: true }),
    db.from('subscription_ledger_overrides').select('*').eq('user_id', userId).eq('is_materialized', false).gte('delivery_date', ctx.d1_ist),
    user.subscription_address_id
      ? db.from('addresses').select('*').eq('id', user.subscription_address_id).eq('user_id', userId).eq('is_deleted', false).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (subsRes.error) throw new Error(`Subscription list failed: ${subsRes.error.message}`);
  if (overridesRes.error) throw new Error(`Override list failed: ${overridesRes.error.message}`);
  if (addressRes.error) throw new Error(`Address lookup failed: ${addressRes.error.message}`);
  const subs = subsRes.data ?? [];
  const overrides = overridesRes.data ?? [];

  const variantIds = [...new Set([...subs.map((s) => s.variant_id), ...overrides.map((o) => o.variant_id)])];
  const variants = new Map<string, VariantRow>();
  const parents = new Map<string, ParentRow>();
  if (variantIds.length > 0) {
    const variantsRes = await db.from('product_variants').select('*').in('id', variantIds);
    if (variantsRes.error) throw new Error(`Variant list failed: ${variantsRes.error.message}`);
    for (const v of variantsRes.data ?? []) variants.set(v.id, v);
    const parentIds = [...new Set([...variants.values()].map((v) => v.parent_product_id))];
    if (parentIds.length > 0) {
      const parentsRes = await db.from('parent_products').select('*').in('id', parentIds);
      if (parentsRes.error) throw new Error(`Product list failed: ${parentsRes.error.message}`);
      for (const p of parentsRes.data ?? []) parents.set(p.id, p);
    }
  }
  return { user, subs, overrides, variants, parents, address: addressRes.data ?? null };
}

/* ------------------------------------------------------------------ quotes */

interface QuoteLine {
  variant_id: string;
  quantity: number;
  pricing_tier: PricingTier;
}

async function quoteMorningBatch(lines: QuoteLine[], address: AddressRow | null, slotId: string | null): Promise<Json | null> {
  if (lines.length === 0 || !address || !address.is_serviceable || !slotId) return null;
  const { data, error } = await getAdminClient().rpc('rpc_calculate_order_quote', {
    p_items: lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, pricing_tier: l.pricing_tier })),
    p_distance_km: address.distance_km,
    p_slot_id: slotId,
    p_fee_scope: 'SUBSCRIPTION',
  });
  if (error) {
    // A single unquotable day (e.g. archived variant) must not break the whole page.
    logError('subscriptions: morning quote failed', error);
    return null;
  }
  return data;
}

function quoteTotal(quote: Json | null): number {
  const total = quote && typeof quote === 'object' && !Array.isArray(quote) ? quote.total_amount_paise : null;
  return typeof total === 'number' ? total : 0;
}

/* -------------------------------------------------------------------- days */

export interface LedgerItem {
  kind: 'SUBSCRIPTION' | 'ONE_TIME_ADDON';
  subscription_id: string | null;
  override_id: string | null;
  variant_id: string;
  product_name: string | null;
  variant_label: string | null;
  quantity: number;
  base_quantity: number;
  is_skipped: boolean;
  pricing_tier: PricingTier;
  unit_price_paise: number;
}

export interface LedgerDay {
  date: string;
  is_locked: boolean;
  items: LedgerItem[];
  scheduled_variant_ids: string[];
  quote: Json | null;
}

function buildDay(core: Core, ctx: MorningContext, date: string): LedgerDay {
  const items: LedgerItem[] = [];
  const scheduled = new Set<string>();
  const labels = (variantId: string) => {
    const variant = core.variants.get(variantId);
    return { variant, name: variant ? (core.parents.get(variant.parent_product_id)?.name ?? null) : null };
  };

  for (const sub of core.subs) {
    if (sub.status !== 'ACTIVE' || !isSubscriptionScheduledOnDate(sub, date)) continue;
    scheduled.add(sub.variant_id);
    const own = core.overrides.filter((o) => o.subscription_id === sub.id && o.delivery_date === date);
    const skipped = own.some((o) => o.override_type === 'SKIP');
    const qtyChange = own.find((o) => o.override_type === 'QTY_CHANGE');
    const { variant, name } = labels(sub.variant_id);
    items.push({
      kind: 'SUBSCRIPTION',
      subscription_id: sub.id,
      override_id: (own.find((o) => o.override_type === 'SKIP') ?? qtyChange)?.id ?? null,
      variant_id: sub.variant_id,
      product_name: name,
      variant_label: variant?.label ?? null,
      quantity: qtyChange ? qtyChange.quantity : sub.quantity,
      base_quantity: sub.quantity,
      is_skipped: skipped,
      pricing_tier: 'SUBSCRIPTION',
      unit_price_paise: variant?.subscription_price_paise ?? 0,
    });
  }

  for (const o of core.overrides) {
    if (o.override_type !== 'ONE_TIME_ADDON' || o.delivery_date !== date) continue;
    const { variant, name } = labels(o.variant_id);
    items.push({
      kind: 'ONE_TIME_ADDON',
      subscription_id: null,
      override_id: o.id,
      variant_id: o.variant_id,
      product_name: name,
      variant_label: variant?.label ?? null,
      quantity: o.quantity,
      base_quantity: o.quantity,
      is_skipped: false,
      pricing_tier: o.pricing_tier,
      unit_price_paise: (o.pricing_tier === 'SUBSCRIPTION' ? variant?.subscription_price_paise : variant?.one_time_price_paise) ?? 0,
    });
  }

  return {
    date,
    is_locked: date === ctx.d1_ist && ctx.is_past_cutoff,
    items,
    scheduled_variant_ids: [...scheduled],
    quote: null,
  };
}

function quoteLinesFor(day: LedgerDay): QuoteLine[] {
  return day.items
    .filter((i) => !i.is_skipped && i.quantity > 0)
    .map((i) => ({ variant_id: i.variant_id, quantity: i.quantity, pricing_tier: i.pricing_tier }));
}

export interface WalletSufficiency {
  available_balance_paise: number;
  locked_balance_paise: number;
  low_balance_threshold_paise: number;
  next_delivery_date: string | null;
  next_delivery_total_paise: number;
  shortfall_paise: number;
  is_low_balance: boolean;
}

function buildSufficiency(wallet: WalletInfo, nextDay: LedgerDay | null): WalletSufficiency {
  const next = quoteTotal(nextDay?.quote ?? null);
  return {
    available_balance_paise: wallet.available,
    locked_balance_paise: wallet.locked,
    low_balance_threshold_paise: wallet.low,
    next_delivery_date: nextDay?.date ?? null,
    next_delivery_total_paise: next,
    shortfall_paise: Math.max(0, next - wallet.available),
    is_low_balance: wallet.available <= wallet.low || (next > 0 && wallet.available < next),
  };
}

function projectDates(ctx: MorningContext, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addIstDays(ctx.d1_ist, i));
}

/* ------------------------------------------------------------------- reads */

export async function listCustomerSubscriptions(userId: string) {
  const ctx = await getMorningContext();
  const [core, wallet, slotId] = await Promise.all([loadCore(userId, ctx), loadWallet(userId), loadMorningSlotId()]);

  const days = projectDates(ctx, DEFAULT_LEDGER_DAYS).map((d) => buildDay(core, ctx, d));
  const nextDay = days.find((d) => quoteLinesFor(d).length > 0) ?? null;
  if (nextDay) nextDay.quote = await quoteMorningBatch(quoteLinesFor(nextDay), core.address, slotId);

  const subscriptions = core.subs.map((sub) => {
    const variant = core.variants.get(sub.variant_id);
    const parent = variant ? core.parents.get(variant.parent_product_id) : undefined;
    return {
      ...sub,
      product_name: parent?.name ?? null,
      product_slug: parent?.slug ?? null,
      image_url: parent?.image_url ?? null,
      variant_label: variant?.label ?? null,
      subscription_price_paise: variant?.subscription_price_paise ?? null,
      subscription_in_stock: variant?.subscription_in_stock ?? null,
    };
  });

  return {
    subscriptions,
    canonical_address: core.address,
    unmaterialized_addon_count: core.overrides.filter((o) => o.override_type === 'ONE_TIME_ADDON').length,
    deletion_requested_at: core.user.deletion_requested_at,
    morning_cutoff_ist: ctx.morning_cutoff_ist,
    today_ist: ctx.today_ist,
    is_past_cutoff: ctx.is_past_cutoff,
    min_start_date_ist: ctx.min_start_date_ist,
    wallet_sufficiency: buildSufficiency(wallet, nextDay),
  };
}

export async function getSubscriptionCalendarLedger(userId: string, daysCount: number = DEFAULT_LEDGER_DAYS) {
  const count = Math.min(30, Math.max(1, Math.trunc(Number.isFinite(daysCount) ? daysCount : DEFAULT_LEDGER_DAYS)));
  const ctx = await getMorningContext();
  const [core, wallet, slotId] = await Promise.all([loadCore(userId, ctx), loadWallet(userId), loadMorningSlotId()]);

  const days = projectDates(ctx, count).map((d) => buildDay(core, ctx, d));
  await Promise.all(
    days.map(async (day) => {
      day.quote = await quoteMorningBatch(quoteLinesFor(day), core.address, slotId);
    }),
  );
  const nextDay = days.find((d) => quoteLinesFor(d).length > 0) ?? null;

  return {
    morning_cutoff_ist: ctx.morning_cutoff_ist,
    today_ist: ctx.today_ist,
    is_past_cutoff: ctx.is_past_cutoff,
    d1_locked: ctx.is_past_cutoff,
    canonical_address: core.address,
    wallet_sufficiency: buildSufficiency(wallet, nextDay),
    days,
  };
}

/* ------------------------------------------------------------------ writes */

function assertSubscribable(variant: VariantRow, parent: ParentRow): void {
  if (variant.is_archived || parent.is_archived || !variant.allow_subscription) {
    throw validation('This product is not available for subscription.', 422);
  }
  if (!variant.subscription_in_stock) throw httpFromToken('OUT_OF_STOCK');
}

export async function createCustomerSubscription(userId: string, input: CreateSubscriptionInput) {
  const db = getAdminClient();
  const user = await loadUser(userId);
  assertNotFrozen(user);

  const ctx = await getMorningContext();
  assertStartDate(input.start_date, ctx);

  const address = await loadOwnedAddress(userId, input.address_id);
  if (address.is_serviceable !== true) throw httpFromToken('OUT_OF_SERVICE_AREA');

  const { variant, parent } = await loadVariantWithParent(input.variant_id);
  assertSubscribable(variant, parent);

  const [subsRes, addonsRes] = await Promise.all([
    db.from('subscriptions').select('id, parent_product_id').eq('user_id', userId).in('status', ['ACTIVE', 'PAUSED']),
    db
      .from('subscription_ledger_overrides')
      .select('id')
      .eq('user_id', userId)
      .eq('override_type', 'ONE_TIME_ADDON')
      .eq('is_materialized', false),
  ]);
  if (subsRes.error) throw new Error(`Subscription lookup failed: ${subsRes.error.message}`);
  if (addonsRes.error) throw new Error(`Add-on lookup failed: ${addonsRes.error.message}`);
  const existing = subsRes.data ?? [];

  if (existing.some((s) => s.parent_product_id === variant.parent_product_id)) {
    throw httpFromToken('DUPLICATE_SUBSCRIPTION');
  }

  const hasCommitments = existing.length > 0 || (addonsRes.data ?? []).length > 0;
  if (hasCommitments && user.subscription_address_id && user.subscription_address_id !== input.address_id) {
    throw httpFromToken('SUBSCRIPTION_ADDRESS_MISMATCH');
  }
  if (user.subscription_address_id !== input.address_id) {
    const upd = await db
      .from('users')
      .update({ subscription_address_id: input.address_id, updated_at: new Date().toISOString() })
      .eq('id', userId);
    if (upd.error) throw new Error(`Canonical address update failed: ${upd.error.message}`);
  }

  const inserted = await db
    .from('subscriptions')
    .insert({
      user_id: userId,
      variant_id: variant.id,
      parent_product_id: variant.parent_product_id,
      frequency: input.frequency,
      weekdays_mask: input.frequency === 'CUSTOM_WEEKDAYS' ? (input.weekdays_mask ?? null) : null,
      quantity: input.quantity,
      handover_mode: input.handover_mode,
      start_date: input.start_date,
      status: 'ACTIVE',
      consecutive_skips: 0,
    })
    .select('*')
    .single();
  if (inserted.error) throw mapSubscriptionRpcError(inserted.error);
  return { subscription: inserted.data, subscription_address_id: input.address_id };
}

export async function updateCustomerSubscription(userId: string, subscriptionId: string, input: UpdateSubscriptionInput) {
  const db = getAdminClient();
  const sub = await loadOwnedSubscription(userId, subscriptionId);

  const rpc = await db.rpc('rpc_pause_or_cancel_subscription', {
    p_user_id: userId,
    p_subscription_id: sub.id,
    p_action: input.action,
    ...(input.orphan_addon_action ? { p_orphan_addon_action: input.orphan_addon_action } : {}),
    ...(input.effective_resume_date ? { p_effective_resume_date: input.effective_resume_date } : {}),
  });
  if (rpc.error) throw mapSubscriptionRpcError(rpc.error);
  const rpc_result = unwrapRpc(rpc.data);
  return { subscription: await loadOwnedSubscription(userId, sub.id), rpc_result };
}

export async function updateCanonicalSubscriptionAddress(userId: string, addressId: string) {
  const address = await loadOwnedAddress(userId, addressId);
  const rpc = await getAdminClient().rpc('rpc_update_subscription_address', {
    p_user_id: userId,
    p_address_id: addressId,
  });
  if (rpc.error) throw mapSubscriptionRpcError(rpc.error);
  unwrapRpc(rpc.data);
  return { subscription_address_id: addressId, address };
}

export async function upsertCustomerLedgerOverride(userId: string, input: UpsertLedgerOverrideInput) {
  if (input.override_type === 'ONE_TIME_ADDON') assertNotFrozen(await loadUser(userId));
  if (input.subscription_id) await loadOwnedSubscription(userId, input.subscription_id);

  const rpc = await getAdminClient().rpc('rpc_upsert_ledger_override', {
    p_user_id: userId,
    p_delivery_date: input.delivery_date,
    p_override_type: input.override_type,
    ...(input.subscription_id ? { p_subscription_id: input.subscription_id } : {}),
    ...(input.variant_id ? { p_variant_id: input.variant_id } : {}),
    p_quantity: input.override_type === 'SKIP' ? 0 : (input.quantity ?? 0),
  });
  if (rpc.error) throw mapSubscriptionRpcError(rpc.error);
  return unwrapRpc(rpc.data);
}
