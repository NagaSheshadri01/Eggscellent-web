import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { getDeliveryPartnerShift } from '@/server/domain/delivery.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { deliveryShiftQuerySchema } from '@/shared/schemas/ops';
import { formatIstDate } from '@/shared/utils/istTime';

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['DELIVERY_PARTNER']);
    const params = new URL(request.url).searchParams;
    const raw: Record<string, string> = { date: params.get('date') ?? formatIstDate() };
    for (const key of ['slot_id']) {
      const value = params.get(key);
      if (value !== null) raw[key] = value;
    }
    for (const key of params.keys()) {
      if (key !== 'date' && key !== 'slot_id') raw[key] = params.get(key) ?? '';
    }
    const parsed = deliveryShiftQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
        details: {
          issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), code: i.code, message: i.message })),
        },
      });
    }
    return jsonOk(await getDeliveryPartnerShift(session.userId, parsed.data));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/delivery/shifts', err);
    return errorToResponse(err);
  }
}
