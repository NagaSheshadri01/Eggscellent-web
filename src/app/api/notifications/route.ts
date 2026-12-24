import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { listCustomerNotifications, markCustomerNotificationsRead } from '@/server/domain/account.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { markNotificationsReadSchema, paginationQuerySchema } from '@/shared/schemas/commerce';

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['CUSTOMER']);
    const params = new URL(request.url).searchParams;
    const raw: Record<string, string> = {};
    for (const key of ['limit', 'cursor']) {
      const value = params.get(key);
      if (value !== null) raw[key] = value;
    }
    const parsed = paginationQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
        details: {
          issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), code: i.code, message: i.message })),
        },
      });
    }
    return jsonOk(await listCustomerNotifications(session.userId, parsed.data));
  } catch (err) {
    return fail('GET /api/notifications', err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const body = await readBoundedJson(request, markNotificationsReadSchema, { maxBytes: 4096 });
    return jsonOk(await markCustomerNotificationsRead(session.userId, body));
  } catch (err) {
    return fail('POST /api/notifications', err);
  }
}
