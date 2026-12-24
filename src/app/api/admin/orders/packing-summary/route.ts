import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { getAdminPackingSummary } from '@/server/domain/admin-orders.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { packingSummaryQuerySchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const raw: Record<string, string> = {};
    for (const [key, value] of new URL(request.url).searchParams) raw[key] = value;
    const parsed = packingSummaryQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
        details: {
          issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), code: i.code, message: i.message })),
        },
      });
    }
    return jsonOk(await getAdminPackingSummary(parsed.data));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/orders/packing-summary', err);
    return errorToResponse(err);
  }
}
