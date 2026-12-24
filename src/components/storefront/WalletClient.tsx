'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Database } from '@/shared/types/database.types';
import { formatIstDate, formatIstTime } from '@/shared/utils/istTime';
import { formatInr } from '@/shared/utils/money';

type TxnType = Database['public']['Enums']['wallet_txn_enum'];

export interface WalletSummaryView {
  available_balance_paise: number;
  locked_balance_paise: number;
  pending_topups_paise: number;
  max_balance_paise: number;
  low_balance_threshold_paise: number;
  remaining_topup_headroom_paise: number;
  is_low_balance: boolean;
  deletion_requested_at: string | null;
}

export interface WalletTxnView {
  id: string;
  txn_type: TxnType;
  amount_paise: number;
  available_after_paise: number;
  locked_after_paise: number;
  reason: string;
  created_at: string;
  order_number: string | null;
}

const TXN_LABELS: Record<TxnType, string> = {
  TOPUP: 'Wallet top-up',
  LOCK: 'Held for order',
  RELEASE: 'Hold released',
  SETTLE_DEBIT: 'Order settled',
  REFUND_CREDIT: 'Refund credited',
  DISPUTE_DEDUCT: 'Dispute deduction',
  ADMIN_CREDIT: 'Support credit',
  ADMIN_DEBIT: 'Support debit',
};

const CREDIT_TYPES: ReadonlySet<TxnType> = new Set<TxnType>(['TOPUP', 'RELEASE', 'REFUND_CREDIT', 'ADMIN_CREDIT']);

