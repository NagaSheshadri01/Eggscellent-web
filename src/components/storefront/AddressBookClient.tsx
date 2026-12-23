'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Database } from '@/shared/types/database.types';

const AddressPinPicker = dynamic(() => import('@/components/map/AddressPinPicker'), {
  ssr: false,
  loading: () => <div className="h-56 animate-pulse rounded-[16px] bg-pale-green" />,
});

type AddressRow = Database['public']['Tables']['addresses']['Row'];

interface FormState {
  id: string | null;
  tag: string;
  recipient_name: string;
  flat_floor: string;
  building_street: string;
  landmark: string;
  pincode: string;
  is_default: boolean;
  position: { lat: number; lng: number } | null;
}

const EMPTY_FORM: FormState = {
  id: null,
  tag: 'Home',
  recipient_name: '',
  flat_floor: '',
  building_street: '',
  landmark: '',
  pincode: '',
  is_default: false,
  position: null,
};
const PRESET_TAGS = ['Home', 'Parents', 'Office'];
const MAX_ADDRESSES = 5;

const PRIMARY_BUTTON =
  'min-h-11 rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY_BUTTON =
  'min-h-9 rounded-[16px] border border-line bg-white px-3 text-xs font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const INPUT =
  'min-h-11 w-full rounded-[16px] border border-line bg-white px-3 text-sm text-forest focus:shadow-[0_0_0_3px_rgba(10,54,34,0.08)]';

interface ApiError {
  error?: { code?: string; message?: string };
}

function messageFor(code: string | undefined, fallback: string | undefined): string {
  switch (code) {
    case 'OUT_OF_SERVICE_AREA':
      return 'This pin is outside our current Alwal and Kompally service coverage. Move the pin closer to your doorstep.';
    case 'ADDRESS_IN_USE_BY_SUBSCRIPTION':
      return 'This is your morning subscription flat. Pause or cancel your subscription and any add-ons before deleting it.';
    case 'ADDRESS_LIMIT_REACHED':
      return `You can save up to ${MAX_ADDRESSES} addresses. Delete one to add another.`;
    default:
      return fallback ?? 'Something went wrong. Please try again.';
  }
}

