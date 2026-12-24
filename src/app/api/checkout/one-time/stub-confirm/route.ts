import { z, ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { confirmStubOrderPayment } from '@/server/domain/checkout.service';
import { HttpError, errorToResponse, jsonError, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { isStubPaymentAllowed } from '@/server/integrations/payment.adapter';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { uuidSchema } from '@/shared/schemas/commerce';

const stubConfirmSchema = z.strictObject({ order_id: uuidSchema });

export async function POST(request: Request): Promise<Response> {
  if (!isStubPaymentAllowed()) return jsonError(404, 'NOT_FOUND', 'Not found.');
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const { order_id } = await readBoundedJson(request, stubConfirmSchema, { maxBytes: 2048 });
    return jsonOk(await confirmStubOrderPayment(session.userId, order_id));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/checkout/one-time/stub-confirm', err);
    return errorToResponse(err);
  }
}
