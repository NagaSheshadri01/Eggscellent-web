import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { getOrderBillOfSupply } from '@/server/domain/orders.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { uuidSchema } from '@/shared/schemas/commerce';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['CUSTOMER', 'OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const { id: rawId } = await context.params;
    const parsed = uuidSchema.safeParse(rawId);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid order id.');
    return jsonOk(await getOrderBillOfSupply({ userId: session.userId, role: session.role }, parsed.data));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/orders/[id]/bill', err);
    return errorToResponse(err);
  }
}
