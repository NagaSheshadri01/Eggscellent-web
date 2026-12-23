import { listActiveDeliverySlots } from '@/server/domain/checkout.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';

export async function GET(): Promise<Response> {
  try {
    return jsonOk(await listActiveDeliverySlots(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/slots', err);
    return errorToResponse(err);
  }
}
