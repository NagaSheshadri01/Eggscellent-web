import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { approveAccountDeletion } from '@/server/domain/admin-staff.service';
import { approveAccountDeletionSchema, uuidSchema } from '@/shared/schemas/admin-config';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const parsedId = uuidSchema.safeParse((await context.params).id);
    if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid user id.');
    const body = await readBoundedJson(request, approveAccountDeletionSchema, { maxBytes: 2048 });
    return jsonOk(
      await approveAccountDeletion(
        { userId: session.userId, role: session.role },
        parsedId.data,
        body,
        extractClientIp(request),
      ),
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/deletions/[id]/approve', err);
    return errorToResponse(err);
  }
}
