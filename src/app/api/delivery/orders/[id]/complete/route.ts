import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { completeDeliveryOrder } from '@/server/domain/delivery.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { uuidSchema } from '@/shared/schemas/commerce';
import { deliveryCompleteSchema } from '@/shared/schemas/ops';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['DELIVERY_PARTNER']);
    const id = uuidSchema.parse((await context.params).id);
    const parsed = await readBoundedJson(request, deliveryCompleteSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await completeDeliveryOrder(session.userId, id, parsed));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/delivery/orders/[id]/complete', err);
    return errorToResponse(err);
  }
}
