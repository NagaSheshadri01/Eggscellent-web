import 'server-only';
import { redactForLog, redactString } from './redact';

export const SENTRY_THRESHOLDS = {
  DB_SIZE_BYTES: 350 * 1024 * 1024,
  POD_STORAGE_BYTES: 700 * 1024 * 1024,
  DAILY_OTP_VOLUME: 500,
  OUTBOX_DEAD_LETTER_FAILED: 10,
} as const;

const SENTRY_TIMEOUT_MS = 3000;

export interface SentryDsnInfo {
  envelopeUrl: string;
  publicKey: string;
  host: string;
  projectId: string;
}

export interface SentryEventInput {
  level: 'warning' | 'error' | 'fatal';
  message?: string;
  exception?: { type: string; value: string; stack?: string };
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

interface SendOptions {
  dsn?: string;
  fetchImpl?: typeof fetch;
}

export function parseSentryDsn(dsn: string | undefined | null): SentryDsnInfo | null {
  if (!dsn || !dsn.trim()) return null;
  try {
    const url = new URL(dsn.trim());
    if (url.protocol !== 'https:' || !url.username) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    if (!projectId) return null;
    const prefix = segments.length > 0 ? `/${segments.join('/')}` : '';
    return {
      envelopeUrl: `https://${url.host}${prefix}/api/${projectId}/envelope/`,
      publicKey: url.username,
      host: url.host,
      projectId,
    };
  } catch {
    return null;
  }
}

function scrubTags(tags: Record<string, unknown> | undefined): Record<string, string> {
  const scrubbed = (redactForLog(tags ?? {}) ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(scrubbed).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]),
  );
}

export function buildRedactedSentryEnvelope(input: SentryEventInput, dsnInfo: SentryDsnInfo): string {
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const sentAt = new Date().toISOString();
  const event: Record<string, unknown> = {
    event_id: eventId,
    timestamp: sentAt,
    platform: 'node',
    level: input.level,
    server_name: 'eggscellent-web',
    environment: process.env.APP_ENV ?? 'development',
    ...(input.message === undefined ? {} : { message: redactString(input.message) }),
    ...(input.exception === undefined
      ? {}
      : {
          exception: {
            values: [
              {
                type: redactString(input.exception.type),
                value: redactString(input.exception.value),
                ...(input.exception.stack === undefined ? {} : { stacktrace_raw: redactString(input.exception.stack) }),
              },
            ],
          },
        }),
    tags: scrubTags(input.tags),
    extra: redactForLog(input.extra ?? {}),
  };
  const header = JSON.stringify({
    event_id: eventId,
    sent_at: sentAt,
    dsn: `https://${dsnInfo.publicKey}@${dsnInfo.host}/${dsnInfo.projectId}`,
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  return `${header}\n${itemHeader}\n${JSON.stringify(event)}`;
}

async function send(input: SentryEventInput, options?: SendOptions): Promise<boolean> {
  const dsnInfo = parseSentryDsn(options?.dsn ?? process.env.SENTRY_DSN);
  if (!dsnInfo) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SENTRY_TIMEOUT_MS);
  try {
    const doFetch = options?.fetchImpl ?? fetch;
    const res = await doFetch(dsnInfo.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=eggscellent-web/1.0, sentry_key=${dsnInfo.publicKey}`,
      },
      body: buildRedactedSentryEnvelope(input, dsnInfo),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function captureServerException(
  event: string,
  error: unknown,
  context?: Record<string, unknown>,
  options?: SendOptions,
): Promise<boolean> {
  const err = error instanceof Error ? error : undefined;
  return send(
    {
      level: 'error',
      message: event,
      exception: {
        type: err?.name ?? 'Error',
        value: err ? err.message : typeof error === 'string' ? error : JSON.stringify(redactForLog(error)) ?? 'unknown',
        ...(err?.stack === undefined ? {} : { stack: err.stack }),
      },
      tags: { event },
      extra: context ?? {},
    },
    options,
  );
}

export function captureServerAlert(
  alertKey: string,
  message: string,
  level: 'warning' | 'error' | 'fatal',
  context?: Record<string, unknown>,
  options?: SendOptions,
): Promise<boolean> {
  return send({ level, message, tags: { alert: alertKey }, extra: context ?? {} }, options);
}
