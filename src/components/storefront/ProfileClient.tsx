'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { maskIndianPhone } from '@/shared/utils/phone';
import { formatInr } from '@/shared/utils/money';
import { formatIstDateTime } from './WalletClient';

export type DeletionBlockerView =
  | { code: 'OPEN_ORDERS' | 'PENDING_WALLET_TOPUPS' | 'OPEN_GRIEVANCES'; count: number; message: string }
  | {
      code: 'NON_ZERO_WALLET_BALANCE';
      available_balance_paise: number;
      locked_balance_paise: number;
      total_balance_paise: number;
      message: string;
    };

interface ProfileUser {
  full_name: string;
  phone: string;
  marketing_whatsapp_opt_in: boolean;
  deletion_requested_at: string | null;
}

const touch = 'inline-flex min-h-11 min-w-11 items-center justify-center';
const card = 'flex flex-col gap-3 rounded-[16px] border border-line bg-white p-4';
const linkCls = 'font-bold text-forest underline';

const BLOCKER_LINKS: Record<DeletionBlockerView['code'], { href: string; label: string }> = {
  OPEN_ORDERS: { href: '/orders', label: 'View orders' },
  PENDING_WALLET_TOPUPS: { href: '/wallet', label: 'Open wallet' },
  NON_ZERO_WALLET_BALANCE: { href: '/wallet', label: 'Open wallet' },
  OPEN_GRIEVANCES: { href: '/policies/grievance', label: 'View grievance policy' },
};

export function DpdpPrivacyNoticeCard() {
  return (
    <section aria-labelledby="dpdp-notice-heading" className={card}>
      <h2 id="dpdp-notice-heading" className="font-display text-base font-extrabold text-forest">
        How we use your personal data
      </h2>
      <div className="flex flex-col gap-2 text-sm text-forest">
        <p>
          <strong>Data we collect:</strong> your mobile number, name, delivery address and GPS pin, and your order and
          wallet records.
        </p>
        <p>
          <strong>Why we collect it:</strong> egg order fulfillment, morning subscriptions, and billing (including
          Bills of Supply).
        </p>
        <p>
          <strong>Your rights:</strong> you can withdraw WhatsApp marketing consent using the toggle right below,
          submit a grievance at{' '}
          <Link href="/policies/grievance" className={linkCls}>
            /policies/grievance
          </Link>
          , or request account deletion further down this page. If your concern is not resolved, you may file a
          complaint with the Data Protection Board of India.
        </p>
      </div>
      <p className="text-xs text-muted">
        Read our{' '}
        <Link href="/policies/privacy" className={linkCls}>
          Privacy Policy
        </Link>{' '}
        and{' '}
        <Link href="/policies/terms" className={linkCls}>
          Terms
        </Link>
        .
      </p>
    </section>
  );
}

export interface AccountDeletionCardProps {
  deletionRequestedAt: string | null;
  blockers: DeletionBlockerView[];
  confirmChecked: boolean;
  busy: boolean;
  error: string | null;
  onConfirmChange?: (checked: boolean) => void;
  onRequest?: () => void;
  onCancel?: () => void;
}

