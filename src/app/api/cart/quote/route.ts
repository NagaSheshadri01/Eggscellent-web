import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { calculateCustomerCartQuote } from '@/server/domain/checkout.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { cartQuoteSchema } from '@/shared/schemas/commerce';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const parsed = await readBoundedJson(request, cartQuoteSchema, { maxBytes: 16384 });
    const quote = await calculateCustomerCartQuote(session.userId, parsed);
    return jsonOk({ quote });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/cart/quote', err);
    return errorToResponse(err);
  }
}
