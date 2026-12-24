'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DirectSubscribeDrawer } from '@/components/storefront/DirectSubscribeDrawer';
import type { DrawerVariant } from '@/components/storefront/DirectSubscribeDrawer';
import { formatInr } from '@/shared/utils/money';

type OrphanAction = 'CANCEL' | 'KEEP_ONE_TIME';

export interface WalletSufficiencyView {
  available_balance_paise: number;
  next_delivery_date: string | null;
  next_delivery_total_paise: number;
  is_low_balance: boolean;
}

export interface FlatAddress {
  id: string;
  tag: string;
  recipient_name: string;
  flat_floor: string;
  building_street: string;
  pincode: string;
  is_serviceable: boolean;
}

interface SubscriptionView {
  id: string;
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED' | string;
  frequency: 'DAILY' | 'ALTERNATE_DAYS' | 'CUSTOM_WEEKDAYS';
  weekdays_mask: number[] | null;
  quantity: number;
  handover_mode: 'DOORSTEP_DROP' | 'HAND_TO_HAND';
  start_date: string;
  consecutive_skips: number;
  product_name: string | null;
  variant_label: string | null;
  subscription_price_paise: number | null;
}

interface SubscriptionsResponse {
  subscriptions: SubscriptionView[];
  canonical_address: FlatAddress | null;
  unmaterialized_addon_count: number;
  deletion_requested_at: string | null;
  morning_cutoff_ist: string;
  min_start_date_ist: string;
  wallet_sufficiency: WalletSufficiencyView;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PRIMARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[16px] border border-line bg-white px-3 text-sm font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const CARD = 'rounded-[16px] border border-line bg-white p-4';

export function WalletSufficiencyBanner({ sufficiency }: { sufficiency: WalletSufficiencyView }) {
  return (
    <section className={`${CARD} flex flex-col gap-2`} aria-label="Wallet balance" data-testid="wallet-sufficiency">
      <p className="text-sm text-forest">
        Spendable wallet balance:{' '}
        <span className="text-lg font-extrabold">{formatInr(sufficiency.available_balance_paise)}</span>
      </p>
      {sufficiency.next_delivery_date ? (
        <p className="text-sm text-muted">
          Next morning delivery on {sufficiency.next_delivery_date}:{' '}
          <span className="font-semibold text-forest">{formatInr(sufficiency.next_delivery_total_paise)}</span>
        </p>
      ) : (
        <p className="text-sm text-muted">No upcoming morning deliveries scheduled.</p>
      )}
      {sufficiency.is_low_balance ? (
        <div
          role="alert"
          data-testid="low-balance-warning"
          className="flex flex-col gap-2 rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff"
        >
          <p className="font-bold">Low wallet balance</p>
          <p>Your wallet may not cover upcoming morning deliveries. Top up to avoid missed deliveries.</p>
          <Link href="/wallet" className={PRIMARY}>
            Top Up Wallet
          </Link>
        </div>
      ) : null}
    </section>
  );
}

export function OrphanedAddonModal({
  pendingCount,
  selected = null,
  onSelect = () => undefined,
  onConfirm = () => undefined,
  onCancel = () => undefined,
  busy = false,
}: {
  pendingCount: number;
  selected?: OrphanAction | null;
  onSelect?: (a: OrphanAction) => void;
  onConfirm?: () => void;
  onCancel?: () => void;
  busy?: boolean;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pending morning add-ons"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="flex w-full max-w-sm flex-col gap-3 rounded-[16px] bg-white p-4 shadow-[0_8px_20px_rgba(10,54,34,0.14)]">
        <h2 className="font-display text-base font-extrabold text-forest">Pending morning add-ons</h2>
        <p className="text-sm text-forest">
          You have <strong>{pendingCount}</strong> pending morning add-on(s) that depend on
          a subscription. Choose what should happen to them.
        </p>
        <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
          <input
            type="radio"
            name="orphan_action"
            className="mt-1 h-5 w-5 accent-forest"
            checked={selected === 'CANCEL'}
            onChange={() => onSelect('CANCEL')}
          />
          <span>Cancel and delete all pending future morning add-ons.</span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm text-forest">
          <input
            type="radio"
            name="orphan_action"
            className="mt-1 h-5 w-5 accent-forest"
            checked={selected === 'KEEP_ONE_TIME'}
            onChange={() => onSelect('KEEP_ONE_TIME')}
          />
          <span>
            Keep future morning add-ons, re-priced at the One-Time item price. Delivery fees remain governed by the
            Subscription Delivery Fee rules.
          </span>
        </label>
        <div className="flex gap-2">
          <button type="button" className={PRIMARY} disabled={selected === null || busy} onClick={onConfirm}>
            {busy ? 'Saving…' : 'Confirm'}
          </button>
          <button type="button" className={SECONDARY} disabled={busy} onClick={onCancel}>
            Go back
          </button>
        </div>
      </div>
    </div>
  );
}

export function CanonicalFlatCard({
  canonical,
  addresses,
  onSwitch = () => undefined,
  busy = false,
}: {
  canonical: FlatAddress | null;
  addresses: FlatAddress[];
  onSwitch?: (addressId: string) => void;
  busy?: boolean;
}) {
  const options = addresses.filter((a) => a.is_serviceable);
  return (
    <section className={`${CARD} flex flex-col gap-2`} aria-label="Morning delivery address" data-testid="canonical-flat">
      <h2 className="font-display text-base font-extrabold text-forest">Morning delivery address</h2>
      {canonical ? (
        <p className="text-sm text-forest">
          <strong>{canonical.tag}</strong> · {canonical.recipient_name}
          <br />
          {canonical.flat_floor}, {canonical.building_street} – {canonical.pincode}
        </p>
      ) : (
        <p className="text-sm text-muted">No morning delivery address yet. It is set when you start a subscription.</p>
      )}
      {canonical && canonical.is_serviceable === false ? (
        <p role="alert" className="rounded-[12px] border border-cutoff bg-locked p-2 text-sm text-cutoff">
          This address is outside our delivery area. Switch to a serviceable address to keep receiving morning
          deliveries.
        </p>
      ) : null}
      {options.length > 0 ? (
        <label className="flex flex-col gap-1 text-sm text-forest">
          Switch address
          <select
            className="min-h-11 rounded-[16px] border border-line bg-white px-3"
            value={canonical?.id ?? ''}
            disabled={busy}
            onChange={(e) => {
              if (e.target.value && e.target.value !== canonical?.id) onSwitch(e.target.value);
            }}
          >
            {canonical ? null : <option value="">Choose an address</option>}
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.tag} · {a.flat_floor}, {a.building_street} – {a.pincode}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <Link href="/addresses" className={SECONDARY}>
        Manage / Add Address
      </Link>
    </section>
  );
}

function frequencyLabel(sub: SubscriptionView): string {
  if (sub.frequency === 'DAILY') return 'Daily';
  if (sub.frequency === 'ALTERNATE_DAYS') return 'Alternate days';
  const days = [...(sub.weekdays_mask ?? [])].sort((a, b) => a - b).map((d) => WEEKDAY_NAMES[d] ?? '?');
  return `Custom: ${days.join(', ')}`;
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

export interface SubscriptionsClientProps {
  doorstepNotice: string;
  termsPolicyVersion: string;
  initialSubscribeVariantId?: string;
}

interface PendingAction {
  subscriptionId: string;
  action: 'PAUSE' | 'CANCEL';
}

export function SubscriptionsClient({
  doorstepNotice,
  termsPolicyVersion,
  initialSubscribeVariantId,
}: SubscriptionsClientProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<SubscriptionsResponse | null>(null);
  const [addresses, setAddresses] = useState<FlatAddress[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [resumeDates, setResumeDates] = useState<Record<string, string>>({});
  const [orphan, setOrphan] = useState<PendingAction | null>(null);
  const [orphanChoice, setOrphanChoice] = useState<OrphanAction | null>(null);
  const [drawerVariant, setDrawerVariant] = useState<{ productName: string; variant: DrawerVariant } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const [subRes, addrRes] = await Promise.all([
          fetch('/api/subscriptions', { cache: 'no-store', credentials: 'same-origin', signal }),
          fetch('/api/addresses', { cache: 'no-store', credentials: 'same-origin', signal }),
        ]);
        if (!subRes.ok || !addrRes.ok) {
          setLoadError('Could not load your subscriptions. Check your connection and try again.');
          return;
        }
        setData((await readJson(subRes)) as SubscriptionsResponse | null);
        const addrBody = (await readJson(addrRes)) as { addresses?: FlatAddress[] } | null;
        setAddresses(addrBody?.addresses ?? []);
        setLoadError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError('Could not load your subscriptions. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!initialSubscribeVariantId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch('/api/catalog', { signal: controller.signal });
        if (!res.ok) return;
        const body = (await readJson(res)) as {
          products?: Array<{
            name: string;
            variants: Array<{ id: string; label: string; mrp_paise: number; subscription_price_paise: number }>;
          }>;
        } | null;
        for (const product of body?.products ?? []) {
          const v = product.variants.find((x) => x.id === initialSubscribeVariantId);
          if (v) {
            setDrawerVariant({
              productName: product.name,
              variant: {
                id: v.id,
                label: v.label,
                mrp_paise: v.mrp_paise,
                subscription_price_paise: v.subscription_price_paise,
              },
            });
            return;
          }
        }
      } catch {
        /* aborted or offline: drawer simply stays closed */
      }
    })();
    return () => controller.abort();
  }, [initialSubscribeVariantId]);

