import {
  CRON_JOB_KEYS,
  HEAVY_JOB_KEYS,
  JOB_RUNNERS,
  SCHEDULE_COLUMNS,
  createCronSupabaseClient,
  createStubCronMessagingProvider,
  getIstParts,
  addDaysToIsoDate,
  DEFAULT_MORNING_CUTOFF_RUN_TIME_IST,
  normalizeTime,
  sanitizeError,
  type AutomationScheduleRow,
  type CronDetails,
  type CronEnv,
  type CronJobKey,
  type CronMessagingProvider,
  type CronRunResult,
  type CronSupabaseClient,
} from "./jobs";

export const LEASE_TTL_MS = 5 * 60 * 1000;
const FAILED_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const IST_OFFSET = "+05:30";

const LIGHT_JOBS: readonly CronJobKey[] = ["PG_EXPIRY", "WHATSAPP_OUTBOX", "CAMPAIGN_DISPATCHER"];
const HEAVY_PRIORITY: readonly CronJobKey[] = ["MORNING_CUTOFF", "POD_CLEANUP", "SHIFT_SHEET_EXPORT", "DB_HYGIENE_CLEANUP"];

export interface CronAlert {
  type: "JOB_FAILED" | "WHATSAPP_DEAD_LETTER" | "STALE_MARKETING_FAILED" | "DB_SIZE";
  jobKey: string;
  message: string;
  details?: CronDetails;
}

export interface SchedulerDeps {
  supabase?: CronSupabaseClient;
  messagingProvider?: CronMessagingProvider;
  now?: () => Date;
  onAlert?: (alert: CronAlert) => void | Promise<void>;
}

export type LeaseResult =
  | { acquired: true; lockToken: string; schedule: AutomationScheduleRow }
  | { acquired: false };

export async function acquireJobLease(
  supabase: CronSupabaseClient,
  jobKey: string,
  now: Date,
): Promise<LeaseResult> {
  const lockToken = crypto.randomUUID();
  const { data, error } = await supabase
    .from("automation_schedules")
    .update({
      lock_token: lockToken,
      locked_until: new Date(now.getTime() + LEASE_TTL_MS).toISOString(),
      last_status: "RUNNING",
      last_run_at: now.toISOString(),
    })
    .eq("job_key", jobKey)
    .or(`locked_until.is.null,locked_until.lte.${now.toISOString()}`)
    .select(SCHEDULE_COLUMNS);
  if (error) throw error;
  const row = (data as AutomationScheduleRow[] | null)?.[0];
  if (!row) return { acquired: false };
  return { acquired: true, lockToken, schedule: row };
}

export interface LeaseOutcome {
  status: "SUCCEEDED" | "FAILED";
  error?: string | null;
  completedDeliveryDate?: string;
  configJson?: Record<string, unknown>;
}

export async function completeJobLease(
  supabase: CronSupabaseClient,
  jobKey: string,
  lockToken: string,
  outcome: LeaseOutcome,
): Promise<void> {
  const patch: Record<string, unknown> = {
    locked_until: null,
    lock_token: null,
    last_status: outcome.status,
    last_error: outcome.error ? sanitizeError(outcome.error) : null,
  };
  if (outcome.completedDeliveryDate !== undefined) patch.last_completed_delivery_date = outcome.completedDeliveryDate;
  if (outcome.configJson !== undefined) patch.config_json = outcome.configJson;
  const { error } = await supabase
    .from("automation_schedules")
    .update(patch)
    .eq("job_key", jobKey)
    .eq("lock_token", lockToken);
  if (error) throw error;
}

async function renewJobLease(
  supabase: CronSupabaseClient,
  jobKey: string,
  lockToken: string,
  now: Date,
): Promise<void> {
  const { error } = await supabase
    .from("automation_schedules")
    .update({ locked_until: new Date(now.getTime() + LEASE_TTL_MS).toISOString() })
    .eq("job_key", jobKey)
    .eq("lock_token", lockToken);
  if (error) throw error;
}

/* ───────────── Due-ness ───────────── */

function istInstantMs(date: string, time: string): number {
  return Date.parse(`${date}T${normalizeTime(time)}${IST_OFFSET}`);
}

