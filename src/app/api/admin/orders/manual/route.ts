import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import {
  createAdminManualOrder,
  lookupManualOrderCustomer,
  manualLookupQuerySchema,
} from '@/server/domain/admin-financial-ops.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { manualOrderSchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = manualLookupQuerySchema.parse(params);
    return jsonOk(await lookupManualOrderCustomer(query));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/orders/manual', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const parsed = await readBoundedJson(request, manualOrderSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    const role = session.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'OPERATIONS_STAFF';
    const result = await createAdminManualOrder({ userId: session.userId, role }, parsed, extractClientIp(request));
    return jsonOk(result, { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/orders/manual', err);
    return errorToResponse(err);
  }
}
