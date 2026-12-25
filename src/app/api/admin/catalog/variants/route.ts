import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { createProductVariant } from '@/server/domain/admin-catalog.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { createVariantSchema } from '@/shared/schemas/admin-config';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const input = await readBoundedJson(request, createVariantSchema, { maxBytes: 8192 });
    return jsonOk(await createProductVariant(session, input, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/catalog/variants', err);
    return errorToResponse(err);
  }
}
