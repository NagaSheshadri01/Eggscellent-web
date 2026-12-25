import { z } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { updateCustomerCodBlocked, updateStaffAccount } from '@/server/domain/admin-staff.service';
import { updateCustomerCodBlockedSchema, updateStaffSchema, uuidSchema } from '@/shared/schemas/admin-config';

const patchSchema = z.union([updateCustomerCodBlockedSchema, updateStaffSchema]);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const parsedId = uuidSchema.safeParse((await context.params).id);
    if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid user id.');
    const input = await readBoundedJson(request, patchSchema, { maxBytes: 4096 });
    const ip = extractClientIp(request);
    if ('cod_blocked' in input) {
      return jsonOk(await updateCustomerCodBlocked(session, parsedId.data, input, ip));
    }
    return jsonOk(await updateStaffAccount(session, parsedId.data, input, ip));
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PATCH /api/admin/staff/[id]', err);
    return errorToResponse(err);
  }
}
