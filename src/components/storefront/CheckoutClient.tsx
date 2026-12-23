'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCart } from '@/components/storefront/CartProvider';
import { addIstDays } from '@/shared/utils/istTime';
import { formatInr } from '@/shared/utils/money';

export const DEFAULT_DOORSTEP_NOTICE =
  'If you refuse or reject the order at your doorstep, the delivery charge and any handling costs may be deducted from your refund. Please check your items before you accept the delivery.';

type HandoverMode = 'DOORSTEP_DROP' | 'HAND_TO_HAND';
type PaymentMode = 'WALLET' | 'COD' | 'ONLINE_PG';

interface MeResponse {
  authenticated: boolean;
  user?: {
    terms_accepted_at: string | null;
    deletion_requested_at: string | null;
    cod_blocked: boolean;
  };
  wallet_summary?: { available_balance_paise: number } | null;
}

interface AddressOption {
  id: string;
  tag: string;
  recipient_name: string;
  flat_floor: string;
  building_street: string;
  pincode: string;
  is_default: boolean;
  is_serviceable: boolean;
}

interface SlotOption {
  id: string;
  name: string;
  slot_type: string;
  window_start: string;
  window_end: string;
  cutoff_time: string | null;
  is_express: boolean;
}

interface SlotsResponse {
  slots: SlotOption[];
  today_ist: string;
  max_delivery_date_ist: string;
}

interface CatalogVariant {
  id: string;
  label: string;
  one_time_stock_count?: number | null;
}

interface CatalogProduct {
  name: string;
  variants: CatalogVariant[];
}

export interface QuoteItem {
  variant_id: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  unit_price_paise: number;
  quantity: number;
  line_total_paise: number;
}

export interface CheckoutQuote {
  items: QuoteItem[];
  subtotal_paise: number;
  delivery_fee_paise: number;
  base_fee_paise?: number;
  mov_waived: boolean;
  mov_free_above_paise?: number;
  express_modifier_type?: string | null;
  express_modifier_paise?: number | null;
  exempt_total_paise: number;
  taxable_total_paise: number;
  cgst_total_paise: number;
  sgst_total_paise: number;
  total_amount_paise: number;
}

interface PgCheckout {
  provider: string;
  pg_order_id: string;
  amount_paise: number;
}

interface PlacedOrder {
  id: string;
  order_number: string;
  total_amount_paise: number;
}

interface Confirmation {
  order: PlacedOrder;
  date: string;
  slotLabel: string;
  pending: boolean;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: { fresh_quote?: unknown } };
}

const MAX_DATE_OPTIONS = 31;

/** Inclusive list of IST calendar dates from today..max (pure calendar math, no client clock). */
export function buildDeliveryDateOptions(todayIst: string, maxDateIst: string): string[] {
  const dates: string[] = [];
  let current = todayIst;
  while (current <= maxDateIst && dates.length < MAX_DATE_OPTIONS) {
    dates.push(current);
    current = addIstDays(current, 1);
  }
  return dates;
}

const PRIMARY_BUTTON =
  'min-h-11 min-w-11 rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY_BUTTON =
  'min-h-11 min-w-11 rounded-[16px] border border-line bg-white px-3 text-sm font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const CARD = 'rounded-[16px] border border-line bg-white p-4';
const HEADING = 'font-display text-base font-extrabold text-forest';
const ROW = 'flex items-center justify-between gap-3 text-sm';

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`${ROW} ${strong ? 'font-bold text-forest' : 'text-muted'}`}>
      <span>{label}</span>
      <span className={strong ? 'text-forest' : 'text-forest'}>{value}</span>
    </div>
  );
}

