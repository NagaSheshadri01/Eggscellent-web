import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { adminDisputesQuerySchema, listAdminDisputes } from '@/server/domain/admin-financial-ops.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = adminDisputesQuerySchema.parse(params);
    return jsonOk(await listAdminDisputes(query));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/disputes', err);
    return errorToResponse(err);
  }
}
