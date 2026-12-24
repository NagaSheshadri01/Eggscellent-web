import 'server-only';
import { HttpError } from '@/server/http/errors';

export const ALLOWED_POD_IMAGE_FORMATS = ['jpeg', 'png', 'webp'] as const;
export type ImageFormat = (typeof ALLOWED_POD_IMAGE_FORMATS)[number];
export type VerifiedImageResult = {
  format: 'jpeg' | 'png' | 'webp';
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  byteLength: number;
};

const CONTENT_TYPES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, magic: readonly number[], offset = 0): boolean =>
  bytes.byteLength >= offset + magic.length && magic.every((b, i) => bytes[offset + i] === b);

function sniff(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, PNG_MAGIC)) return 'png';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  return null;
}

/** Trusts only raw magic bytes; never filenames or browser-supplied MIME types. */
export function detectAndValidateImageBytes(
  bytes: Uint8Array,
  options: { allowed?: readonly ImageFormat[]; maxBytes?: number } = {},
): VerifiedImageResult {
  if (options.maxBytes !== undefined && bytes.byteLength > options.maxBytes) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Image exceeds the maximum allowed size.');
  }
  const format = sniff(bytes);
  const allowed = options.allowed ?? ALLOWED_POD_IMAGE_FORMATS;
  if (format === null || !allowed.includes(format)) {
    throw new HttpError(400, 'INVALID_MEDIA_TYPE', 'Only JPEG, PNG, or WebP images are accepted.');
  }
  return { format, contentType: CONTENT_TYPES[format], byteLength: bytes.byteLength };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bucket-relative, extensionless object key `{YYYY-MM-DD}/{order_id}` for the `pod-photos` bucket.
 * Matches `normalizePodObjectPath` (orders.service.ts), which strips a leading `pod-photos/` prefix.
 */
export function buildPodStoragePath(deliveryDateIst: string, orderId: string): string {
  const epoch = DATE_RE.test(deliveryDateIst) ? Date.parse(`${deliveryDateIst}T00:00:00Z`) : NaN;
  if (Number.isNaN(epoch) || new Date(epoch).toISOString().slice(0, 10) !== deliveryDateIst) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'delivery date must be a valid YYYY-MM-DD date.');
  }
  if (!UUID_RE.test(orderId)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'order id must be a UUID.');
  }
  return `${deliveryDateIst}/${orderId.toLowerCase()}`;
}

/**
 * Per-attempt, extensionless object key `{YYYY-MM-DD}/{order_id}-{attempt_uuid}`.
 * Unique per upload so uploads can use `upsert: false` and never overwrite existing evidence.
 */
export function buildAttemptPodStoragePath(deliveryDateIst: string, orderId: string, attemptId?: string): string {
  const base = buildPodStoragePath(deliveryDateIst, orderId);
  const token = (attemptId ?? crypto.randomUUID()).toLowerCase();
  if (!UUID_RE.test(token)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'attempt id must be a UUID.');
  }
  return `${base}-${token}`;
}
