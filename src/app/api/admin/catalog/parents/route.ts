import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { createParentProduct, listAdminCatalog } from '@/server/domain/admin-catalog.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { createParentProductSchema } from '@/shared/schemas/admin-config';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    return jsonOk(await listAdminCatalog());
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/catalog/parents', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const input = await readBoundedJson(request, createParentProductSchema, { maxBytes: 16384 });
    const result = await createParentProduct(session, input, extractClientIp(request));
    return jsonOk(result, { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/catalog/parents', err);
    return errorToResponse(err);
  }
}
