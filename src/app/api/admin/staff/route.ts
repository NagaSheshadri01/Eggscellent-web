import { z } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { createStaffAccount, listAdminUsers } from '@/server/domain/admin-staff.service';
import { createStaffSchema } from '@/shared/schemas/admin-config';

const listQuerySchema = z.strictObject({
  view: z.enum(['staff', 'customers']).default('staff'),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    const params = new URL(request.url).searchParams;
    const parsed = listQuerySchema.safeParse({
      view: params.get('view') ?? undefined,
      q: params.get('q') ?? undefined,
      limit: params.get('limit') ?? undefined,
    });
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid query parameters.');
    return jsonOk(await listAdminUsers(parsed.data));
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/admin/staff', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const input = await readBoundedJson(request, createStaffSchema, { maxBytes: 4096 });
    return jsonOk(await createStaffAccount(session, input, extractClientIp(request)), { status: 201 });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/staff', err);
    return errorToResponse(err);
  }
}
