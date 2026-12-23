import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { executeOneTimeCheckout } from '@/server/domain/checkout.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { oneTimeCheckoutSchema } from '@/shared/schemas/commerce';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const parsed = await readBoundedJson(request, oneTimeCheckoutSchema, { maxBytes: 16384 });
    const { order, pg_checkout, idempotent_replay } = await executeOneTimeCheckout(session.userId, parsed);
    return jsonOk({ order, pg_checkout }, { status: idempotent_replay ? 200 : 201 });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/checkout/one-time', err);
    return errorToResponse(err);
  }
}
