import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { getShiftCodOverview, settleShiftCodWave } from '@/server/domain/export.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { codShiftQuerySchema, settleShiftCodSchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = codShiftQuerySchema.parse(params);
    return jsonOk(await getShiftCodOverview(query));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/cod-shifts', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const parsed = await readBoundedJson(request, settleShiftCodSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await settleShiftCodWave(session.userId, parsed, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/cod-shifts', err);
    return errorToResponse(err);
  }
}
