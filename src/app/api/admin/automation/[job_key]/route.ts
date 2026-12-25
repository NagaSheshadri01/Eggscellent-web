import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { updateAutomationSchedule } from '@/server/domain/admin-automation.service';
import { automationJobKeySchema, updateAutomationScheduleSchema } from '@/shared/schemas/admin-config';

export async function PATCH(request: Request, context: { params: Promise<{ job_key: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const jobKey = automationJobKeySchema.safeParse((await context.params).job_key);
    if (!jobKey.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid automation job key.');
    const body = await readBoundedJson(request, updateAutomationScheduleSchema, { maxBytes: 4096 });
    return jsonOk(
      await updateAutomationSchedule({ userId: session.userId, role: session.role }, jobKey.data, body, extractClientIp(request)),
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PATCH /api/admin/automation/[job_key]', err);
    return errorToResponse(err);
  }
}
