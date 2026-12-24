import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { createCustomerSubscription, listCustomerSubscriptions } from '@/server/domain/subscription.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { createSubscriptionSchema } from '@/shared/schemas/commerce';

const BODY_CAP = 4096;

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['CUSTOMER']);
    return jsonOk(await listCustomerSubscriptions(session.userId));
  } catch (err) {
    return fail('GET /api/subscriptions', err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const parsed = await readBoundedJson(request, createSubscriptionSchema, { maxBytes: BODY_CAP });
    return jsonOk(await createCustomerSubscription(session.userId, parsed), { status: 201 });
  } catch (err) {
    return fail('POST /api/subscriptions', err);
  }
}