export function AddressBookClient() {
  const [addresses, setAddresses] = useState<AddressRow[]>([]);
  const [subscriptionAddressId, setSubscriptionAddressId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/addresses', { credentials: 'same-origin' });
      if (res.status === 401) {
        setUnauthenticated(true);
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(messageFor((body as ApiError | null)?.error?.code, (body as ApiError | null)?.error?.message));
        return;
      }
      const data = body as { addresses: AddressRow[]; subscription_address_id: string | null };
      setAddresses(data.addresses);
      setSubscriptionAddressId(data.subscription_address_id);
    } catch {
      setNotice('Could not load your addresses. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(url: string, method: string, payload?: unknown): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      if (res.status === 401) {
        setUnauthenticated(true);
        return false;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as ApiError | null;
        setNotice(messageFor(body?.error?.code, body?.error?.message));
        return false;
      }
      await load();
      return true;
    } catch {
      setNotice('Network error. Please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || busy) return;
    if (!form.position) {
      setNotice('Place the pin on your doorstep (or use GPS) before saving.');
      return;
    }
    const payload = {
      tag: form.tag.trim(),
      recipient_name: form.recipient_name,
      flat_floor: form.flat_floor,
      building_street: form.building_street,
      landmark: form.landmark.trim() === '' ? null : form.landmark,
      pincode: form.pincode,
      lat: form.position.lat,
      lng: form.position.lng,
      is_default: form.is_default,
    };
    const ok = form.id
      ? await call(`/api/addresses/${form.id}`, 'PATCH', payload)
      : await call('/api/addresses', 'POST', payload);
    if (ok) setForm(null);
  }

  async function remove(address: AddressRow) {
    if (!window.confirm(`Delete "${address.tag}"? Past orders keep their delivery details.`)) return;
    await call(`/api/addresses/${address.id}`, 'DELETE');
  }

  function edit(address: AddressRow) {
    setNotice(null);
    setForm({
      id: address.id,
      tag: address.tag,
      recipient_name: address.recipient_name,
      flat_floor: address.flat_floor,
      building_street: address.building_street,
      landmark: address.landmark ?? '',
      pincode: address.pincode,
      is_default: address.is_default,
      position: { lat: address.lat, lng: address.lng },
    });
  }

  if (unauthenticated) {
    return (
      <div className="rounded-[16px] border border-line bg-white p-4 text-sm text-forest">
        <p className="mb-3">Sign in to manage your delivery addresses.</p>
        <Link href="/login" className={`${PRIMARY_BUTTON} inline-flex items-center`}>
          Sign In
        </Link>
      </div>
    );
  }

  const atLimit = addresses.length >= MAX_ADDRESSES;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-[family-name:var(--font-jakarta)] text-2xl font-extrabold text-forest">My addresses</h1>
          <p className="text-xs text-muted">
            {addresses.length} / {MAX_ADDRESSES} saved
          </p>
        </div>
        <button
          type="button"
          className={PRIMARY_BUTTON}
          disabled={atLimit || busy || form !== null}
          onClick={() => {
            setNotice(null);
            setForm({ ...EMPTY_FORM, is_default: addresses.length === 0 });
          }}
        >
          Add address
        </button>
      </div>

      {atLimit ? <p className="text-xs text-muted">You have reached the {MAX_ADDRESSES}-address limit.</p> : null}
      {notice ? (
        <p role="alert" className="rounded-[12px] bg-locked px-3 py-2 text-sm text-cutoff">
          {notice}
        </p>
      ) : null}

      {form ? (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-[16px] border border-line bg-white p-4">
          <h2 className="text-base font-bold text-forest">{form.id ? 'Edit address' : 'New address'}</h2>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-semibold text-muted">Label</legend>
            <div className="flex flex-wrap gap-2">
              {PRESET_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={form.tag === tag}
                  onClick={() => set('tag', tag)}
                  className={`min-h-9 rounded-[16px] border px-3 text-xs font-semibold ${
                    form.tag === tag ? 'border-forest bg-forest text-white' : 'border-line bg-white text-forest'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
            <input
              aria-label="Custom label"
              className={INPUT}
              maxLength={40}
              required
              value={form.tag}
              onChange={(e) => set('tag', e.target.value)}
            />
          </fieldset>
          <input aria-label="Recipient name" placeholder="Recipient name" className={INPUT} maxLength={100} required value={form.recipient_name} onChange={(e) => set('recipient_name', e.target.value)} />
          <input aria-label="Flat / floor" placeholder="Flat / floor" className={INPUT} maxLength={120} required value={form.flat_floor} onChange={(e) => set('flat_floor', e.target.value)} />
          <input aria-label="Building / street" placeholder="Building / street" className={INPUT} maxLength={200} required value={form.building_street} onChange={(e) => set('building_street', e.target.value)} />
          <input aria-label="Landmark (optional)" placeholder="Landmark (optional)" className={INPUT} maxLength={160} value={form.landmark} onChange={(e) => set('landmark', e.target.value)} />
          <input aria-label="Pincode" placeholder="Pincode" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} className={INPUT} required value={form.pincode} onChange={(e) => set('pincode', e.target.value.replace(/\D/g, ''))} />
          <label className="flex items-center gap-2 text-sm text-forest">
            <input type="checkbox" checked={form.is_default} onChange={(e) => set('is_default', e.target.checked)} />
            Make this my default address
          </label>
          <AddressPinPicker value={form.position} onChange={(position) => set('position', position)} />
          <div className="flex gap-2">
            <button type="submit" className={`${PRIMARY_BUTTON} flex-1`} disabled={busy}>
              {busy ? 'Saving…' : 'Save address'}
            </button>
            <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <div className="h-24 animate-pulse rounded-[16px] bg-pale-green" />
      ) : addresses.length === 0 && !form ? (
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          No saved addresses yet. Add one to start ordering.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {addresses.map((address) => (
            <li key={address.id} className="flex flex-col gap-2 rounded-[16px] border border-line bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-forest">{address.tag}</span>
                {address.is_default ? <Badge tone="green">Default</Badge> : null}
                {subscriptionAddressId === address.id ? <Badge tone="gold">Morning Subscription Flat</Badge> : null}
                {address.is_serviceable === false ? <Badge tone="orange">Out of Service Area</Badge> : null}
              </div>
              <p className="text-sm text-forest">
                {address.recipient_name} · {address.flat_floor}, {address.building_street}
                {address.landmark ? `, near ${address.landmark}` : ''} — {address.pincode}
              </p>
              <p className="text-xs text-muted">{Number(address.distance_km).toFixed(1)} km from our hub</p>
              <div className="flex flex-wrap gap-2">
                {!address.is_default ? (
                  <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => call(`/api/addresses/${address.id}`, 'PATCH', { is_default: true })}>
                    Set Default
                  </button>
                ) : null}
                <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => edit(address)}>
                  Edit
                </button>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => remove(address)}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Badge({ tone, children }: { tone: 'green' | 'gold' | 'orange'; children: string }) {
  const classes = {
    green: 'bg-pale-green text-forest',
    gold: 'bg-pale-yellow text-forest',
    orange: 'bg-locked text-cutoff',
  }[tone];
  return <span className={`rounded-[16px] px-2 py-0.5 text-[11px] font-semibold ${classes}`}>{children}</span>;
}
