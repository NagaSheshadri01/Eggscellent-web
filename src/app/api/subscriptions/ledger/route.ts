import { ZodError, z } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { getSubscriptionCalendarLedger, upsertCustomerLedgerOverride } from '@/server/domain/subscription.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { upsertLedgerOverrideSchema } from '@/shared/schemas/commerce';

const BODY_CAP = 4096;
const daysSchema = z.coerce.number().int().min(1).max(30);

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['CUSTOMER']);
    const raw = new URL(request.url).searchParams.get('days');
    let days = 14;
    if (raw !== null) {
      const parsed = daysSchema.safeParse(raw.trim() === '' ? Number.NaN : raw);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'days must be an integer between 1 and 30.');
      days = parsed.data;
    }
    return jsonOk(await getSubscriptionCalendarLedger(session.userId, days));
  } catch (err) {
    return fail('GET /api/subscriptions/ledger', err);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const body = await readBoundedJson(request, upsertLedgerOverrideSchema, { maxBytes: BODY_CAP });
    return jsonOk(await upsertCustomerLedgerOverride(session.userId, body));
  } catch (err) {
    return fail('PUT /api/subscriptions/ledger', err);
  }
}
