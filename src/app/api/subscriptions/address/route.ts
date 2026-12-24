import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { updateCanonicalSubscriptionAddress } from '@/server/domain/subscription.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { updateSubscriptionAddressSchema } from '@/shared/schemas/commerce';

const BODY_CAP = 2048;

export async function PUT(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const body = await readBoundedJson(request, updateSubscriptionAddressSchema, { maxBytes: BODY_CAP });
    return jsonOk(await updateCanonicalSubscriptionAddress(session.userId, body.address_id));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('PUT /api/subscriptions/address', err);
    return errorToResponse(err);
  }
}
