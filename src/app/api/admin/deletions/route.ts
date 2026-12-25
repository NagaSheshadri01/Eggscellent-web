import { requireApiRole } from '@/server/auth/guards';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { listPendingAccountDeletions } from '@/server/domain/admin-staff.service';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listPendingAccountDeletions());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/deletions', err);
    return errorToResponse(err);
  }
}
