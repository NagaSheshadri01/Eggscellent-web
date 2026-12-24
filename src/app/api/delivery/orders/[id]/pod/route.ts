import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { uploadDeliveryPod } from '@/server/domain/delivery.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertContentType, assertCsrfOrigin, readBoundedBytes } from '@/server/http/request';
import { uuidSchema } from '@/shared/schemas/commerce';
import { deliveryPodMetadataSchema } from '@/shared/schemas/ops';

const ALLOWED_KEYS = new Set(['file', 'pod_source', 'gps_lat', 'gps_lng']);
const invalid = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);

async function parseMultipart(request: Request): Promise<FormData> {
  const rawBytes = await readBoundedBytes(request, BODY_CAPS.MEDIA_OR_WHATSAPP);
  try {
    return await new Response(rawBytes as BodyInit, {
      headers: { 'content-type': request.headers.get('content-type') ?? '' },
    }).formData();
  } catch {
    throw invalid('Request body is not valid multipart form data.');
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['DELIVERY_PARTNER']);
    const id = uuidSchema.parse((await context.params).id);
    assertContentType(request, 'multipart/form-data');
    const form = await parseMultipart(request);

    const seen = new Set<string>();
    for (const key of form.keys()) {
      if (!ALLOWED_KEYS.has(key) || seen.has(key)) throw invalid('Request validation failed.');
      seen.add(key);
    }
    const file = form.get('file');
    if (file === null || typeof file === 'string' || file.size === 0) throw invalid('A non-empty photo file is required.');
    for (const key of ['pod_source', 'gps_lat', 'gps_lng']) {
      if (typeof form.get(key) !== 'string' && form.has(key)) throw invalid('Request validation failed.');
    }

    const meta = deliveryPodMetadataSchema.parse({
      pod_source: form.get('pod_source') ?? undefined,
      ...(form.has('gps_lat') ? { gps_lat: form.get('gps_lat') } : {}),
      ...(form.has('gps_lng') ? { gps_lng: form.get('gps_lng') } : {}),
    });
    const fileBytes = new Uint8Array(await file.arrayBuffer());
    return jsonOk(
      await uploadDeliveryPod(session.userId, id, {
        fileBytes,
        podSource: meta.pod_source,
        gpsLat: meta.gps_lat,
        gpsLng: meta.gps_lng,
      }),
    );
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/delivery/orders/[id]/pod', err);
    return errorToResponse(err);
  }
}
