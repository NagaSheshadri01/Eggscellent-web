'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { getAdminCustomerWalletAudit } from '@/server/domain/admin-financial-ops.service';
import { formatInr } from '@/shared/utils/money';

export type AdminWalletAuditResult = Awaited<ReturnType<typeof getAdminCustomerWalletAudit>>;

export const DEBIT_FIRST_SOP_BANNER =
  'Execute Admin Manual Wallet Debit FIRST before triggering a Normal Refund in the Payment Gateway Dashboard.' as const;

/** Exact INR -> integer paise via string splitting (no floating-point multiplication). */
export function parseInrToPaise(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole = '0', frac = ''] = s.split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

export function formatWalletAdjustmentOutcome(
  payload: { idempotent_replay?: boolean; direction?: string; amount_paise?: number } | null | undefined,
  fallbackDirection: 'CREDIT' | 'DEBIT',
  fallbackAmountPaise: number,
): { isReplay: boolean; message: string } {
  if (payload?.idempotent_replay === true) {
    return {
      isReplay: true,
      message:
        'Idempotent replay — this wallet adjustment was already processed earlier; no additional balance change was made.',
    };
  }
  const direction = payload?.direction === 'DEBIT' || payload?.direction === 'CREDIT' ? payload.direction : fallbackDirection;
  const amountPaise = typeof payload?.amount_paise === 'number' ? payload.amount_paise : fallbackAmountPaise;
  return { isReplay: false, message: `${direction === 'DEBIT' ? 'Debited' : 'Credited'} ${formatInr(amountPaise)} successfully.` };
}

const input = 'mt-1 rounded-md border border-line px-2 py-2 text-sm font-normal';

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function lookupQuery(term: string): string | null {
  const t = term.trim();
  if (!t) return null;
  if (UUID_RE.test(t)) return `user_id=${encodeURIComponent(t)}`;
  const digits = t.replace(/[\s-]/g, '');
  const phone = /^\d{10}$/.test(digits) ? `+91${digits}` : digits;
  return `phone=${encodeURIComponent(phone)}`;
}

