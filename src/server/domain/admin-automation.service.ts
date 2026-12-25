import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { writeAuditLog } from '@/server/domain/export.service';
import { HttpError } from '@/server/http/errors';
import { logError, redactString } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type {
  AutomationJobKey,
  CreateCampaignInput,
  ToggleCampaignInput,
  UpdateAutomationScheduleInput,
  RunAutomationJobInput,
} from '@/shared/schemas/admin-config';
import type { campaignFilterJsonSchema } from '@/shared/schemas/admin-config';
import type { z } from 'zod';
import { addIstDays, formatIstDate, formatIstTime } from '@/shared/utils/istTime';

export const WHATSAPP_MARKETING_ESTIMATE_PAISE = 88;
export const WHATSAPP_UTILITY_ESTIMATE_PAISE = 15;
export const CAMPAIGN_PREVIEW_BATCH_SIZE = 500;
export const CAMPAIGN_PREVIEW_MAX_PAGES = 200;
const PREVIEW_IN_CHUNK = 100;
const DEFAULT_LOW_BALANCE_PAISE = 15000;
const DB_SIZE_ALERT_BYTES = 350 * 1024 * 1024;
const DEAD_LETTER_ALERT_THRESHOLD = 10;

export type CampaignFilterInput = z.input<typeof campaignFilterJsonSchema>;
export type CampaignChannel = 'IN_APP' | 'WHATSAPP' | 'BOTH';

export interface AdminActor {
  userId: string;
  role?: string;
}

export interface CampaignPreview {
  matched_customer_count: number;
  in_app_recipient_count: number;
  whatsapp_recipient_count: number;
  per_message_cost_paise: number;
  estimated_whatsapp_cost_paise: number;
  category: 'MARKETING' | 'TRANSACTIONAL';
}

const CAMPAIGN_COLUMNS =
  'id, name, channel, template_name, message_body, filter_json, schedule_type, scheduled_date, run_time_ist, is_enabled, last_run_ist_date, created_by, created_at';
const SCHEDULE_COLUMNS =
  'job_key, is_enabled, run_time_ist, interval_minutes, config_json, last_run_at, last_status, last_error, last_completed_delivery_date, locked_until, updated_at, updated_by';

