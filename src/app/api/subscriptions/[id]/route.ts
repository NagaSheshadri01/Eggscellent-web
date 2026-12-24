import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { updateCustomerSubscription } from '@/server/domain/subscription.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { updateSubscriptionSchema, uuidSchema } from '@/shared/schemas/commerce';

const BODY_CAP = 4096;

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid subscription id.');
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const body = await readBoundedJson(request, updateSubscriptionSchema, { maxBytes: BODY_CAP });
    return jsonOk(await updateCustomerSubscription(session.userId, parsedId.data, body));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('PATCH /api/subscriptions/[id]', err);
    return errorToResponse(err);
  }
}
