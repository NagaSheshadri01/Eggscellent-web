import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { resolveAdminDispute } from '@/server/domain/admin-financial-ops.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { uuidSchema } from '@/shared/schemas/commerce';
import { resolveDisputeSchema } from '@/shared/schemas/ops';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const orderId = uuidSchema.parse((await ctx.params).id);
    const parsed = await readBoundedJson(request, resolveDisputeSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await resolveAdminDispute(session.userId, orderId, parsed, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/disputes/[id]/resolve', err);
    return errorToResponse(err);
  }
}
