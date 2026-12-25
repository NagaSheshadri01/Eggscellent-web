import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { toggleNotificationCampaign } from '@/server/domain/admin-automation.service';
import { toggleCampaignSchema, uuidSchema } from '@/shared/schemas/admin-config';

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const id = uuidSchema.safeParse((await ctx.params).id);
    if (!id.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid campaign id.');
    const input = await readBoundedJson(request, toggleCampaignSchema, { maxBytes: 2048 });
    return jsonOk(await toggleNotificationCampaign(session, id.data, input, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PATCH /api/admin/campaigns/[id]', err);
    return errorToResponse(err);
  }
}