export function ManualWalletModal({
  initialPhone,
  initialUserId,
  initialAudit = null,
  onClose,
  onAdjusted,
}: {
  initialPhone?: string;
  initialUserId?: string;
  initialAudit?: AdminWalletAuditResult | null;
  onClose: () => void;
  onAdjusted?: () => void;
}) {
  const [term, setTerm] = useState(initialPhone ?? initialUserId ?? '');
  const [audit, setAudit] = useState<AdminWalletAuditResult | null>(initialAudit);
  const [direction, setDirection] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [externalRef, setExternalRef] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ isReplay: boolean; message: string } | null>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  const loadAudit = useCallback(async (query: string | null) => {
    if (!query) {
      setError('Enter a customer phone (+91 or 10 digits) or user id.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/wallet/adjust?${query}`, { cache: 'no-store', credentials: 'same-origin' });
      const body = (await res.json().catch(() => null)) as
        | (AdminWalletAuditResult & { error?: undefined })
        | { error?: { message?: string } }
        | null;
      if (!res.ok) {
        setError((body as { error?: { message?: string } } | null)?.error?.message ?? 'Customer lookup failed.');
        return;
      }
      setAudit(body as AdminWalletAuditResult);
    } catch {
      setError('Network error while loading the wallet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialAudit) return;
    if (initialUserId) void loadAudit(`user_id=${encodeURIComponent(initialUserId)}`);
    else if (initialPhone) void loadAudit(lookupQuery(initialPhone));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const wallet = audit?.wallet ?? null;
  const available = wallet?.available_balance_paise ?? 0;
  const locked = wallet?.locked_balance_paise ?? 0;
  const amountPaise = parseInrToPaise(amount);
  const overDebit = direction === 'DEBIT' && amountPaise !== null && amountPaise > available;
  const valid = audit !== null && amountPaise !== null && amountPaise > 0 && reason.trim().length >= 3;

  async function submit() {
    if (!audit || amountPaise === null) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const ref = externalRef.trim();
    const payload = {
      user_id: audit.customer.id,
      direction,
      amount_paise: amountPaise,
      reason: reason.trim(),
      external_ref: ref || undefined,
    };
    const sig = JSON.stringify(payload);
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    try {
      const res = await fetch('/api/admin/wallet/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ...payload, idempotency_key: keyRef.current.key }),
      });
      if (res.ok) {
        keyRef.current = null;
        const data = (await res.json().catch(() => null)) as {
          idempotent_replay?: boolean;
          direction?: string;
          amount_paise?: number;
        } | null;
        setNotice(formatWalletAdjustmentOutcome(data, direction, amountPaise));
        setAmount('');
        setReason('');
        setExternalRef('');
        await loadAudit(`user_id=${encodeURIComponent(audit.customer.id)}`);
        onAdjusted?.();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      const code = body?.error?.code;
      if (res.status === 402 || code === 'INSUFFICIENT_WALLET_BALANCE') {
        setError('Insufficient available balance for this debit. Locked escrow cannot be debited.');
      } else {
        setError(body?.error?.message ?? 'Wallet adjustment failed.');
      }
    } catch {
      setError('Network error while adjusting the wallet.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-wallet-title"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-md bg-white p-4 shadow-lg"
      >
        <h2 id="manual-wallet-title" className="font-display text-xl font-extrabold">
          Manual Wallet Adjust
        </h2>

        <div role="alert" className="mt-3 rounded-md border-2 border-red-700 bg-red-600 p-3 text-sm font-bold text-white">
          <p>{DEBIT_FIRST_SOP_BANNER}</p>
          <p className="mt-1 font-semibold">
            Personal UPI refunds for PG orders are prohibited. Debits apply strictly to available_balance_paise, never
            locked_balance_paise.
          </p>
        </div>

        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void loadAudit(lookupQuery(term));
          }}
        >
          <label className="flex flex-1 flex-col text-xs font-bold">
            Customer phone or user id
            <input
              type="text"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="+919876543210 or user id"
              className={input}
            />
          </label>
          <button type="submit" disabled={loading} className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
            {loading ? 'Loading…' : 'Look Up'}
          </button>
        </form>

        {audit ? (
          <section className="mt-3 space-y-2" aria-label="Wallet summary">
            <p className="text-sm">
              <span className="font-bold">{audit.customer.full_name ?? '—'}</span>{' '}
              <span className="text-muted">{audit.customer.phone}</span>
            </p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <p className="rounded-md bg-pale-green p-2">
                Available Balance: <span className="font-bold">{formatInr(available)}</span>
              </p>
              <p className="rounded-md bg-pale-yellow p-2">
                Locked Escrow (non-debitable): <span className="font-bold">{formatInr(locked)}</span>
              </p>
            </div>
            <div className="max-h-48 overflow-y-auto rounded-md border border-line">
              {audit.transactions.length === 0 ? (
                <p className="p-2 text-sm text-muted">No wallet transactions yet.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="px-2 py-1">Type</th>
                      <th className="px-2 py-1">Amount</th>
                      <th className="px-2 py-1">Avail. after</th>
                      <th className="px-2 py-1">Locked after</th>
                      <th className="px-2 py-1">Reason / Ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.transactions.map((t) => (
                      <tr key={t.id} className="border-t border-line">
                        <td className="px-2 py-1 font-bold">{t.txn_type}</td>
                        <td className="px-2 py-1">{formatInr(t.amount_paise)}</td>
                        <td className="px-2 py-1">{formatInr(t.available_after_paise)}</td>
                        <td className="px-2 py-1">{formatInr(t.locked_after_paise)}</td>
                        <td className="px-2 py-1">
                          {t.reason ?? ''}
                          {t.external_ref ? <span className="text-muted"> · {t.external_ref}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col text-xs font-bold">
                Direction
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value === 'CREDIT' ? 'CREDIT' : 'DEBIT')}
                  className={input}
                >
                  <option value="DEBIT">DEBIT — Admin Manual Debit (e.g. before PG Dashboard Normal Refund)</option>
                  <option value="CREDIT">CREDIT — Admin Manual Credit</option>
                </select>
              </label>
              <label className="flex flex-col text-xs font-bold">
                Amount (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className={input}
                />
              </label>
            </div>
            {amount.trim() !== '' ? (
              amountPaise === null ? (
                <p className="text-xs font-semibold text-cutoff">Enter a valid amount with at most 2 decimals.</p>
              ) : (
                <p className="text-xs text-muted">
                  = {formatInr(amountPaise)} ({amountPaise} paise)
                </p>
              )
            ) : null}
            {overDebit ? (
              <p role="alert" className="text-xs font-semibold text-cutoff">
                Debit exceeds available balance ({formatInr(available)}).
              </p>
            ) : null}
            <label className="flex flex-col text-xs font-bold">
              Reason (required, min 3 characters)
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className={input} />
            </label>
            <label className="flex flex-col text-xs font-bold">
              External ref (PG / UPI Reference ID, optional)
              <input type="text" value={externalRef} onChange={(e) => setExternalRef(e.target.value)} maxLength={120} className={input} />
            </label>
          </section>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}
        {notice ? (
          notice.isReplay ? (
            <p role="alert" className="mt-3 rounded-md border-2 border-amber-700 bg-amber-100 p-2 text-sm font-bold text-amber-950">
              {notice.message}
            </p>
          ) : (
            <p role="status" className="mt-3 rounded-md bg-pale-green p-2 text-sm font-semibold">
              {notice.message}
            </p>
          )
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-line px-4 py-2 text-sm font-bold">
            Close
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || submitting}
            className="rounded-md bg-forest px-4 py-2 text-sm font-bold text-white disabled:bg-disabled"
          >
            {submitting ? 'Submitting…' : direction === 'DEBIT' ? 'Apply Debit' : 'Apply Credit'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ManualWalletModal;
