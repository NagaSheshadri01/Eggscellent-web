import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { updateProductVariant } from '@/server/domain/admin-catalog.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { staffVariantStockToggleSchema, updateVariantSchema, uuidSchema } from '@/shared/schemas/admin-config';

const STAFF_KEYS = new Set(['one_time_in_stock', 'subscription_in_stock']);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const parsedId = uuidSchema.safeParse((await context.params).id);
    if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid variant id.');
    const parsed = await readBoundedJson(request, updateVariantSchema, { maxBytes: 8192 });
    let input = parsed;
    if (session.role === 'OPERATIONS_STAFF') {
      if (Object.keys(parsed).some((key) => !STAFF_KEYS.has(key))) {
        throw new HttpError(403, 'FORBIDDEN', 'Operations staff can only toggle variant stock availability.');
      }
      input = staffVariantStockToggleSchema.parse(parsed);
    }
    return jsonOk(
      await updateProductVariant(
        { userId: session.userId, role: session.role },
        parsedId.data,
        input,
        extractClientIp(request),
      ),
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('PATCH /api/admin/catalog/variants/[id]', err);
    return errorToResponse(err);
  }
}
