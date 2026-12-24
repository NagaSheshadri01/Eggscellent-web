import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { getAdminFilingSummary } from '@/server/domain/export.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { filingSummaryQuerySchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = filingSummaryQuerySchema.parse(params);
    return jsonOk(await getAdminFilingSummary(session.userId, query, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/orders/filing-summary', err);
    return errorToResponse(err);
  }
}
