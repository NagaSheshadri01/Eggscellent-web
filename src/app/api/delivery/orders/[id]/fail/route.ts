import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { failDeliveryOrder } from '@/server/domain/delivery.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { uuidSchema } from '@/shared/schemas/commerce';
import { deliveryFailSchema } from '@/shared/schemas/ops';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['DELIVERY_PARTNER']);
    const id = uuidSchema.parse((await context.params).id);
    const parsed = await readBoundedJson(request, deliveryFailSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await failDeliveryOrder(session.userId, id, parsed, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/delivery/orders/[id]/fail', err);
    return errorToResponse(err);
  }
}
