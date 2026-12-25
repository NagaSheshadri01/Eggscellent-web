import { requireApiRole } from '@/server/auth/guards';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { listAutomationSchedules } from '@/server/domain/admin-automation.service';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listAutomationSchedules());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/automation', err);
    return errorToResponse(err);
  }
}
