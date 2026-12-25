'use client';

import { useCallback, useState } from 'react';
import type { listAutomationSchedules } from '@/server/domain/admin-automation.service';

export type AutomationData = Awaited<ReturnType<typeof listAutomationSchedules>>;
export type AutomationJob = AutomationData['jobs'][number];
export type AutomationBadges = AutomationData['badges'];
export type MorningCutoffWindow = AutomationData['morning_cutoff_window'];

export interface AutomationPatch {
  is_enabled?: boolean;
  run_time_ist?: string | null;
  interval_minutes?: number | null;
  config_json?: Record<string, string | number | boolean | null>;
}

export const JOB_TITLES: Record<string, string> = {
  MORNING_CUTOFF: 'Morning Cutoff & Materialization',
  PG_EXPIRY: 'Payment Gateway Expiry',
  POD_CLEANUP: 'POD Photo Cleanup',
  WHATSAPP_OUTBOX: 'WhatsApp Outbox Dispatcher',
  SHIFT_SHEET_EXPORT: 'Shift Sheet Export',
  DB_HYGIENE_CLEANUP: 'Database Hygiene Cleanup',
  CAMPAIGN_DISPATCHER: 'Campaign Dispatcher',
};

export const CUTOFF_TODAY_NOTE = "Today's cutoff is only permitted before 6:00 AM IST";

const DB_FREE_CAP_LABEL = '500 MB Free cap';

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';
const field = 'mt-1 w-full rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const badgeCls = 'inline-block rounded-md px-2 py-0.5 text-xs font-bold';

export function formatBytesToMb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return 'Not reported yet';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  const code = body?.error?.code;
  const message = body?.error?.message ?? 'Request failed. Please try again.';
  return code ? `${code}: ${message}` : message;
}

export type ManualRunFeedback = { kind: 'success' | 'info' | 'error'; text: string };

const MANUAL_RUN_FAILED = 'Manual job execution failed.';
const LEASE_HELD_TEXT = 'Job is already running (active lease held) — skipped duplicate trigger.';

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Maps a manual-run HTTP response to safe UI feedback; failed runs never report success. */
export function formatManualRunFeedback(responseOk: boolean, payload: unknown): ManualRunFeedback {
  const body = asObject(payload);
  const result = asObject(body?.result);
  const error = asObject(body?.error);

  if (!responseOk || body === null || body.ok === false || result?.ok === false) {
    const text = nonEmptyString(error?.message) ?? nonEmptyString(result?.error) ?? MANUAL_RUN_FAILED;
    const code = nonEmptyString(error?.code);
    return { kind: 'error', text: code ? `${code}: ${text}` : text };
  }
  if (body.skipped === true || result?.skipped === true) {
    if (body.reason === 'LEASE_HELD' || result?.reason === 'LEASE_HELD') return { kind: 'info', text: LEASE_HELD_TEXT };
    return { kind: 'info', text: `Job skipped: ${nonEmptyString(body.reason) ?? nonEmptyString(result?.reason) ?? 'unknown reason'}.` };
  }
  if (body.ok === true) return { kind: 'success', text: 'Job executed successfully.' };
  return { kind: 'error', text: MANUAL_RUN_FAILED };
}

function statusClass(status: string): string {
  switch (status) {
    case 'SUCCEEDED':
      return 'bg-pale-green text-forest';
    case 'FAILED':
      return 'bg-locked text-cutoff';
    case 'RUNNING':
      return 'bg-pale-yellow text-forest';
    default:
      return 'bg-skipped text-muted';
  }
}

function configOf(job: AutomationJob): Record<string, unknown> {
  const c = job.config_json;
  return c !== null && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
}

function hhmm(t: string | null | undefined): string {
  return t ? t.slice(0, 5) : '';
}