export function formatIstDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatIstDate(d)} ${formatIstTime(d).slice(0, 5)} IST`;
}

export function WalletBalanceCards({ wallet }: { wallet: WalletSummaryView }) {
  return (
    <div className="flex flex-col gap-3">
      {wallet.is_low_balance ? (
        <p
          role="status"
          className="rounded-[16px] border border-gold bg-pale-yellow p-3 text-sm font-semibold text-forest"
        >
          Low balance: your spendable wallet balance is {formatInr(wallet.available_balance_paise)}. Top up to keep
          your morning deliveries running.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[16px] border border-line bg-white p-4">
          <p className="text-xs font-semibold text-muted">Spendable Balance</p>
          <p className="mt-1 font-display text-xl font-extrabold text-forest">
            {formatInr(wallet.available_balance_paise)}
          </p>
        </div>
        <div className="rounded-[16px] border border-line bg-white p-4">
          <p className="text-xs font-semibold text-muted">Locked in Escrow</p>
          <p className="mt-1 font-display text-xl font-extrabold text-forest">
            {formatInr(wallet.locked_balance_paise)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Held for confirmed, dispatched or disputed wallet orders.</p>
        </div>
      </div>
      {wallet.pending_topups_paise > 0 ? (
        <p className="rounded-[16px] border border-line bg-pale-green p-3 text-sm text-forest">
          Pending top-up: {formatInr(wallet.pending_topups_paise)} awaiting payment confirmation.
        </p>
      ) : null}
    </div>
  );
}

export function ClosedLoopWalletNotice() {
  return (
    <aside className="rounded-[16px] border border-line bg-pale-green p-4 text-sm text-forest">
      <p className="font-semibold">Closed-loop wallet</p>
      <p className="mt-1">
        Wallet funds are non-withdrawable and can be used only for Sahasra Group egg orders and morning subscriptions on
        Eggscellent. No cash withdrawals, peer-to-peer transfers or third-party spending.
      </p>
      <Link href="/policies/wallet-subscriptions" className="mt-2 inline-flex min-h-[44px] items-center font-semibold underline">
        Read the wallet &amp; subscriptions policy
      </Link>
    </aside>
  );
}

export function WalletLedgerList({ transactions }: { transactions: WalletTxnView[] }) {
  if (transactions.length === 0) {
    return <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">No wallet activity yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {transactions.map((t) => {
        const credit = CREDIT_TYPES.has(t.txn_type);
        return (
          <li key={t.id} className="rounded-[16px] border border-line bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-forest">{TXN_LABELS[t.txn_type] ?? t.txn_type}</p>
                <p className="text-xs text-muted">{formatIstDateTime(t.created_at)}</p>
              </div>
              <p className={`text-sm font-extrabold ${credit ? 'text-forest' : 'text-cutoff'}`}>
                {credit ? '+' : '−'}
                {formatInr(t.amount_paise)}
              </p>
            </div>
            {t.reason ? <p className="mt-1 text-xs text-muted">{t.reason}</p> : null}
            {t.order_number ? <p className="mt-1 text-xs text-muted">Order {t.order_number}</p> : null}
            <p className="mt-1 text-[11px] text-muted">
              Available {formatInr(t.available_after_paise)} · Locked {formatInr(t.locked_after_paise)}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

const QUICK_AMOUNTS_PAISE = [20000, 50000, 100000] as const;

export function rupeesInputToPaise(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return paise > 0 ? paise : null;
}

interface WalletResponse {
  wallet: WalletSummaryView;
  transactions: WalletTxnView[];
  next_cursor: string | null;
}

export function WalletClient({ isStubPaymentEnabled }: { isStubPaymentEnabled: boolean }) {
  const [data, setData] = useState<WalletResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [custom, setCustom] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const keyRef = useRef<{ amount: number; key: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/wallet', { cache: 'no-store' });
      if (!res.ok) throw new Error('load');
      setData((await res.json()) as WalletResponse);
      setLoadError(null);
    } catch {
      setLoadError('We could not load your wallet. Please try again.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!data?.next_cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/wallet?cursor=${encodeURIComponent(data.next_cursor)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('more');
      const more = (await res.json()) as WalletResponse;
      setData({ wallet: more.wallet, transactions: [...data.transactions, ...more.transactions], next_cursor: more.next_cursor });
    } catch {
      setLoadError('We could not load more transactions.');
    } finally {
      setLoadingMore(false);
    }
  };

  const amountPaise = selected ?? rupeesInputToPaise(custom);
  const frozen = data?.wallet.deletion_requested_at != null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!amountPaise || submitting || frozen) return;
    if (!keyRef.current || keyRef.current.amount !== amountPaise) {
      keyRef.current = { amount: amountPaise, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await fetch('/api/wallet/topup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_paise: amountPaise, idempotency_key: keyRef.current.key }),
      });
      const body = (await res.json().catch(() => null)) as
        | { status?: string; error?: { code?: string; details?: { remaining_headroom_paise?: number } } }
        | null;
      if (res.ok) {
        keyRef.current = null;
        setSelected(null);
        setCustom('');
        setMessage({
          tone: 'ok',
          text:
            body?.status === 'COMPLETED'
              ? 'Top-up successful. Your balance has been updated.'
              : 'Top-up started. Your balance will update once payment is confirmed.',
        });
        await load();
        return;
      }
      const code = body?.error?.code;
      if (code === 'CAP_EXCEEDED') {
        const room = body?.error?.details?.remaining_headroom_paise;
        setMessage({
          tone: 'error',
          text: `This top-up would exceed the maximum wallet balance.${typeof room === 'number' ? ` You can add up to ${formatInr(room)}.` : ''}`,
        });
      } else if (code === 'ACCOUNT_DELETION_PENDING') {
        setMessage({ tone: 'error', text: 'Top-ups are paused while your account deletion request is pending.' });
      } else if (code === 'PAYMENT_GATEWAY_ERROR') {
        setMessage({ tone: 'error', text: 'The payment gateway is unavailable right now. Please retry in a moment.' });
      } else {
        setMessage({ tone: 'error', text: 'We could not start this top-up. Please try again.' });
      }
    } catch {
      setMessage({ tone: 'error', text: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">My wallet</h1>
      {loadError ? <p role="alert" className="rounded-[16px] border border-line bg-white p-3 text-sm text-cutoff">{loadError}</p> : null}
      {data ? <WalletBalanceCards wallet={data.wallet} /> : !loadError ? <div className="h-24 animate-pulse rounded-[16px] bg-pale-green" /> : null}
      <ClosedLoopWalletNotice />

      <form onSubmit={submit} className="flex flex-col gap-3 rounded-[16px] border border-line bg-white p-4">
        <h2 className="font-display text-lg font-extrabold text-forest">Top up</h2>
        {frozen ? (
          <p role="status" className="rounded-[12px] bg-locked p-3 text-sm text-cutoff">
            Top-ups are paused because your account deletion request is pending.
          </p>
        ) : null}
        {data ? (
          <p className="text-xs text-muted">
            Maximum wallet balance {formatInr(data.wallet.max_balance_paise)} · you can add up to{' '}
            {formatInr(data.wallet.remaining_topup_headroom_paise)} more.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {QUICK_AMOUNTS_PAISE.map((p) => (
            <button
              key={p}
              type="button"
              disabled={frozen}
              aria-pressed={selected === p}
              onClick={() => {
                setSelected(p);
                setCustom('');
              }}
              className={`min-h-[44px] min-w-[44px] rounded-[16px] border px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                selected === p ? 'border-forest bg-forest text-white' : 'border-line bg-pale-green text-forest'
              }`}
            >
              {formatInr(p, { suppressZeroDecimals: true })}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1 text-sm font-semibold text-forest">
          Custom amount (₹)
          <input
            inputMode="decimal"
            value={custom}
            disabled={frozen}
            onChange={(e) => {
              setCustom(e.target.value);
              setSelected(null);
            }}
            placeholder="e.g. 750"
            className="min-h-[44px] rounded-[16px] border border-line bg-white px-3 text-base font-normal"
          />
        </label>
        {isStubPaymentEnabled ? (
          <p className="text-[11px] text-muted">Test mode: top-ups are confirmed instantly without a real payment.</p>
        ) : null}
        <button
          type="submit"
          disabled={!amountPaise || submitting || frozen}
          className="min-h-[44px] rounded-[19px] bg-forest px-5 text-sm font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:bg-disabled"
        >
          {submitting ? 'Processing…' : amountPaise ? `Add ${formatInr(amountPaise, { suppressZeroDecimals: true })}` : 'Add money'}
        </button>
        {message ? (
          <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-sm font-semibold ${message.tone === 'error' ? 'text-cutoff' : 'text-forest'}`}>
            {message.text}
          </p>
        ) : null}
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="font-display text-lg font-extrabold text-forest">Transactions</h2>
        {data ? <WalletLedgerList transactions={data.transactions} /> : null}
        {data?.next_cursor ? (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="min-h-[44px] rounded-[16px] border border-line bg-white px-4 text-sm font-semibold text-forest disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        ) : null}
      </section>
    </div>
  );
}