export function CheckoutQuoteSummary({ quote }: { quote: CheckoutQuote }) {
  const waived = quote.mov_waived || quote.delivery_fee_paise === 0;
  const expressType = quote.express_modifier_type ?? 'NONE';
  const expressPaise = quote.express_modifier_paise ?? 0;
  const hasExpress = expressType !== 'NONE' && expressPaise > 0;
  return (
    <div className={`${CARD} flex flex-col gap-2`} data-testid="checkout-quote">
      <h3 className={HEADING}>Order summary</h3>
      <ul className="flex flex-col gap-1">
        {quote.items.map((item) => (
          <li key={item.variant_id} className={`${ROW} text-forest`}>
            <span>
              {item.product_name_snapshot} · {item.variant_label_snapshot} × {item.quantity}
            </span>
            <span>{formatInr(item.line_total_paise)}</span>
          </li>
        ))}
      </ul>
      <hr className="border-line" />
      <Row label="Subtotal" value={formatInr(quote.subtotal_paise)} />
      <Row label="Delivery fee" value={waived ? 'Free' : formatInr(quote.delivery_fee_paise)} />
      {quote.mov_waived ? (
        <p className="rounded-[12px] bg-pale-green px-3 py-2 text-xs font-semibold text-forest">
          Free delivery applied on this order.
        </p>
      ) : null}
      {hasExpress ? (
        <Row
          label={expressType === 'MIN_FLOOR' ? 'Express slot minimum delivery fee' : 'Express slot charge'}
          value={formatInr(expressPaise)}
        />
      ) : null}
      <hr className="border-line" />
      <Row label="Exempt supplies (incl. delivery)" value={formatInr(quote.exempt_total_paise)} />
      <Row label="Taxable value" value={formatInr(quote.taxable_total_paise)} />
      <Row label="CGST" value={formatInr(quote.cgst_total_paise)} />
      <Row label="SGST" value={formatInr(quote.sgst_total_paise)} />
      <hr className="border-line" />
      <Row label="Total to pay" value={formatInr(quote.total_amount_paise)} strong />
    </div>
  );
}

export function DoorstepRejectionDisclosure({ notice }: { notice: string }) {
  return (
    <div
      role="note"
      className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm text-forest"
      data-testid="doorstep-rejection-notice"
    >
      <p className="font-bold">Before you place this order</p>
      <p className="mt-1">{notice}</p>
    </div>
  );
}

export function CheckoutConsentGate({
  termsChecked = false,
  onTermsChange = () => undefined,
  marketingOptIn = false,
  onMarketingChange = () => undefined,
}: {
  termsChecked?: boolean;
  onTermsChange?: (value: boolean) => void;
  marketingOptIn?: boolean;
  onMarketingChange?: (value: boolean) => void;
}) {
  return (
    <div className={`${CARD} flex flex-col gap-3`} data-testid="consent-gate">
      <h3 className={HEADING}>How we use your data</h3>
      <div className="text-sm text-forest">
        <p className="font-semibold">Personal data we collect</p>
        <ul className="ml-5 list-disc text-muted">
          <li>Your mobile number and name</li>
          <li>Your delivery address and GPS pin</li>
          <li>Your order and wallet records</li>
        </ul>
        <p className="mt-2 font-semibold">Why we use it</p>
        <ul className="ml-5 list-disc text-muted">
          <li>Fulfilling your egg orders</li>
          <li>Running your morning subscriptions</li>
          <li>Billing and legal records</li>
        </ul>
        <p className="mt-2 font-semibold">Your choices</p>
        <p className="text-muted">
          You can withdraw marketing consent at any time from your <Link href="/profile" className="underline">profile</Link>.
          You can request deletion of your account in your <Link href="/profile" className="underline">profile</Link> or write
          to our grievance officer via the <Link href="/policies/grievance" className="underline">grievance policy</Link>. You may
          also file a complaint with the Data Protection Board of India.
        </p>
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
        <input
          type="checkbox"
          name="accept_terms"
          className="mt-1 h-5 w-5 shrink-0 accent-forest"
          checked={termsChecked}
          onChange={(e) => onTermsChange(e.target.checked)}
        />
        <span>
          I agree to the <Link href="/policies/terms" className="underline">Terms</Link> and{' '}
          <Link href="/policies/privacy" className="underline">Privacy Policy</Link>. (Required)
        </span>
      </label>
      <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
        <input
          type="checkbox"
          name="marketing_whatsapp_opt_in"
          className="mt-1 h-5 w-5 shrink-0 accent-forest"
          checked={marketingOptIn}
          onChange={(e) => onMarketingChange(e.target.checked)}
        />
        <span>Send me promotional updates on WhatsApp. (Optional)</span>
      </label>
    </div>
  );
}

