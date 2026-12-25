import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { updateDeliverySlot } from '@/server/domain/admin-settings.service';
import { updateDeliverySlotSchema, uuidSchema } from '@/shared/schemas/admin-config';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const parsedId = uuidSchema.safeParse((await context.params).id);
    if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid delivery slot id.');
    const input = await readBoundedJson(request, updateDeliverySlotSchema, { maxBytes: 4096 });
    return jsonOk(await updateDeliverySlot(session, parsedId.data, input, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PATCH /api/admin/slots/[id]', err);
    return errorToResponse(err);
  }
}