function dailyDue(schedule: AutomationScheduleRow, now: Date, fallbackTime: string): boolean {
  const { date, time } = getIstParts(now);
  const runTime = normalizeTime(schedule.run_time_ist ?? fallbackTime);
  if (time < runTime) return false;
  if (schedule.last_run_at === null) return true;
  const lastMs = new Date(schedule.last_run_at).getTime();
  if (lastMs < istInstantMs(date, runTime)) return true;
  const unfinished = schedule.last_status === "FAILED" || schedule.last_status === "RUNNING";
  return unfinished && now.getTime() - lastMs >= FAILED_RETRY_COOLDOWN_MS;
}

function hasActiveLease(row: AutomationScheduleRow, now: Date): boolean {
  return row.locked_until !== null && new Date(row.locked_until).getTime() > now.getTime();
}

export function isScheduleDue(
  schedule: AutomationScheduleRow,
  now: Date,
  allSchedules?: readonly AutomationScheduleRow[],
): boolean {
  if (!schedule.is_enabled) return false;
  if (hasActiveLease(schedule, now)) return false;
  const { date, time } = getIstParts(now);

  switch (schedule.job_key) {
    case "MORNING_CUTOFF": {
      const runTime = normalizeTime(schedule.run_time_ist ?? DEFAULT_MORNING_CUTOFF_RUN_TIME_IST);
      return time >= runTime && schedule.last_completed_delivery_date !== addDaysToIsoDate(date, 1);
    }
    case "SHIFT_SHEET_EXPORT": {
      const lastMs = schedule.last_run_at === null ? null : new Date(schedule.last_run_at).getTime();
      const cutoffRow = allSchedules?.find((s) => s.job_key === "MORNING_CUTOFF");
      const cutoffTime = normalizeTime(cutoffRow?.run_time_ist ?? DEFAULT_MORNING_CUTOFF_RUN_TIME_IST);
      if (time >= cutoffTime) {
        // Evening post-cutoff export: only once MORNING_CUTOFF has stamped D+1, and once per completed cutoff.
        if (!cutoffRow || cutoffRow.last_completed_delivery_date !== addDaysToIsoDate(date, 1)) return false;
        const cutoffInstantMs = istInstantMs(date, cutoffTime);
        const cutoffRunMs = cutoffRow.last_run_at === null ? Number.NaN : new Date(cutoffRow.last_run_at).getTime();
        const gateMs = Number.isFinite(cutoffRunMs) ? Math.max(cutoffInstantMs, cutoffRunMs) : cutoffInstantMs;
        return lastMs === null || lastMs < gateMs;
      }
      // Morning overwrite window (05:30 refresh) before the evening cutoff.
      const morning = normalizeTime(schedule.run_time_ist ?? "05:30:00");
      return time >= morning && (lastMs === null || lastMs < istInstantMs(date, morning));
    }
    case "POD_CLEANUP":
      return dailyDue(schedule, now, "03:00:00");
    case "DB_HYGIENE_CLEANUP":
      return dailyDue(schedule, now, "03:30:00");
    case "PG_EXPIRY":
    case "WHATSAPP_OUTBOX":
    case "CAMPAIGN_DISPATCHER": {
      if (schedule.last_run_at === null) return true;
      const interval = (schedule.interval_minutes ?? 2) * 60_000;
      return now.getTime() - new Date(schedule.last_run_at).getTime() >= interval;
    }
    default:
      return false;
  }
}

/* ───────────── Execution ───────────── */

async function raiseAlert(deps: SchedulerDeps | undefined, alert: CronAlert): Promise<void> {
  if (!deps?.onAlert) return;
  try {
    await deps.onAlert(alert);
  } catch (alertError) {
    console.error("cron onAlert handler failed", sanitizeError(alertError));
  }
}

function isCronJobKey(value: string): value is CronJobKey {
  return (CRON_JOB_KEYS as readonly string[]).includes(value);
}

