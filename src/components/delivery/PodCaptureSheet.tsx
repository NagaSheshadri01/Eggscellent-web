'use client';

import imageCompression from 'browser-image-compression';
import { useRef, useState } from 'react';
import type { getDeliveryPartnerShift } from '@/server/domain/delivery.service';
import { formatInr } from '@/shared/utils/money';

type ShiftData = Awaited<ReturnType<typeof getDeliveryPartnerShift>>;
export type PodOrder = ShiftData['orders'][number] & {
  handover_mode?: string | null;
  gps_review_flagged?: boolean;
};

export const POD_MAX_UPLOAD_BYTES = 1024 * 1024;
const touch = 'inline-flex min-h-11 min-w-11 items-center justify-center';
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';

type Compressor = (file: File, options: Record<string, unknown>) => Promise<Blob>;

function canvasSupportsWebp(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

export async function compressPodImage(file: File, compressor: Compressor = imageCompression as unknown as Compressor): Promise<File> {
  const fileType = canvasSupportsWebp() ? 'image/webp' : 'image/jpeg';
  const out = await compressor(file, {
    maxSizeMB: 0.29,
    maxWidthOrHeight: 1600,
    useWebWorker: false,
    initialQuality: 0.82,
    fileType,
  });
  if (out.size > POD_MAX_UPLOAD_BYTES) {
    throw new Error('This photo is too large even after compression. Please retake it closer or in better light.');
  }
  const ext = out.type === 'image/webp' ? 'webp' : out.type === 'image/png' ? 'png' : 'jpg';
  return new File([out], `pod.${ext}`, { type: out.type || fileType });
}

type GeoLike = {
  getCurrentPosition: (
    success: (position: { coords: { latitude: number; longitude: number } }) => void,
    error?: () => void,
    options?: PositionOptions,
  ) => void;
};

export function readOptionalBrowserGps(geo?: GeoLike | null): Promise<{ lat: number; lng: number } | null> {
  const source: GeoLike | undefined = geo ?? (typeof navigator !== 'undefined' ? navigator.geolocation : undefined);
  if (!source) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { lat: number; lng: number } | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), 5500);
    try {
      source.getCurrentPosition(
        (pos) => {
          const { latitude: lat, longitude: lng } = pos.coords;
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) finish(null);
          else finish({ lat, lng });
        },
        () => finish(null),
        { timeout: 5000, maximumAge: 30_000, enableHighAccuracy: true },
      );
    } catch {
      finish(null);
    }
  });
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function readErrorEnvelope(res: Response): Promise<{ code: string; message: string }> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    return { code: body.error?.code ?? 'ERROR', message: body.error?.message ?? 'Something went wrong. Please try again.' };
  } catch {
    return { code: 'ERROR', message: 'Something went wrong. Please try again.' };
  }
}

type PodSource = 'CAMERA' | 'GALLERY';
type PodResult = { byte_length: number; gps_review_flagged: boolean };