  const frozen = data?.deletion_requested_at != null;
  const live = (data?.subscriptions ?? []).filter((s) => s.status === 'ACTIVE' || s.status === 'PAUSED');
  const activeCount = live.filter((s) => s.status === 'ACTIVE').length;
  const pendingAddons = data?.unmaterialized_addon_count ?? 0;

  async function patch(subscriptionId: string, action: 'PAUSE' | 'RESUME' | 'CANCEL', orphanAction?: OrphanAction) {
    setBusy(true);
    setNotice(null);
    try {
      const resumeDate = resumeDates[subscriptionId] || data?.min_start_date_ist;
      const res = await fetch(`/api/subscriptions/${subscriptionId}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(orphanAction ? { orphan_addon_action: orphanAction } : {}),
          ...(action === 'RESUME' && resumeDate ? { effective_resume_date: resumeDate } : {}),
        }),
      });
      if (res.ok) {
        setOrphan(null);
        setOrphanChoice(null);
        setReloadKey((k) => k + 1);
        return;
      }
      const err = ((await readJson(res)) as ApiErrorBody | null)?.error;
      if (err?.code === 'ORPHAN_ADDON_ACTION_REQUIRED' && action !== 'RESUME') {
        setOrphan({ subscriptionId, action });
        return;
      }
      setOrphan(null);
      setNotice(err?.message ?? 'Could not update the subscription. Please try again.');
    } catch {
      setNotice('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function requestChange(subscriptionId: string, action: 'PAUSE' | 'CANCEL') {
    if (activeCount <= 1 && pendingAddons > 0) {
      setOrphan({ subscriptionId, action });
      setOrphanChoice(null);
      return;
    }
    void patch(subscriptionId, action);
  }

  async function switchAddress(addressId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/subscriptions/address', {
        method: 'PUT',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address_id: addressId }),
      });
      if (!res.ok) {
        const err = ((await readJson(res)) as ApiErrorBody | null)?.error;
        setNotice(err?.message ?? 'Could not change the address. Please try again.');
        return;
      }
      setReloadKey((k) => k + 1);
    } catch {
      setNotice('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading your subscriptions…</p>;
  if (loadError || !data) {
    return (
      <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
        {loadError ?? 'Could not load your subscriptions.'}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-extrabold text-forest">My Subscriptions</h1>
        <p className="text-sm text-muted">Morning delivery 6:00–8:00 AM · changes close at {data.morning_cutoff_ist} IST</p>
        <Link href="/subscriptions/calendar" className={`${SECONDARY} self-start`}>
          Manage Calendar Ledger
        </Link>
      </div>

      {frozen ? (
        <p role="alert" className="rounded-[16px] border border-cutoff bg-locked p-3 text-sm text-cutoff">
          Your account deletion request is pending, so subscription changes are frozen. Cancel the request from your
          profile to make changes.
        </p>
      ) : null}
      {notice ? (
        <p role="alert" className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm text-forest">
          {notice}
        </p>
      ) : null}

      <WalletSufficiencyBanner sufficiency={data.wallet_sufficiency} />
      <CanonicalFlatCard canonical={data.canonical_address} addresses={addresses} onSwitch={(id) => void switchAddress(id)} busy={busy || frozen} />

      {live.length === 0 ? (
        <div className={`${CARD} flex flex-col gap-3`} data-testid="subscriptions-empty">
          <p className="text-sm text-forest">You have no active subscriptions yet.</p>
          <Link href="/" className={PRIMARY}>
            Browse eggs
          </Link>
        </div>
      ) : (
        live.map((sub) => (
          <article key={sub.id} className={`${CARD} flex flex-col gap-2`} aria-label={`${sub.product_name ?? 'Subscription'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-extrabold text-forest">{sub.product_name ?? 'Product'}</h2>
                <p className="text-sm text-muted">{sub.variant_label ?? ''}</p>
              </div>
              <span
                className={`rounded-[12px] px-2 py-0.5 text-xs font-bold ${
                  sub.status === 'ACTIVE' ? 'bg-pale-green text-forest' : 'bg-skipped text-muted'
                }`}
              >
                {sub.status === 'ACTIVE' ? 'Active' : 'Paused'}
              </span>
            </div>
            <p className="text-sm text-forest">
              {frequencyLabel(sub)} · Qty {sub.quantity} ·{' '}
              {sub.handover_mode === 'DOORSTEP_DROP' ? 'Leave at doorstep' : 'Hand to hand'}
            </p>
            <p className="text-sm text-muted">
              Starts {sub.start_date}
              {sub.subscription_price_paise !== null ? ` · ${formatInr(sub.subscription_price_paise)} each` : ''}
            </p>
            {sub.consecutive_skips > 0 ? (
              <p className="text-xs font-semibold text-cutoff">
                {sub.consecutive_skips} consecutive skipped {sub.consecutive_skips === 1 ? 'delivery' : 'deliveries'}
              </p>
            ) : null}
            <div className="flex flex-wrap items-end gap-2">
              {sub.status === 'ACTIVE' ? (
                <button type="button" className={SECONDARY} disabled={busy || frozen} onClick={() => requestChange(sub.id, 'PAUSE')}>
                  Pause
                </button>
              ) : (
                <>
                  <label className="flex flex-col gap-1 text-xs text-forest">
                    Resume from
                    <input
                      type="date"
                      className="min-h-11 rounded-[16px] border border-line bg-white px-3 text-sm"
                      min={data.min_start_date_ist}
                      value={resumeDates[sub.id] ?? data.min_start_date_ist}
                      disabled={frozen}
                      onChange={(e) => setResumeDates((prev) => ({ ...prev, [sub.id]: e.target.value }))}
                    />
                  </label>
                  <button type="button" className={PRIMARY} disabled={busy || frozen} onClick={() => void patch(sub.id, 'RESUME')}>
                    Resume
                  </button>
                </>
              )}
              <button type="button" className={SECONDARY} disabled={busy || frozen} onClick={() => requestChange(sub.id, 'CANCEL')}>
                Cancel
              </button>
            </div>
          </article>
        ))
      )}

      {orphan ? (
        <OrphanedAddonModal
          pendingCount={pendingAddons}
          selected={orphanChoice}
          onSelect={setOrphanChoice}
          busy={busy}
          onCancel={() => {
            setOrphan(null);
            setOrphanChoice(null);
          }}
          onConfirm={() => {
            if (orphanChoice) void patch(orphan.subscriptionId, orphan.action, orphanChoice);
          }}
        />
      ) : null}

      {drawerVariant ? (
        <DirectSubscribeDrawer
          open
          onClose={() => setDrawerVariant(null)}
          productName={drawerVariant.productName}
          variant={drawerVariant.variant}
          doorstepNotice={doorstepNotice}
          termsPolicyVersion={termsPolicyVersion}
          onCreated={() => setReloadKey((k) => k + 1)}
        />
      ) : null}
    </div>
  );
}
