import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { dispatchDeliveryOrders } from '@/server/domain/delivery.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { deliveryDispatchSchema } from '@/shared/schemas/ops';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['DELIVERY_PARTNER']);
    const parsed = await readBoundedJson(request, deliveryDispatchSchema, { maxBytes: BODY_CAPS.CHECKOUT });
    return jsonOk(await dispatchDeliveryOrders(session.userId, parsed.order_ids));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/delivery/orders/dispatch', err);
    return errorToResponse(err);
  }
}
