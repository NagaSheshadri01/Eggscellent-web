import { z } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import {
  createNotificationCampaign,
  listNotificationCampaigns,
  previewCampaignAudience,
} from '@/server/domain/admin-automation.service';
import { campaignChannelSchema, campaignFilterJsonSchema, createCampaignSchema } from '@/shared/schemas/admin-config';

const previewSchema = z.strictObject({
  channel: campaignChannelSchema,
  filter_json: campaignFilterJsonSchema.default({}),
});

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    return jsonOk(await listNotificationCampaigns());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/campaigns', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    if (new URL(request.url).searchParams.get('preview') === '1') {
      const input = await readBoundedJson(request, previewSchema, { maxBytes: 8192 });
      return jsonOk(await previewCampaignAudience(input));
    }
    const input = await readBoundedJson(request, createCampaignSchema, { maxBytes: 16384 });
    return jsonOk(await createNotificationCampaign(session, input, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/campaigns', err);
    return errorToResponse(err);
  }
}
