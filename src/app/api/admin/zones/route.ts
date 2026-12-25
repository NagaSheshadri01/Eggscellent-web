import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { listAdminServiceZones, createServiceZone } from '@/server/domain/admin-settings.service';
import { createServiceZoneSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listAdminServiceZones());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/zones', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const input = await readBoundedJson(request, createServiceZoneSchema, { maxBytes: 32768 });
    return jsonOk(await createServiceZone(session, input, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/zones', err);
    return errorToResponse(err);
  }
}
