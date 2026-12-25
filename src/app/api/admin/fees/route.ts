import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { listAdminFeeConfigs, updateDeliveryFeeConfig } from '@/server/domain/admin-settings.service';
import { updateDeliveryFeeConfigSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listAdminFeeConfigs());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/fees', err);
    return errorToResponse(err);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const body = await readBoundedJson(request, updateDeliveryFeeConfigSchema, { maxBytes: 8192 });
    const result = await updateDeliveryFeeConfig({ userId: session.userId, role: session.role }, body, extractClientIp(request));
    return jsonOk(result);
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PUT /api/admin/fees', err);
    return errorToResponse(err);
  }
}
