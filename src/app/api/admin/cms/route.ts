import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { listAdminCmsSettings, updateAdminCmsSetting } from '@/server/domain/admin-settings.service';
import { updateCmsSettingSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listAdminCmsSettings());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/cms', err);
    return errorToResponse(err);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const body = await readBoundedJson(request, updateCmsSettingSchema, { maxBytes: 32768 });
    const result = await updateAdminCmsSetting({ userId: session.userId, role: session.role }, body, extractClientIp(request));
    return jsonOk(result);
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PUT /api/admin/cms', err);
    return errorToResponse(err);
  }
}
