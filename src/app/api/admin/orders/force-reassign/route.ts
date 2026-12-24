import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { forceReassignOrder } from '@/server/domain/admin-orders.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { forceReassignOrderSchema } from '@/shared/schemas/ops';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const parsed = await readBoundedJson(request, forceReassignOrderSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await forceReassignOrder(session.userId, parsed, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/orders/force-reassign', err);
    return errorToResponse(err);
  }
}