function errorMessage(code: string | undefined, fallback: string | undefined): string {
  switch (code) {
    case 'OUT_OF_STOCK':
      return 'One or more items are out of stock. Please adjust your cart.';
    case 'COD_BLOCKED':
      return 'Cash on Delivery is not available for your account. Please choose another payment method.';
    case 'COD_LIMIT_REACHED':
      return 'You have reached the maximum number of open Cash on Delivery orders.';
    case 'COD_MAX_EXCEEDED':
      return 'This order is above the maximum Cash on Delivery amount. Please choose another payment method.';
    case 'RATE_LIMITED':
      return 'Please wait a moment before placing another Cash on Delivery order.';
    case 'PENDING_PG_LIMIT':
      return 'You have too many unpaid online orders. Complete or wait for them to expire.';
    case 'OUT_OF_SERVICE_AREA':
      return 'This address is outside our delivery area. Choose or add another address.';
    case 'CUTOFF_PASSED':
      return 'The cutoff time for this slot has passed. Pick another slot or date.';
    case 'ACCOUNT_DELETION_PENDING':
      return 'Your account deletion request is pending. Cancel it to place orders.';
    case 'PAYMENT_GATEWAY_ERROR':
      return 'The payment gateway is unavailable. Tap Place Order again to retry safely.';
    default:
      return fallback ?? 'Something went wrong. Please try again.';
  }
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

function isQuote(value: unknown): value is CheckoutQuote {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as CheckoutQuote).total_amount_paise === 'number' &&
    Array.isArray((value as CheckoutQuote).items)
  );
}

export interface CheckoutClientProps {
  doorstepNotice: string;
  termsPolicyVersion: string;
  isStubPaymentEnabled: boolean;
}