export function AccountDeletionCard({
  deletionRequestedAt,
  blockers,
  confirmChecked,
  busy,
  error,
  onConfirmChange,
  onRequest,
  onCancel,
}: AccountDeletionCardProps) {
  return (
    <section aria-labelledby="deletion-heading" className={card}>
      <h2 id="deletion-heading" className="font-display text-base font-extrabold text-forest">
        Delete my account
      </h2>
      {error ? (
        <p role="alert" className="rounded-[12px] bg-locked p-2 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {deletionRequestedAt !== null ? (
        <>
          <p role="status" className="rounded-[12px] border border-gold bg-pale-yellow p-3 text-sm font-semibold text-forest">
            Deletion request pending review since {formatIstDateTime(deletionRequestedAt)}. Checkouts, new
            subscriptions, and wallet top-ups are frozen until a Super Admin reviews your request.
          </p>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={`${touch} rounded-[16px] border border-forest px-4 font-bold text-forest disabled:opacity-60`}
          >
            Cancel Deletion Request
          </button>
        </>
      ) : (
        <>
          {blockers.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-forest">
                Resolve the following before you can request deletion:
              </p>
              <ul className="flex flex-col gap-2">
                {blockers.map((b) => {
                  const link = BLOCKER_LINKS[b.code];
                  return (
                    <li key={b.code} data-blocker={b.code} className="rounded-[12px] bg-locked p-3 text-sm text-forest">
                      <p>{b.message}</p>
                      {b.code === 'NON_ZERO_WALLET_BALANCE' ? (
                        <p className="text-xs text-muted">Balance: {formatInr(b.total_balance_paise)}</p>
                      ) : (
                        <p className="text-xs text-muted">Count: {b.count}</p>
                      )}
                      <Link href={link.href} className={`${touch} ${linkCls}`}>
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          <label className="flex items-start gap-2 text-sm text-forest">
            <input
              type="checkbox"
              checked={confirmChecked}
              onChange={(e) => onConfirmChange?.(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>
              I understand my account will be frozen for new orders/top-ups and permanently anonymized once approved
              by Admin, while GST order records retain only State and Pincode
            </span>
          </label>
          <button
            type="button"
            onClick={onRequest}
            disabled={!confirmChecked || busy}
            className={`${touch} rounded-[16px] bg-forest px-4 font-bold text-white disabled:bg-disabled`}
          >
            Request Account Deletion
          </button>
        </>
      )}
    </section>
  );
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: { blockers?: DeletionBlockerView[] } };
}

export function ProfileClient({ initialBlockers }: { initialBlockers: DeletionBlockerView[] }) {
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [nameMsg, setNameMsg] = useState<string | null>(null);
  const [optMsg, setOptMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [blockers, setBlockers] = useState<DeletionBlockerView[]>(initialBlockers);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch('/api/me', { cache: 'no-store', signal: controller.signal });
        const data = (await res.json()) as { authenticated?: boolean; user?: ProfileUser };
        if (data.authenticated && data.user) {
          setUser(data.user);
          setNameDraft(data.user.full_name);
        } else {
          setLoadError('Please sign in again to view your profile.');
        }
      } catch {
        if (!controller.signal.aborted) setLoadError('Could not load your profile. Please refresh.');
      }
    })();
    return () => controller.abort();
  }, []);

  const patchMe = useCallback(async (body: Record<string, unknown>): Promise<ProfileUser | null> => {
    const res = await fetch('/api/me', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: ProfileUser };
    return data.user ?? null;
  }, []);

  const saveName = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const trimmed = nameDraft.trim();
      if (!trimmed) {
        setNameMsg('Please enter your name.');
        return;
      }
      setSaving(true);
      setNameMsg(null);
      try {
        const updated = await patchMe({ full_name: trimmed });
        if (updated) {
          setUser(updated);
          setNameDraft(updated.full_name);
          setNameMsg('Name saved.');
        } else {
          setNameMsg('Could not save your name. Please try again.');
        }
      } catch {
        setNameMsg('Could not save your name. Please try again.');
      } finally {
        setSaving(false);
      }
    },
    [nameDraft, patchMe],
  );

  const toggleMarketing = useCallback(
    async (nextValue: boolean) => {
      setSaving(true);
      setOptMsg(null);
      try {
        const updated = await patchMe({ marketing_whatsapp_opt_in: nextValue });
        if (updated) {
          setUser(updated);
          setOptMsg(
            nextValue
              ? 'Saved: WhatsApp promotional updates are on. This consent change is audit-logged.'
              : 'Saved: WhatsApp promotional updates are off. This consent change is audit-logged.',
          );
        } else {
          setOptMsg('Could not save your preference. Please try again.');
        }
      } catch {
        setOptMsg('Could not save your preference. Please try again.');
      } finally {
        setSaving(false);
      }
    },
    [patchMe],
  );

  const requestDeletion = useCallback(async () => {
    setDelBusy(true);
    setDelError(null);
    try {
      const res = await fetch('/api/account/delete-request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const data = (await res.json()) as { deletion_requested_at?: string } & ApiErrorBody;
      if (res.ok && data.deletion_requested_at) {
        const at = data.deletion_requested_at;
        setUser((prev) => (prev ? { ...prev, deletion_requested_at: at } : prev));
        setConfirmChecked(false);
      } else if (res.status === 409 && data.error?.code === 'ACCOUNT_DELETION_BLOCKED') {
        setBlockers(data.error.details?.blockers ?? []);
        setDelError('Resolve the listed items before requesting deletion.');
      } else {
        setDelError(data.error?.message ?? 'Could not submit your request. Please try again.');
      }
    } catch {
      setDelError('Could not submit your request. Please try again.');
    } finally {
      setDelBusy(false);
    }
  }, []);

  const cancelDeletion = useCallback(async () => {
    setDelBusy(true);
    setDelError(null);
    try {
      const res = await fetch('/api/account/delete-request', { method: 'DELETE', credentials: 'same-origin' });
      if (res.ok) {
        setUser((prev) => (prev ? { ...prev, deletion_requested_at: null } : prev));
      } else {
        const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
        setDelError(data.error?.message ?? 'Could not cancel your request. Please try again.');
      }
    } catch {
      setDelError('Could not cancel your request. Please try again.');
    } finally {
      setDelBusy(false);
    }
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-xl font-extrabold text-forest">My profile</h1>
      {loadError ? (
        <p role="alert" className="rounded-[16px] bg-locked p-3 text-sm font-semibold text-cutoff">
          {loadError}
        </p>
      ) : null}
      <section className={card}>
        <p className="text-sm text-muted">
          Mobile number: <span className="font-semibold text-forest">{user ? maskIndianPhone(user.phone) : '—'}</span>
        </p>
        <form onSubmit={saveName} className="flex flex-col gap-2">
          <label htmlFor="profile-full-name" className="text-sm font-semibold text-forest">
            Full name
          </label>
          <input
            id="profile-full-name"
            type="text"
            value={nameDraft}
            maxLength={100}
            onChange={(e) => setNameDraft(e.target.value)}
            className="min-h-11 rounded-[16px] border border-line px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          />
          <button
            type="submit"
            disabled={saving || !user}
            className={`${touch} self-start rounded-[16px] bg-forest px-4 font-bold text-white disabled:bg-disabled`}
          >
            Save name
          </button>
          {nameMsg ? (
            <p role="status" className="text-xs font-semibold text-forest">
              {nameMsg}
            </p>
          ) : null}
        </form>
        <nav aria-label="Quick links" className="flex flex-wrap gap-2 text-sm">
          <Link href="/addresses" className={`${touch} ${linkCls}`}>
            Addresses
          </Link>
          <Link href="/orders" className={`${touch} ${linkCls}`}>
            Orders
          </Link>
          <Link href="/subscriptions" className={`${touch} ${linkCls}`}>
            Subscriptions
          </Link>
          <Link href="/wallet" className={`${touch} ${linkCls}`}>
            Wallet
          </Link>
        </nav>
      </section>
      <DpdpPrivacyNoticeCard />
      <section className={card}>
        <label className="flex items-start gap-2 text-sm text-forest">
          <input
            type="checkbox"
            checked={user?.marketing_whatsapp_opt_in ?? false}
            disabled={saving || !user}
            onChange={(e) => void toggleMarketing(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>
            <strong>WhatsApp Promotional Updates</strong>
            <br />
            Optional. Receive offers and news on WhatsApp. Separate from accepting the Terms; you can turn this off
            any time.
          </span>
        </label>
        {optMsg ? (
          <p role="status" className="text-xs font-semibold text-forest">
            {optMsg}
          </p>
        ) : null}
      </section>
      <AccountDeletionCard
        deletionRequestedAt={user?.deletion_requested_at ?? null}
        blockers={blockers}
        confirmChecked={confirmChecked}
        busy={delBusy}
        error={delError}
        onConfirmChange={setConfirmChecked}
        onRequest={() => void requestDeletion()}
        onCancel={() => void cancelDeletion()}
      />
    </div>
  );
}
