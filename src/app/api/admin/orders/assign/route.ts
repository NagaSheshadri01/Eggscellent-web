import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { assignOrdersToPartner } from '@/server/domain/admin-orders.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { bulkAssignOrdersSchema } from '@/shared/schemas/ops';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const parsed = await readBoundedJson(request, bulkAssignOrdersSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await assignOrdersToPartner(session.userId, parsed, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/orders/assign', err);
    return errorToResponse(err);
  }
}
