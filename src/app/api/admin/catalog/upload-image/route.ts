import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { MAX_PRODUCT_IMAGE_UPLOAD_BYTES, uploadProductImage } from '@/server/domain/admin-catalog.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedBytes } from '@/server/http/request';

const invalid = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const mediaType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (mediaType !== 'multipart/form-data') throw invalid('Content-Type must be multipart/form-data.');

    const rawBytes = await readBoundedBytes(request, MAX_PRODUCT_IMAGE_UPLOAD_BYTES);
    let form: FormData;
    try {
      form = await new Response(rawBytes as BodyInit, {
        headers: { 'content-type': request.headers.get('content-type') ?? '' },
      }).formData();
    } catch {
      throw invalid('Request body is not valid multipart form data.');
    }

    const seen = new Set<string>();
    for (const key of form.keys()) {
      if (key !== 'file' || seen.has(key)) throw invalid('Request validation failed.');
      seen.add(key);
    }
    const file = form.get('file');
    if (file === null || typeof file === 'string' || file.size === 0) throw invalid('A non-empty photo file is required.');

    const fileBytes = new Uint8Array(await file.arrayBuffer());
    return jsonOk(
      await uploadProductImage({ userId: session.userId, role: session.role }, fileBytes, extractClientIp(request)),
      { status: 201 },
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('POST /api/admin/catalog/upload-image', err);
    return errorToResponse(err);
  }
}
