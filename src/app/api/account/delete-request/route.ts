import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { cancelAccountDeletionRequest, requestAccountDeletion } from '@/server/domain/account.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { accountDeletionRequestSchema } from '@/shared/schemas/commerce';

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    await readBoundedJson(request, accountDeletionRequestSchema, { maxBytes: 2048 });
    return jsonOk(await requestAccountDeletion(session.userId, extractClientIp(request)));
  } catch (err) {
    return fail('POST /api/account/delete-request', err);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    return jsonOk(await cancelAccountDeletionRequest(session.userId, extractClientIp(request)));
  } catch (err) {
    return fail('DELETE /api/account/delete-request', err);
  }
}
