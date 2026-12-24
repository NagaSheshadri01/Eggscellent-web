import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { getCustomerWallet } from '@/server/domain/wallet.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { paginationQuerySchema } from '@/shared/schemas/commerce';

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
    const result = await getCustomerWallet(session.userId, { limit: parsed.data.limit, cursor: parsed.data.cursor });
    return jsonOk(result);
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/wallet', err);
    return errorToResponse(err);
  }
}