function dbError(error: unknown): HttpError {
  logError('admin automation service query failed', error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

const RPC_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  FORBIDDEN: 403,
  CONFLICT: 409,
  ALREADY_SENT: 409,
};
const RPC_MESSAGE: Record<string, string> = {
  NOT_FOUND: 'The requested record was not found.',
  VALIDATION_ERROR: 'Request validation failed.',
  FORBIDDEN: 'You do not have access to this action.',
  CONFLICT: 'The request conflicts with the current state.',
  ALREADY_SENT: 'This campaign was already sent.',
};

export function mapCampaignRpcError(error: { message?: string } | null | undefined): HttpError {
  const token = /^([A-Z_]+):/.exec(error?.message ?? '')?.[1];
  const status = token ? RPC_STATUS[token] : undefined;
  if (token && status !== undefined) {
    return new HttpError(status, token, RPC_MESSAGE[token] ?? 'Request failed.');
  }
  logError('rpc_fanout_campaign failed', error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/* ───────────── Campaign builder & live preview ───────────── */

export async function previewCampaignAudience(input: {
  channel: CampaignChannel;
  filter_json: CampaignFilterInput;
}): Promise<CampaignPreview> {
  const db = getAdminClient();
  const f = input.filter_json ?? {};
  const audience = f.audience ?? 'ALL_CUSTOMERS';
  const category = f.category ?? 'MARKETING';
  const needsSubs = audience !== 'ALL_CUSTOMERS' || f.variant_id !== undefined || f.parent_product_id !== undefined;
  const needsWallet = audience === 'LOW_BALANCE_SUBSCRIBERS' || f.max_balance_paise !== undefined;

  let softThreshold = DEFAULT_LOW_BALANCE_PAISE;
  if (audience === 'LOW_BALANCE_SUBSCRIBERS') {
    const { data, error } = await db.from('cms_and_settings').select('value_json').eq('key', 'wallet_caps').maybeSingle();
    if (error) throw dbError(error);
    const raw = (data?.value_json as { type1_low_balance_warning_paise?: unknown } | null | undefined)
      ?.type1_low_balance_warning_paise;
    if (typeof raw === 'number' && Number.isFinite(raw)) softThreshold = raw;
  }
  const balanceLimit = f.max_balance_paise ?? softThreshold;

  let matched = 0;
  let whatsapp = 0;
  let cursor: string | null = null;
  let pages = 0;

  for (;;) {
    if (pages >= CAMPAIGN_PREVIEW_MAX_PAGES) {
      logError('campaign preview exceeded page ceiling', new Error('CAMPAIGN_PREVIEW_MAX_PAGES'));
      throw new HttpError(500, 'INTERNAL_ERROR', 'Audience is too large to preview.');
    }
    let q = db
      .from('users')
      .select('id, marketing_whatsapp_opt_in')
      .eq('role', 'CUSTOMER')
      .eq('is_active', true)
      .is('anonymized_at', null)
      .is('deletion_requested_at', null)
      .order('id', { ascending: true })
      .limit(CAMPAIGN_PREVIEW_BATCH_SIZE);
    if (cursor) q = q.gt('id', cursor);
    const { data: users, error } = await q;
    if (error) throw dbError(error);
    const rows = users ?? [];
    pages += 1;
    if (rows.length === 0) break;

    const ids = rows.map((r) => r.id);
    const subs = new Map<string, Array<{ variant_id: string; parent_product_id: string }>>();
    const balances = new Map<string, number>();
    const zoneUsers = new Set<string>();

    for (const part of chunk(ids, PREVIEW_IN_CHUNK)) {
      if (needsSubs) {
        const res = await db
          .from('subscriptions')
          .select('user_id, variant_id, parent_product_id')
          .eq('status', 'ACTIVE')
          .in('user_id', part);
        if (res.error) throw dbError(res.error);
        for (const s of res.data ?? []) {
          const list = subs.get(s.user_id) ?? [];
          list.push({ variant_id: s.variant_id, parent_product_id: s.parent_product_id });
          subs.set(s.user_id, list);
        }
      }
      if (needsWallet) {
        const res = await db.from('wallets').select('user_id, available_balance_paise').in('user_id', part);
        if (res.error) throw dbError(res.error);
        for (const w of res.data ?? []) balances.set(w.user_id, w.available_balance_paise);
      }
      if (f.service_zone_id !== undefined) {
        const res = await db
          .from('addresses')
          .select('user_id')
          .eq('is_deleted', false)
          .eq('service_zone_id', f.service_zone_id)
          .in('user_id', part);
        if (res.error) throw dbError(res.error);
        for (const a of res.data ?? []) zoneUsers.add(a.user_id);
      }
    }

    for (const u of rows) {
      const userSubs = subs.get(u.id) ?? [];
      const balance = balances.get(u.id) ?? 0;
      if (audience !== 'ALL_CUSTOMERS' && userSubs.length === 0) continue;
      if (audience === 'LOW_BALANCE_SUBSCRIBERS' && balance > balanceLimit) continue;
      if (f.variant_id !== undefined && !userSubs.some((s) => s.variant_id === f.variant_id)) continue;
      if (f.parent_product_id !== undefined && !userSubs.some((s) => s.parent_product_id === f.parent_product_id)) continue;
      if (f.service_zone_id !== undefined && !zoneUsers.has(u.id)) continue;
      if (f.max_balance_paise !== undefined && balance > f.max_balance_paise) continue;
      matched += 1;
      if (category !== 'MARKETING' || u.marketing_whatsapp_opt_in === true) whatsapp += 1;
    }

    const lastRow = rows[rows.length - 1];
    if (rows.length < CAMPAIGN_PREVIEW_BATCH_SIZE || !lastRow) break;
    cursor = lastRow.id;
  }

  const inApp = input.channel === 'IN_APP' || input.channel === 'BOTH' ? matched : 0;
  const whatsappCount = input.channel === 'WHATSAPP' || input.channel === 'BOTH' ? whatsapp : 0;
  const perMessage =
    input.channel === 'IN_APP'
      ? 0
      : category === 'TRANSACTIONAL'
        ? WHATSAPP_UTILITY_ESTIMATE_PAISE
        : WHATSAPP_MARKETING_ESTIMATE_PAISE;

  return {
    matched_customer_count: matched,
    in_app_recipient_count: inApp,
    whatsapp_recipient_count: whatsappCount,
    per_message_cost_paise: perMessage,
    estimated_whatsapp_cost_paise: whatsappCount * perMessage,
    category,
  };
}

export async function listNotificationCampaigns() {
  const { data, error } = await getAdminClient()
    .from('notification_campaigns')
    .select(CAMPAIGN_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(100);
  if (error) throw dbError(error);
  return { campaigns: data ?? [] };
}

export async function createNotificationCampaign(
  actor: AdminActor,
  input: CreateCampaignInput,
  ipAddress?: string | null,
) {
  const preview = await previewCampaignAudience({ channel: input.channel, filter_json: input.filter_json });
  const { data, error } = await getAdminClient()
    .from('notification_campaigns')
    .insert({
      name: input.name,
      channel: input.channel,
      template_name: input.template_name ?? null,
      message_body: input.message_body,
      filter_json: input.filter_json,
      schedule_type: input.schedule_type,
      scheduled_date: input.scheduled_date ?? null,
      run_time_ist: input.run_time_ist ?? null,
      is_enabled: input.is_enabled ?? true,
      created_by: actor.userId,
    })
    .select(CAMPAIGN_COLUMNS)
    .single();
  if (error || !data) throw dbError(error);
  await writeAuditLog({
    action: 'NOTIFICATION_CAMPAIGN_CREATED',
    actor_user_id: actor.userId,
    target_type: 'notification_campaign',
    target_id: data.id,
    ipAddress,
    metadata: {
      campaign_id: data.id,
      channel: input.channel,
      schedule_type: input.schedule_type,
      in_app_count: preview.in_app_recipient_count,
      whatsapp_count: preview.whatsapp_recipient_count,
      estimated_cost_paise: preview.estimated_whatsapp_cost_paise,
    },
  });
  return { campaign: data, preview };
}

async function loadCampaign(campaignId: string) {
  const { data, error } = await getAdminClient()
    .from('notification_campaigns')
    .select(CAMPAIGN_COLUMNS)
    .eq('id', campaignId)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new HttpError(404, 'NOT_FOUND', 'Campaign not found.');
  return data;
}

export async function toggleNotificationCampaign(
  actor: AdminActor,
  campaignId: string,
  input: ToggleCampaignInput,
  ipAddress?: string | null,
) {
  await loadCampaign(campaignId);
  const { data, error } = await getAdminClient()
    .from('notification_campaigns')
    .update({ is_enabled: input.is_enabled })
    .eq('id', campaignId)
    .select(CAMPAIGN_COLUMNS)
    .single();
  if (error || !data) throw dbError(error);
  await writeAuditLog({
    action: 'NOTIFICATION_CAMPAIGN_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'notification_campaign',
    target_id: campaignId,
    ipAddress,
    metadata: { campaign_id: campaignId, is_enabled: input.is_enabled ? 1 : 0 },
  });
  return { campaign: data };
}

export async function sendNotificationCampaign(actor: AdminActor, campaignId: string, ipAddress?: string | null) {
  const campaign = await loadCampaign(campaignId);
  if (!campaign.is_enabled) {
    throw new HttpError(409, 'CAMPAIGN_DISABLED', 'Enable this campaign before sending.');
  }
  const { data, error } = await getAdminClient().rpc('rpc_fanout_campaign', {
    p_campaign_id: campaignId,
    p_actor_user_id: actor.userId,
  });
  if (error) throw mapCampaignRpcError(error);
  const result = (data ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  await writeAuditLog({
    action: 'NOTIFICATION_CAMPAIGN_SENT',
    actor_user_id: actor.userId,
    target_type: 'notification_campaign',
    target_id: campaignId,
    ipAddress,
    metadata: {
      campaign_id: campaignId,
      channel: campaign.channel,
      in_app_inserted: num(result.in_app_inserted),
      outbox_inserted: num(result.outbox_inserted),
    },
  });
  return { ok: true as const, campaign_id: campaignId, rpc_result: data };
}

/* ───────────── 7-job automation control ───────────── */

function istHour(now: Date): number {
  return Number(formatIstTime(now).slice(0, 2));
}

export async function listAutomationSchedules(now: Date = new Date()) {
  const db = getAdminClient();
  const [jobsRes, deadRes] = await Promise.all([
    db.from('automation_schedules').select(SCHEDULE_COLUMNS).order('job_key', { ascending: true }),
    db.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'FAILED'),
  ]);
  if (jobsRes.error) throw dbError(jobsRes.error);
  if (deadRes.error) throw dbError(deadRes.error);
  const jobs = jobsRes.data ?? [];
  const failed = deadRes.count ?? 0;

  const hygiene = jobs.find((j) => j.job_key === 'DB_HYGIENE_CLEANUP');
  const rawSize = (hygiene?.config_json as Record<string, unknown> | null | undefined)?.last_db_size_bytes;
  const dbSize = typeof rawSize === 'number' && Number.isFinite(rawSize) ? rawSize : null;

  const today = formatIstDate(now);
  const tomorrow = addIstDays(today, 1);
  return {
    jobs,
    badges: {
      whatsapp_dead_letter_failed_count: failed,
      whatsapp_dead_letter_alert: failed > DEAD_LETTER_ALERT_THRESHOLD,
      db_size_bytes: dbSize,
      db_size_alert: dbSize !== null && dbSize >= DB_SIZE_ALERT_BYTES,
    },
    morning_cutoff_window: {
      today_ist: today,
      tomorrow_ist: tomorrow,
      default_target_date: tomorrow,
      can_run_today: istHour(now) < 6,
    },
  };
}

function validateConfigBounds(jobKey: string, config: Record<string, unknown>): void {
  const check = (key: string, min: number, max: number) => {
    const v = config[key];
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v < min || v > max) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${key} must be an integer between ${min} and ${max}.`);
    }
  };
  if (jobKey === 'PG_EXPIRY') check('timeout_minutes', 5, 120);
  if (jobKey === 'POD_CLEANUP') check('retention_days', 7, 365);
}

export async function updateAutomationSchedule(
  actor: AdminActor,
  jobKey: AutomationJobKey | string,
  input: UpdateAutomationScheduleInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const { data: existing, error: loadError } = await db
    .from('automation_schedules')
    .select(SCHEDULE_COLUMNS)
    .eq('job_key', jobKey)
    .maybeSingle();
  if (loadError) throw dbError(loadError);
  if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Automation job not found.');

  const patch: Record<string, unknown> = {};
  if (input.is_enabled !== undefined) patch.is_enabled = input.is_enabled;
  if (input.run_time_ist !== undefined) patch.run_time_ist = input.run_time_ist;
  if (input.interval_minutes !== undefined) patch.interval_minutes = input.interval_minutes;
  if (input.config_json !== undefined) {
    validateConfigBounds(jobKey, input.config_json);
    const current = (existing.config_json ?? {}) as Record<string, unknown>;
    patch.config_json = { ...current, ...input.config_json };
  }

  const { data, error } = await db
    .from('automation_schedules')
    .update({
      ...patch,
      updated_by: actor.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('job_key', jobKey)
    .select(SCHEDULE_COLUMNS)
    .single();
  if (error || !data) throw dbError(error);

  await writeAuditLog({
    action: 'AUTOMATION_SCHEDULE_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'automation_schedule',
    ipAddress,
    metadata: {
      job_key: jobKey,
      changed_fields: Object.keys(patch).sort().join(','),
      is_enabled: data.is_enabled ? 1 : 0,
    },
  });
  return { job: data };
}

const DEFAULT_MORNING_CUTOFF_RUN_TIME_IST = '22:00:00';

function normalizeIstTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value.slice(0, 8);
}

export function resolveMorningCutoffTargetDate(
  requestedDate?: string,
  now: Date = new Date(),
  runTimeIst?: string | null,
): string {
  const today = formatIstDate(now);
  const tomorrow = addIstDays(today, 1);
  if (requestedDate === undefined || requestedDate === tomorrow) {
    const effectiveRunTimeIst = normalizeIstTime(runTimeIst ?? DEFAULT_MORNING_CUTOFF_RUN_TIME_IST);
    if (formatIstTime(now) < effectiveRunTimeIst) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        `Morning cutoff for tomorrow (D+1) cannot be run before the scheduled cutoff time (${effectiveRunTimeIst.slice(0, 5)} IST).`,
      );
    }
    return tomorrow;
  }
  if (requestedDate === today) {
    if (istHour(now) < 6) return today;
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Morning cutoff for today can only be triggered manually before 6:00 AM IST.',
    );
  }
  throw new HttpError(400, 'VALIDATION_ERROR', 'target_delivery_date must be tomorrow (D+1), or today before 6:00 AM IST.');
}

export type CronRunDetails = Record<string, string | number | boolean | null>;

/** Mirrors the 4-variant `CronRunResult` union in cron-worker/src/jobs.ts. */
export type CronRunResult =
  | { ok: true; skipped: false; jobKey: AutomationJobKey; executedAt: string; details?: CronRunDetails }
  | { ok: true; skipped: true; jobKey: AutomationJobKey; reason: 'LEASE_HELD'; executedAt: string; details?: CronRunDetails }
  | {
      ok: false;
      skipped: true;
      reason: 'MAINTENANCE_MODE_FULL' | 'UNKNOWN_JOB_KEY';
      jobKey?: string;
      executedAt?: string;
      details?: CronRunDetails;
    }
  | { ok: false; skipped: false; jobKey: AutomationJobKey; error: string; executedAt: string; details?: CronRunDetails };

/** Mirrors `CronWorkerEntrypoint.runJob` in cron-worker/src/index.ts. */
export interface CronWorkerBinding {
  runJob(jobKey: string, options?: { targetDeliveryDate?: string }): Promise<CronRunResult>;
}

async function resolveCronBinding(override?: CronWorkerBinding): Promise<CronWorkerBinding> {
  let binding: CronWorkerBinding | undefined = override;
  if (!binding) {
    try {
      const { env } = await getCloudflareContext({ async: true });
      binding = (env as unknown as { CRON_WORKER?: CronWorkerBinding } | undefined)?.CRON_WORKER;
    } catch {
      binding = undefined;
    }
  }
  if (!binding || typeof binding.runJob !== 'function') {
    throw new HttpError(
      503,
      'CRON_BINDING_UNAVAILABLE',
      'Private Cron Worker RPC binding is not available in this environment.',
    );
  }
  return binding;
}

export async function runAutomationJob(
  actor: AdminActor,
  jobKey: AutomationJobKey | string,
  input: RunAutomationJobInput,
  ipAddress?: string | null,
  options?: { cronBinding?: CronWorkerBinding; now?: Date },
) {
  const { data, error } = await getAdminClient()
    .from('automation_schedules')
    .select('job_key, run_time_ist')
    .eq('job_key', jobKey)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new HttpError(404, 'NOT_FOUND', 'Automation job not found.');

  let targetDeliveryDate: string | undefined;
  if (jobKey === 'MORNING_CUTOFF') {
    targetDeliveryDate = resolveMorningCutoffTargetDate(
      input.target_delivery_date,
      options?.now ?? new Date(),
      data.run_time_ist,
    );
  } else if (input.target_delivery_date !== undefined) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'target_delivery_date is only supported for MORNING_CUTOFF.');
  }

  const binding = await resolveCronBinding(options?.cronBinding);
  let result: CronRunResult;
  try {
    result = await binding.runJob(jobKey, targetDeliveryDate ? { targetDeliveryDate } : undefined);
  } catch (err) {
    logError('cron worker runJob failed', err);
    throw new HttpError(502, 'CRON_JOB_FAILED', 'The automation job could not be triggered.');
  }

  await writeAuditLog({
    action: 'AUTOMATION_JOB_TRIGGERED',
    actor_user_id: actor.userId,
    target_type: 'automation_schedule',
    ipAddress,
    metadata: {
      job_key: jobKey,
      target_delivery_date: targetDeliveryDate ?? null,
      ok: result.ok ? 1 : 0,
      skipped: result.skipped ? 1 : 0,
      reason: result.skipped ? result.reason : null,
    },
  });

  if (!result.ok) {
    if (!result.skipped) {
      throw new HttpError(
        502,
        'CRON_JOB_FAILED',
        redactString(result.error || 'Cron job execution failed.').slice(0, 240),
      );
    }
    if (result.reason === 'MAINTENANCE_MODE_FULL') {
      throw new HttpError(503, 'MAINTENANCE_MODE_FULL', 'Automation execution is paused while MAINTENANCE_MODE is FULL.');
    }
    throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown automation job key.');
  }

  return {
    ok: true as const,
    skipped: result.skipped,
    reason: result.skipped ? result.reason : null,
    job_key: jobKey,
    target_delivery_date: targetDeliveryDate ?? null,
    result,
  };
}
