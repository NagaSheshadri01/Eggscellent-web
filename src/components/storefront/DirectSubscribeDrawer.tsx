'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  CheckoutConsentGate,
  DEFAULT_DOORSTEP_NOTICE,
  DoorstepRejectionDisclosure,
} from '@/components/storefront/CheckoutClient';
import { formatInr } from '@/shared/utils/money';

export type Frequency = 'DAILY' | 'ALTERNATE_DAYS' | 'CUSTOM_WEEKDAYS';
export type HandoverMode = 'DOORSTEP_DROP' | 'HAND_TO_HAND';

export interface DrawerVariant {
  id: string;
  label: string;
  mrp_paise: number;
  subscription_price_paise: number;
}

export interface DrawerAddress {
  id: string;
  tag: string;
  recipient_name: string;
  flat_floor: string;
  building_street: string;
  pincode: string;
  is_serviceable: boolean;
}

export interface DrawerMe {
  authenticated: boolean;
  user?: { role?: string; terms_accepted_at: string | null; deletion_requested_at: string | null };
}

export interface DrawerSubscriptionsInfo {
  active_count: number;
  unmaterialized_addon_count: number;
  canonical_address_id: string | null;
  min_start_date_ist: string;
  morning_cutoff_ist: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const FREQUENCIES: ReadonlyArray<readonly [Frequency, string]> = [
  ['DAILY', 'Daily'],
  ['ALTERNATE_DAYS', 'Alternate days'],
  ['CUSTOM_WEEKDAYS', 'Custom weekdays'],
];
const HANDOVERS: ReadonlyArray<readonly [HandoverMode, string]> = [
  ['DOORSTEP_DROP', 'Leave at my doorstep'],
  ['HAND_TO_HAND', 'Hand over to me'],
];

const PRIMARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[16px] border border-line bg-white px-3 text-sm font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const CARD = 'rounded-[16px] border border-line bg-white p-4';

export interface DirectSubscribeFormViewProps {
  productName: string;
  variant: DrawerVariant;
  doorstepNotice?: string;
  addresses?: DrawerAddress[];
  lockedAddressId?: string | null;
  addressId?: string;
  onAddressChange?: (id: string) => void;
  frequency?: Frequency;
  onFrequencyChange?: (f: Frequency) => void;
  weekdays?: number[];
  onToggleWeekday?: (d: number) => void;
  quantity?: number;
  onQuantityChange?: (q: number) => void;
  handover?: HandoverMode;
  onHandoverChange?: (h: HandoverMode) => void;
  startDate?: string;
  minStartDate?: string;
  cutoff?: string;
  onStartDateChange?: (d: string) => void;
  needsConsent?: boolean;
  termsChecked?: boolean;
  onTermsChange?: (v: boolean) => void;
  marketingOptIn?: boolean;
  onMarketingChange?: (v: boolean) => void;
  alert?: { text: string; subscriptionsLink?: boolean } | null;
  submitting?: boolean;
  canSubmit?: boolean;
  deletionPending?: boolean;
  onSubmit?: () => void;
}

export function DirectSubscribeFormView({
  productName,
  variant,
  doorstepNotice,
  addresses = [],
  lockedAddressId = null,
  addressId = '',
  onAddressChange = () => undefined,
  frequency = 'DAILY',
  onFrequencyChange = () => undefined,
  weekdays = [],
  onToggleWeekday = () => undefined,
  quantity = 1,
  onQuantityChange = () => undefined,
  handover = 'DOORSTEP_DROP',
  onHandoverChange = () => undefined,
  startDate = '',
  minStartDate,
  cutoff,
  onStartDateChange = () => undefined,
  needsConsent = false,
  termsChecked = false,
  onTermsChange,
  marketingOptIn = false,
  onMarketingChange,
  alert = null,
  submitting = false,
  canSubmit = true,
  deletionPending = false,
  onSubmit = () => undefined,
}: DirectSubscribeFormViewProps) {
  const locked = lockedAddressId !== null;
  return (
    <div className="flex flex-col gap-4" data-testid="direct-subscribe-form">
      <div className={CARD}>
        <p className="font-display text-base font-extrabold text-forest">{productName}</p>
        <p className="text-sm text-muted">{variant.label}</p>
        <p className="mt-1 text-sm text-forest">
          MRP (incl. of all taxes): <span className="font-semibold">{formatInr(variant.mrp_paise)}</span>
        </p>
        <p className="text-sm text-forest">
          Morning Subscription Price:{' '}
          <span className="text-lg font-extrabold">{formatInr(variant.subscription_price_paise)}</span>
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold text-forest">Frequency</legend>
        {FREQUENCIES.map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-forest">
            <input
              type="radio"
              name="frequency"
              className="h-5 w-5 accent-forest"
              checked={frequency === value}
              onChange={() => onFrequencyChange(value)}
            />
            {label}
          </label>
        ))}
        {frequency === 'CUSTOM_WEEKDAYS' ? (
          <div role="group" aria-label="Weekdays" className="flex flex-wrap gap-2">
            {WEEKDAYS.map((name, idx) => {
              const on = weekdays.includes(idx);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onToggleWeekday(idx)}
                  className={`min-h-11 min-w-11 rounded-[16px] border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${
                    on ? 'border-forest bg-pale-green text-forest' : 'border-line bg-white text-forest'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        ) : null}
      </fieldset>

      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-forest">Quantity</span>
        <div className="inline-flex items-center gap-1 rounded-[19px] border border-forest bg-white">
          <button
            type="button"
            aria-label="Decrease quantity"
            disabled={quantity <= 1}
            onClick={() => onQuantityChange(Math.max(1, quantity - 1))}
            className="min-h-11 min-w-11 text-lg font-bold text-forest disabled:text-disabled"
          >
            -
          </button>
          <span aria-live="polite" className="min-w-8 text-center font-bold text-forest">
            {quantity}
          </span>
          <button
            type="button"
            aria-label="Increase quantity"
            disabled={quantity >= 50}
            onClick={() => onQuantityChange(Math.min(50, quantity + 1))}
            className="min-h-11 min-w-11 text-lg font-bold text-forest disabled:text-disabled"
          >
            +
          </button>
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold text-forest">Handover</legend>
        {HANDOVERS.map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-forest">
            <input
              type="radio"
              name="handover"
              className="h-5 w-5 accent-forest"
              checked={handover === value}
              onChange={() => onHandoverChange(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <label className="flex flex-col gap-1 text-sm text-forest">
        Start date
        <input
          type="date"
          className="min-h-11 rounded-[16px] border border-line bg-white px-3"
          value={startDate}
          min={minStartDate}
          onChange={(e) => onStartDateChange(e.target.value)}
        />
        {cutoff ? (
          <span className="text-xs text-muted">Orders for the next morning close at {cutoff} IST.</span>
        ) : null}
      </label>

      <section className={`${CARD} flex flex-col gap-2`} aria-label="Delivery address">
        <h3 className="font-display text-base font-extrabold text-forest">Delivery address</h3>
        {locked ? (
          <p className="text-xs text-muted">
            Your morning deliveries use one address. Change it from <Link href="/subscriptions" className="underline">My Subscriptions</Link>.
          </p>
        ) : null}
        {addresses.length === 0 ? (
          <p className="text-sm text-muted">
            Add a delivery address to continue. <Link href="/addresses" className="underline">Manage addresses</Link>
          </p>
        ) : (
          addresses.map((a) => {
            const disabled = !a.is_serviceable || (locked && a.id !== lockedAddressId);
            return (
              <label
                key={a.id}
                className={`flex min-h-11 items-start gap-3 rounded-[12px] border p-3 text-sm ${
                  addressId === a.id ? 'border-forest bg-pale-green' : 'border-line'
                } ${disabled ? 'opacity-60' : ''}`}
              >
                <input
                  type="radio"
                  name="address"
                  className="mt-1 h-5 w-5 accent-forest"
                  checked={addressId === a.id}
                  disabled={disabled}
                  onChange={() => onAddressChange(a.id)}
                />
                <span className="text-forest">
                  <strong>{a.tag}</strong> · {a.recipient_name}
                  <br />
                  {a.flat_floor}, {a.building_street} – {a.pincode}
                  {!a.is_serviceable ? <em className="ml-1 text-cutoff">Outside delivery area</em> : null}
                </span>
              </label>
            );
          })
        )}
        {!locked ? (
          <Link href="/addresses" className={SECONDARY}>
            Manage / Add Address
          </Link>
        ) : null}
      </section>

      {needsConsent ? (
        <CheckoutConsentGate
          termsChecked={termsChecked}
          {...(onTermsChange ? { onTermsChange } : {})}
          marketingOptIn={marketingOptIn}
          {...(onMarketingChange ? { onMarketingChange } : {})}
        />
      ) : null}

      {deletionPending ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          Your account deletion request is pending, so new subscriptions are paused.
        </p>
      ) : null}

      {alert ? (
        <p role="alert" className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm text-forest">
          {alert.text}{' '}
          {alert.subscriptionsLink ? (
            <Link href="/subscriptions" className="font-semibold underline">
              Go to My Subscriptions
            </Link>
          ) : null}
        </p>
      ) : null}

      <DoorstepRejectionDisclosure notice={doorstepNotice ?? DEFAULT_DOORSTEP_NOTICE} />

      <button type="button" className={`${PRIMARY} w-full`} disabled={!canSubmit || submitting} onClick={onSubmit}>
        {submitting ? 'Starting…' : 'Start Subscription'}
      </button>
    </div>
  );
}

export interface DirectSubscribeDrawerProps {
  open: boolean;
  onClose: () => void;
  productName: string;
  variant: DrawerVariant;
  doorstepNotice?: string;
  termsPolicyVersion?: string;
  onCreated?: () => void;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

function errorText(code: string | undefined, fallback: string | undefined): string {
  switch (code) {
    case 'DUPLICATE_SUBSCRIPTION':
      return 'You already have a subscription for this product.';
    case 'SUBSCRIPTION_ADDRESS_MISMATCH':
      return 'Your morning deliveries use a single address. Use your subscription address or change it first.';
    case 'CUTOFF_PASSED':
      return 'The morning cutoff has passed for that start date. Pick a later date.';
    case 'OUT_OF_STOCK':
      return 'This pack is currently out of stock for subscriptions.';
    case 'OUT_OF_SERVICE_AREA':
      return 'This address is outside our delivery area. Choose another address.';
    case 'ACCOUNT_DELETION_PENDING':
      return 'Your account deletion request is pending. Cancel it to start a subscription.';
    default:
      return fallback ?? 'Something went wrong. Please try again.';
  }
}

export function DirectSubscribeDrawer({
  open,
  onClose,
  productName,
  variant,
  doorstepNotice,
  termsPolicyVersion = 'v1',
  onCreated,
}: DirectSubscribeDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [me, setMe] = useState<DrawerMe | null>(null);
  const [addresses, setAddresses] = useState<DrawerAddress[]>([]);
  const [info, setInfo] = useState<DrawerSubscriptionsInfo | null>(null);

  const [frequency, setFrequency] = useState<Frequency>('DAILY');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [handover, setHandover] = useState<HandoverMode>('DOORSTEP_DROP');
  const [startDate, setStartDate] = useState('');
  const [addressId, setAddressId] = useState('');
  const [termsChecked, setTermsChecked] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [alert, setAlert] = useState<{ text: string; subscriptionsLink?: boolean } | null>(null);
  const [created, setCreated] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const [meRes, addrRes, subRes] = await Promise.all([
          fetch('/api/me', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/addresses', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/subscriptions', { cache: 'no-store', credentials: 'same-origin', signal }),
        ]);
        const meBody = (await readJson(meRes)) as DrawerMe | null;
        setMe(meBody);
        if (!meBody?.authenticated || meBody.user?.role !== 'CUSTOMER') return;
        if (!addrRes.ok || !subRes.ok) {
          setLoadError('Could not load your details. Check your connection and try again.');
          return;
        }
        const addrBody = (await readJson(addrRes)) as { addresses?: DrawerAddress[] } | null;
        const subBody = (await readJson(subRes)) as {
          subscriptions?: Array<{ status: string }>;
          canonical_address?: { id: string } | null;
          unmaterialized_addon_count?: number;
          min_start_date_ist: string;
          morning_cutoff_ist: string;
        } | null;
        const list = addrBody?.addresses ?? [];
        setAddresses(list);
        const activeCount = (subBody?.subscriptions ?? []).filter(
          (s) => s.status === 'ACTIVE' || s.status === 'PAUSED',
        ).length;
        const parsed: DrawerSubscriptionsInfo = {
          active_count: activeCount,
          unmaterialized_addon_count: subBody?.unmaterialized_addon_count ?? 0,
          canonical_address_id: subBody?.canonical_address?.id ?? null,
          min_start_date_ist: subBody?.min_start_date_ist ?? '',
          morning_cutoff_ist: subBody?.morning_cutoff_ist ?? '',
        };
        setInfo(parsed);
        setStartDate(parsed.min_start_date_ist);
        const hasCommitments = parsed.active_count > 0 || parsed.unmaterialized_addon_count > 0;
        const preferred =
          hasCommitments && parsed.canonical_address_id
            ? parsed.canonical_address_id
            : (list.find((a) => a.is_serviceable) ?? list[0])?.id ?? '';
        setAddressId(preferred);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError('Could not load your details. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open]);

  if (!open) return null;

  const isCustomer = me?.authenticated === true && me.user?.role === 'CUSTOMER';
  const hasCommitments = info ? info.active_count > 0 || info.unmaterialized_addon_count > 0 : false;
  const lockedAddressId = hasCommitments && info?.canonical_address_id ? info.canonical_address_id : null;
  const needsConsent = me?.user?.terms_accepted_at === null;
  const deletionPending = Boolean(me?.user?.deletion_requested_at);
  const selectedAddress = addresses.find((a) => a.id === addressId);
  const canSubmit =
    !deletionPending &&
    Boolean(startDate) &&
    Boolean(selectedAddress?.is_serviceable) &&
    !(frequency === 'CUSTOM_WEEKDAYS' && weekdays.length === 0) &&
    !(needsConsent && !termsChecked);

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setAlert(null);
    try {
      if (needsConsent) {
        const consentRes = await fetch('/api/me', {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accept_terms: { policy_version: termsPolicyVersion },
            marketing_whatsapp_opt_in: marketingOptIn,
          }),
        });
        if (!consentRes.ok) {
          const err = ((await readJson(consentRes)) as ApiErrorBody | null)?.error;
          setAlert({ text: err?.message ?? 'Could not save your consent. Please try again.' });
          return;
        }
        setMe((prev) =>
          prev?.user ? { ...prev, user: { ...prev.user, terms_accepted_at: new Date().toISOString() } } : prev,
        );
      }
      const res = await fetch('/api/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          variant_id: variant.id,
          frequency,
          ...(frequency === 'CUSTOM_WEEKDAYS' ? { weekdays_mask: [...weekdays].sort((a, b) => a - b) } : {}),
          quantity,
          handover_mode: handover,
          start_date: startDate,
          address_id: addressId,
        }),
      });
      const body = await readJson(res);
      if (res.status === 201) {
        setCreated(true);
        onCreated?.();
        return;
      }
      const err = (body as ApiErrorBody | null)?.error;
      if (err?.code === 'ACCOUNT_DELETION_PENDING') {
        setMe((prev) =>
          prev?.user ? { ...prev, user: { ...prev.user, deletion_requested_at: new Date().toISOString() } } : prev,
        );
      }
      setAlert({
        text: errorText(err?.code, err?.message),
        subscriptionsLink: err?.code === 'DUPLICATE_SUBSCRIPTION' || err?.code === 'SUBSCRIPTION_ADDRESS_MISMATCH',
      });
    } catch {
      setAlert({ text: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  let content;
  if (created) {
    content = (
      <div className={`${CARD} flex flex-col gap-3`} data-testid="subscribe-confirmation">
        <h3 className="font-display text-xl font-extrabold text-forest">Subscription started</h3>
        <p className="text-sm text-forest">
          {productName} · {variant.label} will be delivered each morning from {startDate}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/subscriptions" className={PRIMARY}>
            My Subscriptions
          </Link>
          <Link href="/subscriptions/calendar" className={SECONDARY}>
            Calendar
          </Link>
        </div>
      </div>
    );
  } else if (loading || me === null) {
    content = <p className="text-sm text-muted">{loadError ?? 'Loading…'}</p>;
  } else if (!me.authenticated) {
    content = (
      <div className={`${CARD} flex flex-col gap-3`}>
        <p className="text-sm text-forest">Please sign in to start a morning subscription.</p>
        <Link href="/login" className={PRIMARY}>
          Sign In
        </Link>
      </div>
    );
  } else if (!isCustomer) {
    content = (
      <p className={`${CARD} text-sm text-muted`}>Subscriptions are available to customer accounts only.</p>
    );
  } else if (loadError) {
    content = (
      <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
        {loadError}
      </p>
    );
  } else {
    content = (
      <DirectSubscribeFormView
        productName={productName}
        variant={variant}
        {...(doorstepNotice ? { doorstepNotice } : {})}
        addresses={addresses}
        lockedAddressId={lockedAddressId}
        addressId={addressId}
        onAddressChange={setAddressId}
        frequency={frequency}
        onFrequencyChange={setFrequency}
        weekdays={weekdays}
        onToggleWeekday={(d) =>
          setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
        }
        quantity={quantity}
        onQuantityChange={setQuantity}
        handover={handover}
        onHandoverChange={setHandover}
        startDate={startDate}
        {...(info?.min_start_date_ist ? { minStartDate: info.min_start_date_ist } : {})}
        {...(info?.morning_cutoff_ist ? { cutoff: info.morning_cutoff_ist } : {})}
        onStartDateChange={setStartDate}
        needsConsent={needsConsent}
        termsChecked={termsChecked}
        onTermsChange={setTermsChecked}
        marketingOptIn={marketingOptIn}
        onMarketingChange={setMarketingOptIn}
        alert={alert}
        submitting={submitting}
        canSubmit={canSubmit}
        deletionPending={deletionPending}
        onSubmit={() => void submit()}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Start a morning subscription"
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
    >
      <div className="flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto bg-cream p-4 shadow-[0_8px_20px_rgba(10,54,34,0.14)]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl font-extrabold text-forest">Morning subscription</h2>
          <button type="button" aria-label="Close" onClick={onClose} className={SECONDARY}>
            ✕
          </button>
        </div>
        {content}
      </div>
    </div>
  );
}
