'use client';

import { useEffect, useRef, useState } from 'react';
import type { PublicCatalogProduct } from '@/server/domain/catalog.service';
import type { lookupManualOrderCustomer } from '@/server/domain/admin-financial-ops.service';
import { formatInr } from '@/shared/utils/money';

export type ManualLookupResponse = Awaited<ReturnType<typeof lookupManualOrderCustomer>>;

interface Slot {
  id: string;
  name: string;
}

interface Line {
  variant_id: string;
  quantity: number;
}

const input = 'mt-1 rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const label = 'flex flex-col text-xs font-bold';

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

export function ManualOrderModal({
  actorRole,
  slots,
  defaultDateIst,
  initialCatalog,
  initialLookup = null,
  onClose,
  onCreated,
}: {
  actorRole: 'OPERATIONS_STAFF' | 'SUPER_ADMIN';
  slots: readonly Slot[];
  defaultDateIst: string;
  initialCatalog?: PublicCatalogProduct[];
  initialLookup?: ManualLookupResponse | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const isSuper = actorRole === 'SUPER_ADMIN';
  const [catalog, setCatalog] = useState<PublicCatalogProduct[]>(initialCatalog ?? []);
  const [phone, setPhone] = useState(initialLookup?.phone ?? '');
  const [deliveryDate, setDeliveryDate] = useState(defaultDateIst);
  const [slotId, setSlotId] = useState(slots[0]?.id ?? '');
  const [lookup, setLookup] = useState<ManualLookupResponse | null>(initialLookup);
  const [addressId, setAddressId] = useState('');
  const [newAddress, setNewAddress] = useState(false);
  const [fullName, setFullName] = useState('');
  const [flatFloor, setFlatFloor] = useState('');
  const [buildingStreet, setBuildingStreet] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pincode, setPincode] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [lines, setLines] = useState<Line[]>([{ variant_id: '', quantity: 1 }]);
  const [handover, setHandover] = useState<'DOORSTEP_DROP' | 'HAND_TO_HAND'>('DOORSTEP_DROP');
  const [paymentMode, setPaymentMode] = useState<'COD' | 'PAID_OFFLINE'>('COD');
  const [waive, setWaive] = useState(false);
  const [looking, setLooking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  useEffect(() => {
    if (initialCatalog) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/catalog', { cache: 'no-store' });
        if (!res.ok) throw new Error('catalog');
        const body = (await res.json()) as { products?: PublicCatalogProduct[] };
        if (!cancelled) setCatalog(body.products ?? []);
      } catch {
        if (!cancelled) setError('Could not load the catalog.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialCatalog]);

  const variants = catalog.flatMap((p) =>
    p.variants.filter((v) => v.allow_one_time === true).map((v) => ({ ...v, productName: p.name })),
  );
  const addresses = (lookup?.addresses ?? []).filter((a) => a.is_serviceable === true);
  const registered = lookup?.customer != null;
  const useSaved = registered && addresses.length > 0 && !newAddress;

  async function check() {
    setLooking(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ phone: phone.trim(), delivery_date: deliveryDate, slot_id: slotId });
      const res = await fetch(`/api/admin/orders/manual?${qs.toString()}`, { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) {
        const b = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(b?.error?.message ?? 'Lookup failed.');
        return;
      }
      const data = (await res.json()) as ManualLookupResponse;
      setLookup(data);
      setAddressId(data.addresses.find((a) => a.is_serviceable === true)?.id ?? '');
      setNewAddress(false);
    } catch {
      setError('Network error during lookup.');
    } finally {
      setLooking(false);
    }
  }

  function setLine(idx: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function buildPayload(): Record<string, unknown> {
    const base: Record<string, unknown> = {
      phone: phone.trim(),
      items: lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity })),
      slot_id: slotId,
      delivery_date: deliveryDate,
      handover_mode: handover,
      payment_mode: isSuper ? paymentMode : 'COD',
      waive_delivery_fee: isSuper ? waive : false,
    };
    if (fullName.trim()) base.full_name = fullName.trim();
    if (useSaved) {
      base.address_id = addressId;
    } else {
      base.flat_floor = flatFloor.trim();
      base.building_street = buildingStreet.trim();
      base.pincode = pincode.trim();
      base.lat = Number(lat);
      base.lng = Number(lng);
      if (landmark.trim()) base.landmark = landmark.trim();
    }
    return base;
  }

  const itemsValid = lines.length > 0 && lines.every((l) => l.variant_id && Number.isInteger(l.quantity) && l.quantity >= 1);
  const addressValid = useSaved
    ? addressId !== ''
    : flatFloor.trim() !== '' && buildingStreet.trim() !== '' && pincode.trim() !== '' && lat.trim() !== '' && lng.trim() !== '';
  const canSubmit = phone.trim() !== '' && slotId !== '' && deliveryDate !== '' && itemsValid && addressValid;

  async function submit() {
    setSubmitting(true);
    setError(null);
    const payload = buildPayload();
    const sig = JSON.stringify(payload);
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    try {
      const res = await fetch('/api/admin/orders/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ...payload, idempotency_key: keyRef.current.key }),
      });
      if (res.status === 201 || res.ok) {
        onCreated();
        return;
      }
      const b = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      const code = b?.error?.code;
      const fallback: Record<string, string> = {
        OUT_OF_SERVICE_AREA: 'This address is outside the service area.',
        OUT_OF_STOCK: 'One or more items are out of stock.',
        FORBIDDEN: 'You are not allowed to perform this action.',
        VALIDATION_ERROR: 'Please check the entered details.',
      };
      setError(`${code ? `${code}: ` : ''}${b?.error?.message ?? (code ? fallback[code] : undefined) ?? 'Manual order failed.'}`);
    } catch {
      setError('Network error while creating the order.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-order-title"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-md bg-white p-5 shadow-popover"
      >
        <h2 id="manual-order-title" className="font-display text-lg font-extrabold">
          New Manual Order
        </h2>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className={label}>
            Customer phone
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91XXXXXXXXXX or 10 digits" className={input} />
          </label>
          <label className={label}>
            Delivery date
            <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className={input} />
          </label>
          <label className={label}>
            Slot
            <select value={slotId} onChange={(e) => setSlotId(e.target.value)} className={input}>
              {slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void check()}
            disabled={looking || phone.trim() === '' || slotId === ''}
            className="rounded-md border border-line px-3 py-2 text-sm font-bold disabled:opacity-60"
          >
            Check Customer &amp; Duplicates
          </button>
        </div>

        {lookup?.has_duplicate === true ? (
          <div role="alert" className="mt-3 rounded-md border border-gold bg-pale-yellow p-3 text-sm font-semibold">
            <p>Customer already has an active order for this date and slot. You may still create another order.</p>
            <ul className="mt-1 list-disc pl-5">
              {lookup.duplicate_orders.map((d) => (
                <li key={d.id ?? d.order_number}>{d.order_number}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <fieldset className="mt-3">
          <legend className="text-xs font-bold">Delivery address</legend>
          {registered && addresses.length > 0 ? (
            <div className="mt-1 space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={newAddress} onChange={(e) => setNewAddress(e.target.checked)} />
                Enter New Address
              </label>
              {!newAddress ? (
                <select value={addressId} onChange={(e) => setAddressId(e.target.value)} aria-label="Saved address" className={input}>
                  <option value="">Select saved address…</option>
                  {addresses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {[a.flat_floor, a.building_street, a.pincode].filter(Boolean).join(', ')}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}
          {!useSaved ? (
            <div className="mt-2 grid grid-cols-2 gap-3">
              {!registered ? (
                <p className="col-span-2 text-xs text-muted">
                  Unregistered callers are auto-upserted atomically on submit.
                </p>
              ) : null}
              <label className={label}>
                Full name
                <input value={fullName} onChange={(e) => setFullName(e.target.value)} className={input} />
              </label>
              <label className={label}>
                Flat / floor
                <input value={flatFloor} onChange={(e) => setFlatFloor(e.target.value)} className={input} />
              </label>
              <label className={label}>
                Building / street
                <input value={buildingStreet} onChange={(e) => setBuildingStreet(e.target.value)} className={input} />
              </label>
              <label className={label}>
                Landmark
                <input value={landmark} onChange={(e) => setLandmark(e.target.value)} className={input} />
              </label>
              <label className={label}>
                Pincode
                <input value={pincode} onChange={(e) => setPincode(e.target.value)} inputMode="numeric" maxLength={6} className={input} />
              </label>
              <label className={label}>
                Latitude
                <input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" className={input} />
              </label>
              <label className={label}>
                Longitude
                <input value={lng} onChange={(e) => setLng(e.target.value)} inputMode="decimal" className={input} />
              </label>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="mt-3">
          <legend className="text-xs font-bold">Items</legend>
          {lines.map((l, idx) => (
            <div key={idx} className="mt-1 flex items-center gap-2">
              <select
                aria-label={`Variant ${idx + 1}`}
                value={l.variant_id}
                onChange={(e) => setLine(idx, { variant_id: e.target.value })}
                className={`${input} flex-1`}
              >
                <option value="">Select variant…</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.productName} {v.label} — {formatInr(v.one_time_price_paise)} ({v.one_time_in_stock ? 'In stock' : 'Out of stock'})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                step={1}
                aria-label={`Quantity ${idx + 1}`}
                value={l.quantity}
                onChange={(e) => setLine(idx, { quantity: Math.floor(Number(e.target.value)) })}
                className={`${input} w-20`}
              />
              <button
                type="button"
                onClick={() => setLines((ls) => ls.filter((_, i) => i !== idx))}
                disabled={lines.length === 1}
                className="rounded-md border border-line px-2 py-1 text-xs font-bold disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setLines((ls) => [...ls, { variant_id: '', quantity: 1 }])}
            className="mt-2 rounded-md border border-line px-3 py-1 text-xs font-bold"
          >
            Add item
          </button>
        </fieldset>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className={label}>
            Handover
            <select value={handover} onChange={(e) => setHandover(e.target.value as 'DOORSTEP_DROP' | 'HAND_TO_HAND')} className={input}>
              <option value="DOORSTEP_DROP">DOORSTEP_DROP</option>
              <option value="HAND_TO_HAND">HAND_TO_HAND</option>
            </select>
          </label>
          {isSuper ? (
            <>
              <label className={label}>
                Payment mode
                <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as 'COD' | 'PAID_OFFLINE')} className={input}>
                  <option value="COD">COD</option>
                  <option value="PAID_OFFLINE">PAID_OFFLINE</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" name="waive_delivery_fee" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
                Waive delivery fee (₹0 override)
              </label>
            </>
          ) : (
            <p role="note" className="text-sm font-semibold">
              Operations Staff: COD with standard delivery fee only
            </p>
          )}
        </div>

        {error ? (
          <p role="alert" className="mt-3 rounded-md bg-locked p-3 text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-2 text-sm font-bold">
            Close
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSubmit || submitting}
            className="rounded-md bg-forest px-3 py-2 text-sm font-bold text-white disabled:bg-disabled"
          >
            {submitting ? 'Creating…' : 'Create Order'}
          </button>
        </div>
      </div>
    </div>
  );
}
