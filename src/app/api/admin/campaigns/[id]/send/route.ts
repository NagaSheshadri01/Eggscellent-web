import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin } from '@/server/http/request';
import { sendNotificationCampaign } from '@/server/domain/admin-automation.service';
import { uuidSchema } from '@/shared/schemas/admin-config';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const id = uuidSchema.safeParse((await ctx.params).id);
    if (!id.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid campaign id.');
    return jsonOk(await sendNotificationCampaign(session, id.data, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/campaigns/[id]/send', err);
    return errorToResponse(err);
  }
}
