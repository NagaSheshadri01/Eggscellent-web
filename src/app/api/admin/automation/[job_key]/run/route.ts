import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedBytes } from '@/server/http/request';
import { runAutomationJob } from '@/server/domain/admin-automation.service';
import { automationJobKeySchema, runAutomationJobSchema } from '@/shared/schemas/admin-config';

export async function POST(request: Request, context: { params: Promise<{ job_key: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const jobKey = automationJobKeySchema.safeParse((await context.params).job_key);
    if (!jobKey.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid automation job key.');

    const bytes = await readBoundedBytes(request, 2048);
    let raw: unknown = {};
    if (bytes.byteLength > 0) {
      try {
        raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Request body is not valid JSON.');
      }
    }
    const parsed = runAutomationJobSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed.');

    return jsonOk(
      await runAutomationJob({ userId: session.userId, role: session.role }, jobKey.data, parsed.data, extractClientIp(request)),
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/automation/[job_key]/run', err);
    return errorToResponse(err);
  }
}
