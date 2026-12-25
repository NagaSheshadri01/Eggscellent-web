import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { listStoreLegalProfiles, createStoreLegalProfile } from '@/server/domain/admin-settings.service';
import { createStoreLegalProfileSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listStoreLegalProfiles());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/legal-profiles', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const body = await readBoundedJson(request, createStoreLegalProfileSchema, { maxBytes: 4096 });
    const result = await createStoreLegalProfile({ userId: session.userId, role: session.role }, body, extractClientIp(request));
    return jsonOk(result, { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/legal-profiles', err);
    return errorToResponse(err);
  }
}