export function CheckoutClient({ doorstepNotice, termsPolicyVersion, isStubPaymentEnabled }: CheckoutClientProps) {
  const { items, hydrated, setQuantity, removeItem, clearCart } = useCart();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [addresses, setAddresses] = useState<AddressOption[]>([]);
  const [slotsData, setSlotsData] = useState<SlotsResponse | null>(null);
  const [catalog, setCatalog] = useState<Map<string, { name: string; label: string; stock: number | null }>>(new Map());

  const [addressId, setAddressId] = useState('');
  const [slotId, setSlotId] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [handover, setHandover] = useState<HandoverMode>('DOORSTEP_DROP');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('ONLINE_PG');

  const [quoteState, setQuoteState] = useState<{ key: string; quote: CheckoutQuote } | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [termsChecked, setTermsChecked] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [codBlockedByServer, setCodBlockedByServer] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [alert, setAlert] = useState<{ text: string; walletLink?: boolean } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [pgModal, setPgModal] = useState<{ order: PlacedOrder; pg: PgCheckout } | null>(null);
  const [pgBusy, setPgBusy] = useState(false);
  const [pgError, setPgError] = useState<string | null>(null);

  const idempotency = useRef<{ signature: string; key: string } | null>(null);

  // Hydrate private + public data on mount.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function hydrate() {
      try {
        const [meRes, addrRes, slotsRes, catRes] = await Promise.all([
          fetch('/api/me', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/addresses', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/slots', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/catalog', { signal }),
        ]);
        const meBody = (await readJson(meRes)) as MeResponse | null;
        if (!meBody?.authenticated || addrRes.status === 401) {
          setUnauthenticated(true);
          return;
        }
        setMe(meBody);
        if (!addrRes.ok || !slotsRes.ok || !catRes.ok) {
          setLoadError('Could not load checkout details. Check your connection and try again.');
          return;
        }
        const addrBody = (await readJson(addrRes)) as { addresses?: AddressOption[] } | null;
        const slotBody = (await readJson(slotsRes)) as SlotsResponse | null;
        const catBody = (await readJson(catRes)) as { products?: CatalogProduct[] } | null;

        const list = addrBody?.addresses ?? [];
        setAddresses(list);
        const preferred =
          list.find((a) => a.is_default && a.is_serviceable !== false) ?? list.find((a) => a.is_serviceable !== false);
        if (preferred) setAddressId(preferred.id);

        if (slotBody) {
          setSlotsData(slotBody);
          setDeliveryDate(slotBody.today_ist);
          const firstSlot = slotBody.slots.find((s) => s.slot_type === 'ONE_TIME');
          if (firstSlot) setSlotId(firstSlot.id);
        }

        const map = new Map<string, { name: string; label: string; stock: number | null }>();
        for (const product of catBody?.products ?? []) {
          for (const variant of product.variants) {
            map.set(variant.id, { name: product.name, label: variant.label, stock: variant.one_time_stock_count ?? null });
          }
        }
        setCatalog(map);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError('Could not load checkout details. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void hydrate();
    return () => controller.abort();
  }, []);

  const oneTimeSlots = useMemo(() => (slotsData?.slots ?? []).filter((s) => s.slot_type === 'ONE_TIME'), [slotsData]);
  const dateOptions = useMemo(
    () => (slotsData ? buildDeliveryDateOptions(slotsData.today_ist, slotsData.max_delivery_date_ist) : []),
    [slotsData],
  );
  const selectedSlot = oneTimeSlots.find((s) => s.id === slotId);

  const itemsKey = JSON.stringify(items.map((i) => [i.variant_id, i.quantity]));
  const selectionKey = `${itemsKey}|${addressId}|${slotId}|${deliveryDate}`;
  const ready = hydrated && items.length > 0 && Boolean(addressId && slotId && deliveryDate);

  // Authoritative server quote — never client arithmetic.
  useEffect(() => {
    if (!ready || confirmation || pgModal) return;
    const controller = new AbortController();
    setQuoteLoading(true);
    setQuoteError(null);
    void (async () => {
      try {
        const res = await fetch('/api/cart/quote', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: items.map((i) => ({ variant_id: i.variant_id, quantity: i.quantity })),
            address_id: addressId,
            slot_id: slotId,
            delivery_date: deliveryDate,
          }),
          signal: controller.signal,
        });
        const body = await readJson(res);
        if (!res.ok) {
          const err = (body as ApiErrorBody | null)?.error;
          setQuoteState(null);
          setQuoteError(errorMessage(err?.code, err?.message));
          return;
        }
        const quote = (body as { quote?: unknown } | null)?.quote;
        if (isQuote(quote)) setQuoteState({ key: selectionKey, quote });
        else setQuoteError('Could not calculate your total. Please try again.');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setQuoteError('Network error while calculating your total.');
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey, ready, confirmation, pgModal]);

  const quote = quoteState && quoteState.key === selectionKey ? quoteState.quote : null;
  const needsConsent = me?.user?.terms_accepted_at === null;
  const deletionPending = Boolean(me?.user?.deletion_requested_at);
  const codBlocked = Boolean(me?.user?.cod_blocked) || codBlockedByServer;
  const walletBalance = me?.wallet_summary?.available_balance_paise ?? 0;
  const walletInsufficient = paymentMode === 'WALLET' && quote !== null && walletBalance < quote.total_amount_paise;

  const canPlace =
    !submitting &&
    !quoteLoading &&
    quote !== null &&
    !deletionPending &&
    !(needsConsent && !termsChecked) &&
    !walletInsufficient &&
    !(paymentMode === 'COD' && codBlocked);

  function stepQuantity(variantId: string, current: number, delta: number) {
    const stock = catalog.get(variantId)?.stock;
    setQuantity(variantId, current + delta, delta > 0 && stock && stock > 0 ? stock : undefined);
  }

  async function placeOrder() {
    if (!quote || !canPlace) return;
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

      const signature = JSON.stringify([itemsKey, addressId, deliveryDate, slotId, handover, paymentMode, quote.total_amount_paise]);
      if (idempotency.current?.signature !== signature) {
        idempotency.current = { signature, key: crypto.randomUUID() };
      }

      const res = await fetch('/api/checkout/one-time', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((i) => ({ variant_id: i.variant_id, quantity: i.quantity })),
          address_id: addressId,
          slot_id: slotId,
          delivery_date: deliveryDate,
          handover_mode: handover,
          payment_mode: paymentMode,
          expected_total_paise: quote.total_amount_paise,
          idempotency_key: idempotency.current.key,
        }),
      });
      const body = await readJson(res);

      if (!res.ok) {
        const err = (body as ApiErrorBody | null)?.error;
        if (err?.code === 'PRICE_CHANGED' && isQuote(err.details?.fresh_quote)) {
          setQuoteState({ key: selectionKey, quote: err.details.fresh_quote });
          setAlert({
            text: 'Prices updated — please review the refreshed total and tap Place Order again',
          });
          return;
        }
        if (err?.code === 'COD_BLOCKED') setCodBlockedByServer(true);
        if (err?.code === 'ACCOUNT_DELETION_PENDING') {
          setMe((prev) =>
            prev?.user ? { ...prev, user: { ...prev.user, deletion_requested_at: new Date().toISOString() } } : prev,
          );
        }
        setAlert({
          text:
            err?.code === 'INSUFFICIENT_WALLET_BALANCE'
              ? 'Your wallet balance is not enough for this order. Top up your wallet or choose another payment method.'
              : errorMessage(err?.code, err?.message),
          walletLink: err?.code === 'INSUFFICIENT_WALLET_BALANCE',
        });
        return;
      }

      const data = body as { order?: PlacedOrder & { status?: string }; pg_checkout?: PgCheckout | null } | null;
      if (!data?.order) {
        setAlert({ text: 'Unexpected response from the server. Please try again.' });
        return;
      }
      const order = data.order;
      const slotLabel = selectedSlot ? `${selectedSlot.name} (${selectedSlot.window_start.slice(0, 5)}–${selectedSlot.window_end.slice(0, 5)})` : '';
      if (paymentMode === 'ONLINE_PG') {
        if (isStubPaymentEnabled && data.pg_checkout?.provider === 'stub') {
          setPgModal({ order, pg: data.pg_checkout });
        } else {
          setConfirmation({ order, date: deliveryDate, slotLabel, pending: true });
        }
        return;
      }
      clearCart();
      setConfirmation({ order, date: deliveryDate, slotLabel, pending: false });
    } catch {
      setAlert({ text: 'Network error. Tap Place Order again — your order will not be duplicated.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmStubPayment() {
    if (!pgModal) return;
    setPgBusy(true);
    setPgError(null);
    try {
      const res = await fetch('/api/checkout/one-time/stub-confirm', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: pgModal.order.id }),
      });
      if (!res.ok) {
        const err = ((await readJson(res)) as ApiErrorBody | null)?.error;
        setPgError(err?.message ?? 'Payment could not be confirmed. Please try again.');
        return;
      }
      const slotLabel = selectedSlot ? `${selectedSlot.name} (${selectedSlot.window_start.slice(0, 5)}–${selectedSlot.window_end.slice(0, 5)})` : '';
      clearCart();
      setConfirmation({ order: pgModal.order, date: deliveryDate, slotLabel, pending: false });
      setPgModal(null);
    } catch {
      setPgError('Network error. Please try again.');
    } finally {
      setPgBusy(false);
    }
  }

  // ---- Render ----
  if (confirmation) {
    return (
      <div className={`${CARD} flex flex-col gap-3`} data-testid="checkout-confirmation">
        <h2 className="font-display text-xl font-extrabold text-forest">
          {confirmation.pending ? 'Order received — payment pending' : 'Order confirmed'}
        </h2>
        <p className="text-sm text-forest">
          Order <strong>{confirmation.order.order_number}</strong> · {formatInr(confirmation.order.total_amount_paise)}
        </p>
        <p className="text-sm text-muted">
          Delivery on {confirmation.date}
          {confirmation.slotLabel ? ` · ${confirmation.slotLabel}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/orders" className={`${PRIMARY_BUTTON} inline-flex items-center`}>
            View my orders
          </Link>
          <Link href="/" className={`${SECONDARY_BUTTON} inline-flex items-center`}>
            Continue shopping
          </Link>
        </div>
      </div>
    );
  }

  if (unauthenticated) {
    return (
      <div className={`${CARD} flex flex-col gap-3`}>
        <p className="text-sm text-forest">Please log in to check out.</p>
        <Link href="/login" className={`${PRIMARY_BUTTON} inline-flex items-center justify-center`}>
          Log in
        </Link>
      </div>
    );
  }

  if (!hydrated || loading) {
    return <p className="text-sm text-muted">Loading your checkout…</p>;
  }

  if (items.length === 0 && !pgModal) {
    return (
      <div className={`${CARD} flex flex-col gap-3`} data-testid="checkout-empty">
        <h2 className={HEADING}>Your cart is empty</h2>
        <Link href="/" className={`${PRIMARY_BUTTON} inline-flex items-center justify-center`}>
          Browse eggs
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">Checkout</h1>

      {loadError ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          {loadError}
        </p>
      ) : null}

      {deletionPending ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          Your account deletion request is pending, so new orders are paused. Cancel the request from your profile to
          order again.
        </p>
      ) : null}

      <section className={`${CARD} flex flex-col gap-3`} aria-label="Cart items">
        <h2 className={HEADING}>Your items</h2>
        {items.map((item) => {
          const info = catalog.get(item.variant_id);
          return (
            <div key={item.variant_id} className={ROW}>
              <span className="text-forest">
                {info ? `${info.name} · ${info.label}` : 'Item no longer available'}
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  className={SECONDARY_BUTTON}
                  aria-label="Decrease quantity"
                  onClick={() => stepQuantity(item.variant_id, item.quantity, -1)}
                >
                  −
                </button>
                <span className="min-w-6 text-center font-semibold text-forest">{item.quantity}</span>
                <button
                  type="button"
                  className={SECONDARY_BUTTON}
                  aria-label="Increase quantity"
                  disabled={!info}
                  onClick={() => stepQuantity(item.variant_id, item.quantity, 1)}
                >
                  +
                </button>
                <button
                  type="button"
                  className={SECONDARY_BUTTON}
                  aria-label="Remove item"
                  onClick={() => removeItem(item.variant_id)}
                >
                  ✕
                </button>
              </span>
            </div>
          );
        })}
      </section>

      <section className={`${CARD} flex flex-col gap-2`} aria-label="Delivery address">
        <div className="flex items-center justify-between gap-2">
          <h2 className={HEADING}>Delivery address</h2>
          <Link href="/addresses" className={`${SECONDARY_BUTTON} inline-flex items-center`}>
            Manage / Add Address
          </Link>
        </div>
        {addresses.length === 0 ? (
          <p className="text-sm text-muted">Add a delivery address to continue.</p>
        ) : (
          addresses.map((a) => {
            const unserviceable = a.is_serviceable === false;
            return (
              <label
                key={a.id}
                className={`flex min-h-11 items-start gap-3 rounded-[12px] border p-3 text-sm ${
                  addressId === a.id ? 'border-forest bg-pale-green' : 'border-line'
                } ${unserviceable ? 'opacity-60' : ''}`}
              >
                <input
                  type="radio"
                  name="address"
                  className="mt-1 h-5 w-5 accent-forest"
                  checked={addressId === a.id}
                  disabled={unserviceable}
                  onChange={() => setAddressId(a.id)}
                />
                <span className="text-forest">
                  <strong>{a.tag}</strong> · {a.recipient_name}
                  <br />
                  {a.flat_floor}, {a.building_street} – {a.pincode}
                  {unserviceable ? <em className="ml-1 text-cutoff">Outside delivery area</em> : null}
                </span>
              </label>
            );
          })
        )}
      </section>

      <section className={`${CARD} flex flex-col gap-3`} aria-label="Delivery schedule">
        <h2 className={HEADING}>Delivery date &amp; slot</h2>
        <label className="flex flex-col gap-1 text-sm text-forest">
          Delivery date
          <select
            className="min-h-11 rounded-[16px] border border-line bg-white px-3"
            value={deliveryDate}
            onChange={(e) => setDeliveryDate(e.target.value)}
          >
            {dateOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-2">
          {oneTimeSlots.map((s) => (
            <label
              key={s.id}
              className={`flex min-h-11 items-start gap-3 rounded-[12px] border p-3 text-sm ${
                slotId === s.id ? 'border-forest bg-pale-green' : 'border-line'
              }`}
            >
              <input
                type="radio"
                name="slot"
                className="mt-1 h-5 w-5 accent-forest"
                checked={slotId === s.id}
                onChange={() => setSlotId(s.id)}
              />
              <span className="text-forest">
                <strong>{s.name}</strong> · {s.window_start.slice(0, 5)}–{s.window_end.slice(0, 5)}
                {s.cutoff_time ? <span className="text-muted"> · order by {s.cutoff_time.slice(0, 5)}</span> : null}
                {s.is_express ? (
                  <span className="ml-2 rounded-[12px] bg-gold px-2 py-0.5 text-xs font-bold text-forest">Express</span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-forest">Handover</legend>
          {(
            [
              ['DOORSTEP_DROP', 'Leave at my doorstep'],
              ['HAND_TO_HAND', 'Hand over to me'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-forest">
              <input
                type="radio"
                name="handover"
                className="h-5 w-5 accent-forest"
                checked={handover === value}
                onChange={() => setHandover(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </section>

      {quoteLoading && !quote ? <p className="text-sm text-muted">Calculating your total…</p> : null}
      {quoteError ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          {quoteError}
        </p>
      ) : null}
      {quote ? <CheckoutQuoteSummary quote={quote} /> : null}

      <section className={`${CARD} flex flex-col gap-2`} aria-label="Payment method">
        <h2 className={HEADING}>Payment</h2>
        <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
          <input
            type="radio"
            name="payment"
            className="mt-1 h-5 w-5 accent-forest"
            checked={paymentMode === 'WALLET'}
            onChange={() => setPaymentMode('WALLET')}
          />
          <span>
            Wallet · balance {formatInr(walletBalance)}
            {walletInsufficient ? (
              <span className="block text-cutoff">
                Not enough balance for this order. <Link href="/wallet" className="underline">Top up wallet</Link>
              </span>
            ) : null}
          </span>
        </label>
        <label className={`flex min-h-11 items-start gap-3 text-sm text-forest ${codBlocked ? 'opacity-60' : ''}`}>
          <input
            type="radio"
            name="payment"
            className="mt-1 h-5 w-5 accent-forest"
            checked={paymentMode === 'COD'}
            disabled={codBlocked}
            onChange={() => setPaymentMode('COD')}
          />
          <span>
            Cash on Delivery
            {codBlocked ? (
              <span className="block text-cutoff">Cash on Delivery is not available for your account.</span>
            ) : null}
          </span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
          <input
            type="radio"
            name="payment"
            className="mt-1 h-5 w-5 accent-forest"
            checked={paymentMode === 'ONLINE_PG'}
            onChange={() => setPaymentMode('ONLINE_PG')}
          />
          <span>Pay Online (UPI / Card)</span>
        </label>
      </section>

      {needsConsent ? (
        <CheckoutConsentGate
          termsChecked={termsChecked}
          onTermsChange={setTermsChecked}
          marketingOptIn={marketingOptIn}
          onMarketingChange={setMarketingOptIn}
        />
      ) : null}

      {alert ? (
        <p role="alert" className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm text-forest">
          {alert.text}{' '}
          {alert.walletLink ? (
            <Link href="/wallet" className="font-semibold underline">
              Go to wallet
            </Link>
          ) : null}
        </p>
      ) : null}

      <DoorstepRejectionDisclosure notice={doorstepNotice} />

      <button type="button" className={`${PRIMARY_BUTTON} w-full`} disabled={!canPlace || pgModal !== null} onClick={() => void placeOrder()}>
        {submitting ? 'Placing order…' : 'Place Order'}
      </button>

      {pgModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Stub payment gateway"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-sm rounded-[16px] bg-white p-4 shadow-[0_8px_20px_rgba(10,54,34,0.14)]">
            <h2 className={HEADING}>Test payment gateway</h2>
            <p className="mt-2 text-sm text-muted">Gateway order: {pgModal.pg.pg_order_id}</p>
            <p className="text-sm text-forest">Amount: {formatInr(pgModal.pg.amount_paise)}</p>
            {pgError ? (
              <p role="alert" className="mt-2 text-sm text-cutoff">
                {pgError}
              </p>
            ) : null}
            <div className="mt-4 flex flex-col gap-2">
              <button type="button" className={PRIMARY_BUTTON} disabled={pgBusy} onClick={() => void confirmStubPayment()}>
                {pgBusy ? 'Confirming…' : 'Simulate Successful Payment'}
              </button>
              <button
                type="button"
                className={SECONDARY_BUTTON}
                disabled={pgBusy}
                onClick={() => {
                  setConfirmation({
                    order: pgModal.order,
                    date: deliveryDate,
                    slotLabel: selectedSlot ? selectedSlot.name : '',
                    pending: true,
                  });
                  setPgModal(null);
                }}
              >
                Pay Later / Keep Pending
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
