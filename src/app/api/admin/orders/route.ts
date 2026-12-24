import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { listAdminOrders } from '@/server/domain/admin-orders.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { adminOrdersQuerySchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const raw: Record<string, string> = {};
    for (const [key, value] of new URL(request.url).searchParams) raw[key] = value;
    const parsed = adminOrdersQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
        details: {
          issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), code: i.code, message: i.message })),
        },
      });
    }
    return jsonOk(await listAdminOrders(parsed.data));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/orders', err);
    return errorToResponse(err);
  }
}