export function AutomationJobCard({
  job,
  badges,
  window: cutoffWindow,
  busy = false,
  message = null,
  error = null,
  onSave,
  onRun,
}: {
  job: AutomationJob;
  badges: AutomationBadges;
  window: MorningCutoffWindow;
  busy?: boolean;
  message?: string | null;
  error?: string | null;
  onSave?: (jobKey: string, patch: AutomationPatch) => void;
  onRun?: (jobKey: string, targetDeliveryDate?: string) => void;
}) {
  const key = job.job_key;
  const cfg = configOf(job);
  const [runTime, setRunTime] = useState(hhmm(job.run_time_ist));
  const [interval, setIntervalMin] = useState(job.interval_minutes === null ? '' : String(job.interval_minutes));
  const [timeoutMin, setTimeoutMin] = useState(typeof cfg.timeout_minutes === 'number' ? String(cfg.timeout_minutes) : '');
  const [retention, setRetention] = useState(typeof cfg.retention_days === 'number' ? String(cfg.retention_days) : '');
  const [target, setTarget] = useState(cutoffWindow.default_target_date);

  const usesRunTime = ['MORNING_CUTOFF', 'POD_CLEANUP', 'SHIFT_SHEET_EXPORT', 'DB_HYGIENE_CLEANUP'].includes(key);
  const usesInterval = ['PG_EXPIRY', 'CAMPAIGN_DISPATCHER'].includes(key);
  const status = job.last_status ?? 'NEVER_RUN';

  const save = () => {
    const patch: AutomationPatch = {};
    if (usesRunTime && runTime !== '') patch.run_time_ist = runTime;
    if (usesInterval && interval !== '') patch.interval_minutes = Number(interval);
    if (key === 'PG_EXPIRY' && timeoutMin !== '') patch.config_json = { timeout_minutes: Number(timeoutMin) };
    if (key === 'POD_CLEANUP' && retention !== '') patch.config_json = { retention_days: Number(retention) };
    onSave?.(key, patch);
  };

  const hasSettings = usesRunTime || usesInterval;

  return (
    <article data-job-key={key} className="space-y-3 rounded-md border border-line bg-white p-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-extrabold text-forest">{JOB_TITLES[key] ?? key}</h2>
          <p className="font-mono text-xs text-muted">{key}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`${badgeCls} ${statusClass(status)}`}>{status}</span>
          <span className={`${badgeCls} ${job.is_enabled ? 'bg-pale-green text-forest' : 'bg-skipped text-muted'}`}>
            {job.is_enabled ? 'Active' : 'Paused'}
          </span>
          <button
            type="button"
            className={btn}
            disabled={busy}
            onClick={() => onSave?.(key, { is_enabled: !job.is_enabled })}
          >
            {key === 'WHATSAPP_OUTBOX' ? (job.is_enabled ? 'Pause Globally' : 'Resume') : job.is_enabled ? 'Pause' : 'Resume'}
          </button>
        </div>
      </header>

      <p className="text-xs text-muted">Last run: {job.last_run_at ?? 'Never'}</p>
      {job.last_error ? (
        <p role="alert" className="rounded-md border border-cutoff bg-locked p-2 text-sm font-semibold text-cutoff">
          Last error: {job.last_error}
        </p>
      ) : null}

      {key === 'WHATSAPP_OUTBOX' ? (
        <div className="space-y-1">
          <p className="text-xs text-muted">Pausing retains messages safely in queue</p>
          <p
            data-dead-letter
            className={`${badgeCls} ${badges.whatsapp_dead_letter_alert ? 'bg-locked text-cutoff' : 'bg-pale-green text-forest'}`}
          >
            Dead-Letter FAILED: {badges.whatsapp_dead_letter_failed_count}
          </p>
        </div>
      ) : null}

      {key === 'DB_HYGIENE_CLEANUP' ? (
        <p
          data-db-size
          className={`${badgeCls} ${badges.db_size_alert ? 'bg-locked text-cutoff' : 'bg-pale-green text-forest'}`}
        >
          Current DB Size: {formatBytesToMb(badges.db_size_bytes)} / {DB_FREE_CAP_LABEL}
        </p>
      ) : null}

      {key === 'MORNING_CUTOFF' ? (
        <div className="space-y-2">
          <p className="text-xs">
            Last completed delivery date: <strong>{job.last_completed_delivery_date ?? '—'}</strong>
          </p>
          <label className="block text-xs font-bold">
            Target delivery date
            <select className={field} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value={cutoffWindow.tomorrow_ist}>
                {cutoffWindow.tomorrow_ist} (D+1, default)
              </option>
              {cutoffWindow.can_run_today ? (
                <option value={cutoffWindow.today_ist}>{cutoffWindow.today_ist} (today_ist)</option>
              ) : null}
            </select>
          </label>
          {!cutoffWindow.can_run_today ? <p className="text-xs text-muted">{CUTOFF_TODAY_NOTE}</p> : null}
        </div>
      ) : null}

      {hasSettings ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {usesRunTime ? (
            <label className="text-xs font-bold">
              Run time (IST)
              <input type="time" className={field} value={runTime} onChange={(e) => setRunTime(e.target.value)} />
            </label>
          ) : null}
          {usesInterval ? (
            <label className="text-xs font-bold">
              Interval (minutes)
              <input type="number" min={1} max={1440} className={field} value={interval} onChange={(e) => setIntervalMin(e.target.value)} />
            </label>
          ) : null}
          {key === 'PG_EXPIRY' ? (
            <label className="text-xs font-bold">
              Timeout minutes (5–120)
              <input type="number" min={5} max={120} className={field} value={timeoutMin} onChange={(e) => setTimeoutMin(e.target.value)} />
            </label>
          ) : null}
          {key === 'POD_CLEANUP' ? (
            <label className="text-xs font-bold">
              Retention days (7–365)
              <input type="number" min={7} max={365} className={field} value={retention} onChange={(e) => setRetention(e.target.value)} />
            </label>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm font-semibold text-forest">
          {message}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {hasSettings ? (
          <button type="button" className={btnPrimary} disabled={busy} onClick={save}>
            Save Settings
          </button>
        ) : null}
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => onRun?.(key, key === 'MORNING_CUTOFF' ? target : undefined)}
        >
          {key === 'MORNING_CUTOFF' ? 'Run Cutoff Now' : 'Run Now'}
        </button>
      </div>
    </article>
  );
}

export function AdminAutomationClient({ initialData }: { initialData: AutomationData }) {
  const [data, setData] = useState<AutomationData>(initialData);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string | null>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  const reload = useCallback(async () => {
    const res = await fetch('/api/admin/automation', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(await readError(res));
    setData((await res.json()) as AutomationData);
  }, []);

  const setFeedback = (key: string, message: string | null, error: string | null) => {
    setMessages((m) => ({ ...m, [key]: message }));
    setErrors((e) => ({ ...e, [key]: error }));
  };

  const save = async (key: string, patch: AutomationPatch) => {
    setFeedback(key, null, null);
    setBusyKey(key);
    try {
      const res = await fetch(`/api/admin/automation/${key}`, {
        method: 'PATCH',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        setFeedback(key, null, await readError(res));
        return;
      }
      setFeedback(key, 'Settings saved.', null);
      await reload();
    } catch (e) {
      setFeedback(key, null, e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const run = async (key: string, targetDeliveryDate?: string) => {
    setFeedback(key, null, null);
    setBusyKey(key);
    try {
      const res = await fetch(`/api/admin/automation/${key}/run`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(key === 'MORNING_CUTOFF' ? { target_delivery_date: targetDeliveryDate } : {}),
      });
      const payload: unknown = await res.json().catch(() => null);
      const feedback = formatManualRunFeedback(res.ok, payload);
      if (feedback.kind === 'error') setFeedback(key, null, feedback.text);
      else setFeedback(key, feedback.text, null);
      await reload().catch((e: unknown) => {
        if (feedback.kind !== 'error') setFeedback(key, null, e instanceof Error ? e.message : 'Request failed.');
      });
    } catch (e) {
      setFeedback(key, null, e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">Automation Control Panel</h1>
      <div className="grid gap-3 lg:grid-cols-2">
        {data.jobs.map((job) => (
          <AutomationJobCard
            key={job.job_key}
            job={job}
            badges={data.badges}
            window={data.morning_cutoff_window}
            busy={busyKey === job.job_key}
            message={messages[job.job_key] ?? null}
            error={errors[job.job_key] ?? null}
            onSave={(k, patch) => void save(k, patch)}
            onRun={(k, d) => void run(k, d)}
          />
        ))}
      </div>
    </div>
  );
}
