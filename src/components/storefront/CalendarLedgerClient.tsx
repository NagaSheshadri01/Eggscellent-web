'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { WalletSufficiencyBanner } from '@/components/storefront/SubscriptionsClient';
import type { FlatAddress, WalletSufficiencyView } from '@/components/storefront/SubscriptionsClient';
import { formatInr } from '@/shared/utils/money';
import { formatIstTime } from '@/shared/utils/istTime';

/* ------------------------------------------------------------------ types */

export interface CatalogVariantLike {
  id: string;
  label: string;
  subscription_price_paise: number;
  allow_subscription: boolean;
  subscription_in_stock: boolean;
  is_archived?: boolean;
}

export interface CatalogProductLike {
  name: string;
  is_archived?: boolean;
  variants: CatalogVariantLike[];
}

export interface AddonOption {
  variant_id: string;
  product_name: string;
  label: string;
  subscription_price_paise: number;
}

export interface LedgerItemView {
  kind: 'SUBSCRIPTION' | 'ONE_TIME_ADDON';
  subscription_id: string | null;
  override_id: string | null;
  variant_id: string;
  product_name: string | null;
  variant_label: string | null;
  quantity: number;
  base_quantity: number;
  is_skipped: boolean;
  pricing_tier: 'ONE_TIME' | 'SUBSCRIPTION';
  unit_price_paise: number;
}

export interface LedgerDayView {
  date: string;
  is_locked: boolean;
  items: LedgerItemView[];
  scheduled_variant_ids: string[];
  quote: unknown;
}

interface LedgerResponse {
  morning_cutoff_ist: string;
  today_ist: string;
  is_past_cutoff: boolean;
  d1_locked: boolean;
  canonical_address: FlatAddress | null;
  wallet_sufficiency: WalletSufficiencyView;
  days: LedgerDayView[];
}

export interface LedgerMutation {
  delivery_date: string;
  override_type: 'SKIP' | 'QTY_CHANGE' | 'ONE_TIME_ADDON';
  subscription_id?: string;
  variant_id?: string;
  quantity?: number;
}

/* ---------------------------------------------------------------- helpers */

const MIN_QTY = 1;
const MAX_QTY = 50;

export function filterEligibleAddonVariants(
  catalogProducts: readonly CatalogProductLike[],
  scheduledVariantIds: readonly string[],
): AddonOption[] {
  const scheduled = new Set(scheduledVariantIds);
  const out: AddonOption[] = [];
  for (const product of catalogProducts) {
    if (product.is_archived === true) continue;
    for (const v of product.variants) {
      if (v.is_archived === true) continue;
      if (v.allow_subscription !== true || v.subscription_in_stock !== true) continue;
      if (scheduled.has(v.id)) continue;
      out.push({
        variant_id: v.id,
        product_name: product.name,
        label: v.label,
        subscription_price_paise: v.subscription_price_paise,
      });
    }
  }
  return out;
}

export interface CutoffCountdown {
  hours: number;
  minutes: number;
  seconds: number;
  isPastCutoff: boolean;
  formattedLabel: string;
  cutoffDisplayLabel: string;
}

function toSeconds(hhmmss: string): number {
  const [h = '0', m = '0', s = '0'] = hhmmss.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

function cutoffLabel(hhmmss: string): string {
  const [h = '0', m = '0'] = hhmmss.split(':');
  const hour = Number(h);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${m.padStart(2, '0')} ${suffix} IST`;
}

export function computeIstCutoffCountdown(morningCutoffIst: string, now: Date = new Date()): CutoffCountdown {
  const remaining = toSeconds(morningCutoffIst) - toSeconds(formatIstTime(now));
  const cutoffDisplayLabel = cutoffLabel(morningCutoffIst);
  if (remaining <= 0) {
    return {
      hours: 0,
      minutes: 0,
      seconds: 0,
      isPastCutoff: true,
      formattedLabel: "Tomorrow's delivery is locked — edits apply from D+2 onward",
      cutoffDisplayLabel,
    };
  }
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    hours,
    minutes,
    seconds,
    isPastCutoff: false,
    formattedLabel: `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s left to edit tomorrow's delivery`,
    cutoffDisplayLabel,
  };
}

const PRIMARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[16px] border border-line bg-white px-3 text-sm font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const CARD = 'rounded-[16px] border border-line bg-white p-4';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDayLabel(dateIst: string): string {
  const d = new Date(`${dateIst}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateIst;
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

interface QuoteView {
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_amount_paise: number;
  mov_waived: boolean;
}

function parseQuote(quote: unknown): QuoteView | null {
  if (!quote || typeof quote !== 'object' || Array.isArray(quote)) return null;
  const q = quote as Record<string, unknown>;
  if (
    typeof q.subtotal_paise !== 'number' ||
    typeof q.delivery_fee_paise !== 'number' ||
    typeof q.total_amount_paise !== 'number'
  ) {
    return null;
  }
  return {
    subtotal_paise: q.subtotal_paise,
    delivery_fee_paise: q.delivery_fee_paise,
    total_amount_paise: q.total_amount_paise,
    mov_waived: q.mov_waived === true,
  };
}

/* ------------------------------------------------------------ subcomponents */

export function CutoffCountdownBanner({
  morningCutoffIst,
  now = null,
}: {
  morningCutoffIst: string;
  now?: Date | null;
}) {
  const countdown = computeIstCutoffCountdown(morningCutoffIst, now ?? new Date(0));
  const past = now !== null && countdown.isPastCutoff;
  return (
    <section
      aria-label="Daily cutoff"
      data-testid="cutoff-banner"
      className={`${CARD} flex flex-col gap-1 ${past ? 'border-cutoff bg-locked' : ''}`}
    >
      <p className="text-sm text-forest">
        Daily cutoff: <strong>{countdown.cutoffDisplayLabel}</strong> ({morningCutoffIst} IST)
      </p>
      {now === null ? (
        <p className="text-sm text-muted">Changes for tomorrow close at the daily cutoff.</p>
      ) : (
        <p className={`text-sm font-semibold ${past ? 'text-cutoff' : 'text-forest'}`} aria-live="polite">
          {countdown.formattedLabel}
        </p>
      )}
      <Link href="/subscriptions" className="text-sm font-semibold text-forest underline">
        ← Back to My Subscriptions
      </Link>
    </section>
  );
}

export function AddonVariantPicker({
  products,
  scheduledVariantIds,
  disabled = false,
  busy = false,
  onAdd = () => undefined,
}: {
  products: readonly CatalogProductLike[];
  scheduledVariantIds: readonly string[];
  disabled?: boolean;
  busy?: boolean;
  onAdd?: (variantId: string, quantity: number) => void;
}) {
  const options = filterEligibleAddonVariants(products, scheduledVariantIds);
  const [qty, setQty] = useState<Record<string, number>>({});
  if (options.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="addon-empty">
        All eligible products are already scheduled for this date.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="addon-picker">
      {options.map((o) => {
        const q = qty[o.variant_id] ?? 1;
        return (
          <li key={o.variant_id} className="flex flex-col gap-2 rounded-[12px] border border-line bg-cream p-3">
            <p className="text-sm text-forest">
              <strong>{o.product_name}</strong> · {o.label}
              <br />
              <span className="text-muted">{formatInr(o.subscription_price_paise)} each</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <QtyStepper
                value={q}
                disabled={disabled || busy}
                label={o.label}
                onChange={(n) => setQty((prev) => ({ ...prev, [o.variant_id]: n }))}
              />
              <button
                type="button"
                className={PRIMARY}
                disabled={disabled || busy}
                onClick={() => onAdd(o.variant_id, q)}
              >
                Add to Morning Delivery
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function QtyStepper({
  value,
  onChange,
  disabled,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled: boolean;
  label: string;
}) {
  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label={`Quantity for ${label}`}>
      <button
        type="button"
        className={SECONDARY}
        aria-label="Decrease quantity"
        disabled={disabled || value <= MIN_QTY}
        onClick={() => onChange(Math.max(MIN_QTY, value - 1))}
      >
        -
      </button>
      <span className="min-w-8 text-center text-sm font-bold text-forest">{value}</span>
      <button
        type="button"
        className={SECONDARY}
        aria-label="Increase quantity"
        disabled={disabled || value >= MAX_QTY}
        onClick={() => onChange(Math.min(MAX_QTY, value + 1))}
      >
        +
      </button>
    </div>
  );
}

export function CalendarDayCard({
  day,
  products = [],
  busy = false,
  frozen = false,
  addonOpen = false,
  onToggleAddon = () => undefined,
  onMutate = () => undefined,
}: {
  day: LedgerDayView;
  products?: readonly CatalogProductLike[];
  busy?: boolean;
  frozen?: boolean;
  addonOpen?: boolean;
  onToggleAddon?: () => void;
  onMutate?: (m: LedgerMutation) => void;
}) {
  const locked = day.is_locked === true;
  const quote = parseQuote(day.quote);
  const allDisabled = locked || busy;
  return (
    <article
      id={`day-${day.date}`}
      aria-label={formatDayLabel(day.date)}
      data-testid="day-card"
      className={`${CARD} flex flex-col gap-3 ${locked ? 'border-cutoff bg-locked' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-extrabold text-forest">{formatDayLabel(day.date)}</h3>
        {locked ? (
          <span className="rounded-[12px] bg-locked px-2 py-0.5 text-xs font-bold text-cutoff" data-testid="lock-pill">
            Locked after cutoff
          </span>
        ) : null}
      </div>
      {locked ? (
        <p className="text-sm text-cutoff">Tomorrow&apos;s delivery is locked — edits apply from D+2 onward</p>
      ) : null}

      {day.items.length === 0 ? <p className="text-sm text-muted">No deliveries scheduled.</p> : null}
      <ul className="flex flex-col gap-2">
        {day.items.map((item) => {
          const key = `${item.kind}-${item.subscription_id ?? ''}-${item.override_id ?? ''}-${item.variant_id}`;
          const name = `${item.product_name ?? 'Product'}${item.variant_label ? ` · ${item.variant_label}` : ''}`;
          if (item.kind === 'ONE_TIME_ADDON') {
            return (
              <li key={key} className="flex flex-col gap-1 rounded-[12px] border border-line bg-pale-yellow p-3">
                <p className="text-sm font-semibold text-forest">{name}</p>
                <p className="text-sm text-forest">
                  Morning add-on · Qty {item.quantity} · {formatInr(item.unit_price_paise)} each
                </p>
                <span className="self-start rounded-[12px] bg-white px-2 py-0.5 text-xs font-bold text-forest">
                  {item.pricing_tier === 'ONE_TIME' ? 'One-Time Price' : 'Subscription Price'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <QtyStepper
                    value={item.quantity}
                    disabled={allDisabled}
                    label={name}
                    onChange={(n) =>
                      onMutate({
                        delivery_date: day.date,
                        override_type: 'ONE_TIME_ADDON',
                        variant_id: item.variant_id,
                        quantity: n,
                      })
                    }
                  />
                  <button
                    type="button"
                    className={SECONDARY}
                    disabled={allDisabled}
                    onClick={() =>
                      onMutate({
                        delivery_date: day.date,
                        override_type: 'ONE_TIME_ADDON',
                        variant_id: item.variant_id,
                        quantity: 0,
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          }
          if (item.is_skipped) {
            return (
              <li key={key} className="flex flex-col gap-2 rounded-[12px] border border-line bg-skipped p-3">
                <p className="text-sm font-semibold text-muted">{name}</p>
                <span className="self-start rounded-[12px] bg-white px-2 py-0.5 text-xs font-bold text-muted">
                  Skipped
                </span>
                <button
                  type="button"
                  className={`${SECONDARY} self-start`}
                  disabled={allDisabled}
                  onClick={() =>
                    onMutate({
                      delivery_date: day.date,
                      override_type: 'QTY_CHANGE',
                      ...(item.subscription_id ? { subscription_id: item.subscription_id } : {}),
                      quantity: Math.min(MAX_QTY, Math.max(MIN_QTY, item.base_quantity)),
                    })
                  }
                >
                  Restore
                </button>
              </li>
            );
          }
          return (
            <li key={key} className="flex flex-col gap-2 rounded-[12px] border border-line bg-pale-green p-3">
              <p className="text-sm font-semibold text-forest">{name}</p>
              <p className="text-sm text-muted">
                {formatInr(item.unit_price_paise)} each · Subscription Price
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <QtyStepper
                  value={item.quantity}
                  disabled={allDisabled}
                  label={name}
                  onChange={(n) =>
                    onMutate({
                      delivery_date: day.date,
                      override_type: 'QTY_CHANGE',
                      ...(item.subscription_id ? { subscription_id: item.subscription_id } : {}),
                      quantity: n,
                    })
                  }
                />
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={allDisabled}
                  onClick={() =>
                    onMutate({
                      delivery_date: day.date,
                      override_type: 'SKIP',
                      ...(item.subscription_id ? { subscription_id: item.subscription_id } : {}),
                    })
                  }
                >
                  Skip
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {quote ? (
        <dl className="flex flex-col gap-1 text-sm text-forest" data-testid="day-quote">
          <div className="flex justify-between">
            <dt>Subtotal</dt>
            <dd>{formatInr(quote.subtotal_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Delivery fee</dt>
            <dd>{quote.delivery_fee_paise === 0 ? 'Free' : formatInr(quote.delivery_fee_paise)}</dd>
          </div>
          {quote.delivery_fee_paise === 0 ? (
            <p className="text-xs text-muted">Delivery fee waived — minimum order value met.</p>
          ) : null}
          <div className="flex justify-between font-extrabold">
            <dt>Total</dt>
            <dd>{formatInr(quote.total_amount_paise)}</dd>
          </div>
        </dl>
      ) : null}

      {!locked ? (
        <>
          <button
            type="button"
            className={`${SECONDARY} self-start`}
            disabled={busy || frozen}
            aria-expanded={addonOpen}
            onClick={onToggleAddon}
          >
            Add Morning Add-On
          </button>
          {frozen ? (
            <p className="text-xs text-cutoff">Add-ons are disabled while your account deletion is pending.</p>
          ) : null}
          {addonOpen && !frozen ? (
            <AddonVariantPicker
              products={products}
              scheduledVariantIds={day.items.map((i) => i.variant_id)}
              busy={busy}
              onAdd={(variantId, quantity) =>
                onMutate({
                  delivery_date: day.date,
                  override_type: 'ONE_TIME_ADDON',
                  variant_id: variantId,
                  quantity,
                })
              }
            />
          ) : null}
        </>
      ) : null}
    </article>
  );
}

/* ------------------------------------------------------------- main client */

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

const ERROR_COPY: Record<string, string> = {
  CUTOFF_PASSED: "Tomorrow's delivery is now locked. Changes apply from D+2 onward.",
  ADDON_VARIANT_ALREADY_SCHEDULED:
    'That product is already part of your delivery on this date. Change its quantity instead.',
  OUT_OF_STOCK: 'That product is currently unavailable for subscription.',
  ACCOUNT_DELETION_PENDING: 'Cancel your account deletion request before changing deliveries.',
};

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

export function CalendarLedgerClient() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [products, setProducts] = useState<CatalogProductLike[]>([]);
  const [frozen, setFrozen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openAddonDate, setOpenAddonDate] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const [ledgerRes, catalogRes, meRes] = await Promise.all([
          fetch('/api/subscriptions/ledger?days=14', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/catalog', { signal }),
          fetch('/api/me', { cache: 'no-store', credentials: 'same-origin', signal }),
        ]);
        if (!ledgerRes.ok) {
          setLoadError('Could not load your delivery calendar. Check your connection and try again.');
          return;
        }
        setLedger((await readJson(ledgerRes)) as LedgerResponse | null);
        if (catalogRes.ok) {
          const body = (await readJson(catalogRes)) as { products?: CatalogProductLike[] } | null;
          setProducts(body?.products ?? []);
        }
        if (meRes.ok) {
          const body = (await readJson(meRes)) as {
            user?: { deletion_requested_at?: string | null };
            deletion_requested_at?: string | null;
          } | null;
          const requested = body?.user?.deletion_requested_at ?? body?.deletion_requested_at ?? null;
          setFrozen(requested !== null);
        }
        setLoadError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError('Could not load your delivery calendar. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  async function mutate(m: LedgerMutation) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/subscriptions/ledger', {
        method: 'PUT',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(m),
      });
      if (res.ok) {
        if (m.override_type === 'ONE_TIME_ADDON') setOpenAddonDate(null);
        setReloadKey((k) => k + 1);
        return;
      }
      const err = ((await readJson(res)) as ApiErrorBody | null)?.error;
      const code = err?.code ?? '';
      setNotice(ERROR_COPY[code] ?? err?.message ?? 'Could not update the calendar. Please try again.');
      if (code === 'CUTOFF_PASSED') setReloadKey((k) => k + 1);
      if (code === 'ACCOUNT_DELETION_PENDING') setFrozen(true);
    } catch {
      setNotice('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading your delivery calendar…</p>;
  if (loadError || !ledger) {
    return (
      <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
        {loadError ?? 'Could not load your delivery calendar.'}
      </p>
    );
  }

  const address = ledger.canonical_address;
  const hasDeliveries = ledger.days.some((d) => d.items.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-extrabold text-forest">Delivery Calendar</h1>
        <p className="text-sm text-muted">Morning delivery 6:00–8:00 AM · skip, change quantity, or add extras.</p>
      </div>

      <CutoffCountdownBanner morningCutoffIst={ledger.morning_cutoff_ist} now={now} />

      {frozen ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          Your account deletion request is pending, so morning add-ons are frozen.
        </p>
      ) : null}
      {notice ? (
        <p role="alert" className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm text-forest">
          {notice}
        </p>
      ) : null}

      <WalletSufficiencyBanner sufficiency={ledger.wallet_sufficiency} />

      <section className={`${CARD} flex flex-col gap-1`} aria-label="Morning delivery address" data-testid="calendar-flat">
        {address ? (
          <p className="text-sm text-forest">
            <strong>{address.tag}</strong> · {address.flat_floor}, {address.building_street} – {address.pincode}
          </p>
        ) : (
          <p className="text-sm text-muted">No morning delivery address yet.</p>
        )}
        {!address || address.is_serviceable === false ? (
          <p role="alert" className="rounded-[12px] border border-cutoff bg-locked p-2 text-sm text-cutoff">
            Your morning delivery address is missing or outside our delivery area.{' '}
            <Link href="/subscriptions" className="font-semibold underline">
              Fix it in My Subscriptions
            </Link>
          </p>
        ) : null}
      </section>

      {!hasDeliveries ? (
        <div className={`${CARD} flex flex-col gap-3`} data-testid="calendar-empty">
          <p className="text-sm text-forest">You have no scheduled morning deliveries or active subscriptions yet.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/subscriptions" className={SECONDARY}>
              My Subscriptions
            </Link>
            <Link href="/" className={PRIMARY}>
              Browse eggs
            </Link>
          </div>
        </div>
      ) : null}

      <nav aria-label="Dates" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {ledger.days.map((d) => (
          <a
            key={d.date}
            href={`#day-${d.date}`}
            className={`inline-flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-[16px] border px-3 text-xs font-semibold ${
              d.is_locked
                ? 'border-cutoff bg-locked text-cutoff'
                : d.items.length > 0
                  ? 'border-line bg-pale-green text-forest'
                  : 'border-line bg-white text-muted'
            }`}
          >
            {formatDayLabel(d.date)}
          </a>
        ))}
      </nav>

      {ledger.days.map((day) => (
        <CalendarDayCard
          key={day.date}
          day={day}
          products={products}
          busy={busy}
          frozen={frozen}
          addonOpen={openAddonDate === day.date}
          onToggleAddon={() => setOpenAddonDate((cur) => (cur === day.date ? null : day.date))}
          onMutate={(m) => void mutate(m)}
        />
      ))}
    </div>
  );
}