export function PodCaptureSheet({
  order,
  onClose,
  onPodUploaded,
  onDelivered,
  onAssignmentRevoked,
}: {
  order: PodOrder;
  onClose: () => void;
  onPodUploaded?: (orderId: string) => void;
  onDelivered?: (orderId: string) => void;
  onAssignmentRevoked?: (orderId: string) => void;
}) {
  const [hasPod, setHasPod] = useState(order.has_pod);
  const [pending, setPending] = useState<{ file: File; source: PodSource } | null>(null);
  const [result, setResult] = useState<PodResult | null>(null);
  const [busy, setBusy] = useState<'compress' | 'upload' | 'complete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idemKey = useRef<string | null>(null);

  const snapshot = (order.address_snapshot ?? {}) as Record<string, unknown>;
  const label = [snapshot.recipient_name, snapshot.flat_floor].filter((v) => typeof v === 'string' && v).join(' · ');

  async function handleRevoked(res: Response): Promise<boolean> {
    if (res.status !== 403) return false;
    const clone = res.clone();
    const env = await readErrorEnvelope(clone);
    if (env.code === 'ASSIGNMENT_REVOKED') {
      onAssignmentRevoked?.(order.id);
      return true;
    }
    return false;
  }

  async function upload(file: File, source: PodSource) {
    setBusy('upload');
    setError(null);
    try {
      const gps = await readOptionalBrowserGps();
      const form = new FormData();
      form.append('file', file);
      form.append('pod_source', source);
      if (gps) {
        form.append('gps_lat', String(gps.lat));
        form.append('gps_lng', String(gps.lng));
      }
      const res = await fetch(`/api/delivery/orders/${order.id}/pod`, { method: 'POST', body: form, credentials: 'same-origin' });
      if (await handleRevoked(res)) return;
      if (!res.ok) {
        setError((await readErrorEnvelope(res)).message);
        return;
      }
      const data = (await res.json()) as PodResult;
      setResult({ byte_length: data.byte_length, gps_review_flagged: Boolean(data.gps_review_flagged) });
      setHasPod(true);
      setPending(null);
      onPodUploaded?.(order.id);
    } catch {
      setError('Upload failed. Check your connection and tap Retry Upload.');
    } finally {
      setBusy(null);
    }
  }

  async function onPick(file: File | undefined, source: PodSource) {
    if (!file) return;
    setError(null);
    setBusy('compress');
    let compressed: File;
    try {
      compressed = await compressPodImage(file);
    } catch (err) {
      setBusy(null);
      setError(err instanceof Error ? err.message : 'Could not process this photo.');
      return;
    }
    setPending({ file: compressed, source });
    await upload(compressed, source);
  }

  async function confirmDelivered() {
    setBusy('complete');
    setError(null);
    idemKey.current ??= newIdempotencyKey();
    try {
      const res = await fetch(`/api/delivery/orders/${order.id}/complete`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotency_key: idemKey.current }),
      });
      if (await handleRevoked(res)) return;
      if (!res.ok) {
        setError((await readErrorEnvelope(res)).message);
        return;
      }
      onDelivered?.(order.id);
    } catch {
      setError('Could not confirm delivery. Check your connection and retry.');
    } finally {
      setBusy(null);
    }
  }

  const isCod = order.payment_mode === 'COD';
  const working = busy !== null;

  return (
    <div role="dialog" aria-modal="true" aria-label={`Proof of delivery for ${order.order_number}`} className="fixed inset-0 z-30 flex items-end bg-forest/40">
      <div className="max-h-[92vh] w-full min-w-[320px] overflow-y-auto rounded-t-lg border border-line bg-white p-4 shadow-popover">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-extrabold text-forest">{order.order_number}</h2>
            {label ? <p className="text-sm text-muted">{label}</p> : null}
          </div>
          <button type="button" onClick={onClose} className={`${touch} rounded-md border border-line px-3 text-sm font-bold text-forest ${focus}`}>
            Close
          </button>
        </div>
        <p className={`mt-3 rounded-md px-3 py-2 text-sm font-bold ${isCod ? 'bg-pale-yellow text-forest' : 'bg-pale-green text-forest'}`}>
          {isCod ? `Collect COD ${formatInr(order.total_amount_paise)} before handing over` : 'PREPAID — no cash to collect'}
        </p>

        <div className="mt-4 grid gap-2">
          <label className={`${touch} cursor-pointer rounded-md bg-forest px-4 text-sm font-bold text-white ${focus}`}>
            Take Photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              disabled={working}
              onChange={(e) => {
                void onPick(e.target.files?.[0], 'CAMERA');
                e.target.value = '';
              }}
            />
          </label>
          <label className={`${touch} cursor-pointer rounded-md border border-line bg-white px-4 text-sm font-bold text-forest ${focus}`}>
            Choose from Gallery
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={working}
              onChange={(e) => {
                void onPick(e.target.files?.[0], 'GALLERY');
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {busy === 'compress' ? <p className="mt-3 text-sm text-muted">Compressing photo…</p> : null}
        {busy === 'upload' ? <p className="mt-3 text-sm text-muted">Uploading photo…</p> : null}
        {hasPod ? (
          <p role="status" className="mt-3 rounded-md bg-pale-green px-3 py-2 text-sm font-bold text-forest">
            POD Uploaded{result ? ` (${Math.max(1, Math.round(result.byte_length / 1024))} KB)` : ''}
          </p>
        ) : null}
        {result?.gps_review_flagged ? (
          <p className="mt-2 rounded-md bg-pale-yellow px-3 py-2 text-xs text-forest">
            Photo location is over 250 m from the address. This is only flagged for review; you can still complete delivery.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 rounded-md bg-locked px-3 py-2 text-sm text-cutoff">
            {error}
          </p>
        ) : null}
        {pending && !hasPod ? (
          <button
            type="button"
            disabled={working}
            onClick={() => void upload(pending.file, pending.source)}
            className={`${touch} mt-2 w-full rounded-md border border-forest px-4 text-sm font-bold text-forest disabled:opacity-60 ${focus}`}
          >
            Retry Upload
          </button>
        ) : null}

        <button
          type="button"
          disabled={!hasPod || working}
          onClick={() => void confirmDelivered()}
          className={`${touch} mt-4 w-full rounded-pill bg-gold px-4 text-sm font-extrabold text-forest disabled:cursor-not-allowed disabled:bg-disabled disabled:text-white ${focus}`}
        >
          Confirm Delivered
        </button>
      </div>
    </div>
  );
}