export async function executeSingleJob(
  env: CronEnv,
  jobKey: string,
  options?: { targetDeliveryDate?: string },
  deps?: SchedulerDeps,
): Promise<CronRunResult> {
  if (env.MAINTENANCE_MODE === "FULL") {
    return { ok: false, skipped: true, reason: "MAINTENANCE_MODE_FULL" };
  }
  if (!isCronJobKey(jobKey)) {
    return { ok: false, skipped: true, reason: "UNKNOWN_JOB_KEY" };
  }
  const supabase = deps?.supabase ?? createCronSupabaseClient(env);
  const clock = deps?.now ?? (() => new Date());
  const startedAt = clock();
  const executedAt = startedAt.toISOString();

  const lease = await acquireJobLease(supabase, jobKey, startedAt);
  if (!lease.acquired) {
    return { ok: true, skipped: true, jobKey, reason: "LEASE_HELD", executedAt };
  }

  try {
    const output = await JOB_RUNNERS[jobKey]({
      env,
      supabase,
      schedule: lease.schedule,
      now: startedAt,
      ...(options ? { options } : {}),
      messagingProvider: deps?.messagingProvider ?? createStubCronMessagingProvider(),
      renewLease: () => renewJobLease(supabase, jobKey, lease.lockToken, clock()),
    });
    await completeJobLease(supabase, jobKey, lease.lockToken, {
      status: "SUCCEEDED",
      ...(output.completedDeliveryDate !== undefined ? { completedDeliveryDate: output.completedDeliveryDate } : {}),
      ...(output.updatedConfigJson !== undefined ? { configJson: output.updatedConfigJson } : {}),
    });
    if (output.details.dead_letter_alert === true) {
      await raiseAlert(deps, {
        type: "WHATSAPP_DEAD_LETTER",
        jobKey,
        message: "WhatsApp dead-letter FAILED count exceeds 10",
        details: output.details,
      });
    }
    if (jobKey === "WHATSAPP_OUTBOX") {
      const staleMarketing = output.details.stale_marketing_failed;
      if (typeof staleMarketing === "number" && staleMarketing > 0) {
        await raiseAlert(deps, {
          type: "STALE_MARKETING_FAILED",
          jobKey: "WHATSAPP_OUTBOX",
          message: `${staleMarketing} stale MARKETING outbox message(s) were marked FAILED`,
          details: output.details,
        });
      }
    }
    if (output.details.db_size_alert === true) {
      await raiseAlert(deps, {
        type: "DB_SIZE",
        jobKey,
        message: "Database size reached the 350 MB threshold",
        details: output.details,
      });
    }
    return { ok: true, skipped: false, jobKey, executedAt, details: output.details };
  } catch (err) {
    const message = sanitizeError(err);
    try {
      await completeJobLease(supabase, jobKey, lease.lockToken, { status: "FAILED", error: message });
    } catch (releaseError) {
      console.error("cron lease release failed", sanitizeError(releaseError));
    }
    await raiseAlert(deps, { type: "JOB_FAILED", jobKey, message });
    return { ok: false, skipped: false, jobKey, executedAt, error: message };
  }
}

export interface TickSummary {
  skipped: boolean;
  executedJobs: string[];
  skippedHeavyJobs: string[];
}

export async function runScheduledTick(env: CronEnv, deps?: SchedulerDeps): Promise<TickSummary> {
  if (env.MAINTENANCE_MODE === "FULL") {
    return { skipped: true, executedJobs: [], skippedHeavyJobs: [] };
  }
  const supabase = deps?.supabase ?? createCronSupabaseClient(env);
  const clock = deps?.now ?? (() => new Date());
  const now = clock();
  const { data, error } = await supabase.from("automation_schedules").select(SCHEDULE_COLUMNS);
  if (error) throw error;
  const rows = (data ?? []) as AutomationScheduleRow[];
  const schedules = new Map(rows.map((s) => [s.job_key, s]));
  const isDue = (key: CronJobKey): boolean => {
    const row = schedules.get(key);
    return row !== undefined && isScheduleDue(row, now, rows);
  };

  // Never overlap heavy jobs across ticks: any active heavy lease defers every heavy job this tick.
  const heavyLeaseActive = rows.some((row) => HEAVY_JOB_KEYS.has(row.job_key) && hasActiveLease(row, now));

  const light = LIGHT_JOBS.filter(isDue);
  const dueHeavy = HEAVY_PRIORITY.filter((k) => HEAVY_JOB_KEYS.has(k) && isDue(k));
  const heavy = heavyLeaseActive ? [] : dueHeavy.slice(0, 1);
  const skippedHeavyJobs = heavyLeaseActive ? dueHeavy : dueHeavy.slice(1);

  const toRun = [...light, ...heavy];
  const innerDeps: SchedulerDeps = { ...deps, supabase, now: clock };
  const results = await Promise.allSettled(toRun.map((k) => executeSingleJob(env, k, undefined, innerDeps)));
  const executedJobs: string[] = [];
  results.forEach((r, i) => {
    const key = toRun[i];
    if (key === undefined) return;
    if (r.status === "fulfilled") {
      if (!(r.value.ok && r.value.skipped)) executedJobs.push(key);
    } else {
      console.error("cron job crashed", key, sanitizeError(r.reason));
    }
  });
  return { skipped: false, executedJobs, skippedHeavyJobs };
}
