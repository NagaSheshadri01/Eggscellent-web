import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { listAdminDeliverySlots, createDeliverySlot } from '@/server/domain/admin-settings.service';
import { createDeliverySlotSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listAdminDeliverySlots());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/slots', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const input = await readBoundedJson(request, createDeliverySlotSchema, { maxBytes: 4096 });
    return jsonOk(await createDeliverySlot(session, input, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/slots', err);
    return errorToResponse(err);
  }
}
