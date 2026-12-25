'use client';

import { useState } from 'react';
import type { listPendingAccountDeletions } from '@/server/domain/admin-staff.service';
import { formatInr } from '@/shared/utils/money';

export type DeletionRequest = Awaited<ReturnType<typeof listPendingAccountDeletions>>['requests'][number];

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';

export function DeletionWarningBanner({ warningBanner }: { warningBanner: string }) {
  return (
    <div role="alert" className="rounded-md border-2 border-cutoff bg-locked p-3 text-sm font-bold text-cutoff">
      {warningBanner}
    </div>
  );
}

export function DeletionRequestCard({
  request,
  onApprove,
}: {
  request: DeletionRequest;
  onApprove?: (request: DeletionRequest) => void;
}) {
  return (
    <article data-request-id={request.id} className="rounded-md border border-line bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-lg font-extrabold">{request.full_name}</h2>
        <span className="text-sm text-muted">{request.phone}</span>
        {request.cod_blocked === true ? (
          <span className="rounded-md bg-locked px-2 py-0.5 text-xs font-bold text-cutoff">COD Blocked (Abuse Hash Retained)</span>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted">Requested: {String(request.deletion_requested_at ?? '')}</p>
      {request.cod_blocked === true ? (
        <p className="mt-1 text-xs text-muted">
          No raw PII is stored after approval — only a salted HMAC hash of the phone number is retained to enforce the COD restriction.
        </p>
      ) : null}
      {request.blockers.length > 0 ? (
        <ul className="mt-2 space-y-1 text-sm" aria-label="Deletion blockers">
          {request.blockers.map((b) => (
            <li key={b.code} className="rounded-md bg-locked p-2 text-cutoff">
              <span className="font-bold">{b.code}</span>
              {'count' in b ? <span> ({b.count})</span> : null}
              {'total_balance_paise' in b ? (
                <span>
                  {' '}
                  — available {formatInr(b.available_balance_paise)}, locked {formatInr(b.locked_balance_paise)}, total{' '}
                  {formatInr(b.total_balance_paise)}
                </span>
              ) : null}
              <span>: {b.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm font-semibold text-forest">No blockers.</p>
      )}
      <div className="mt-3">
        <button type="button" className={btnPrimary} disabled={!request.can_approve} onClick={() => onApprove?.(request)}>
          Approve &amp; Anonymize
        </button>
      </div>
    </article>
  );
}

export function DeletionApprovalModal({
  request,
  warningBanner,
  confirmed = false,
  submitting = false,
  error = null,
  successMessage = null,
  onConfirmedChange,
  onSubmit,
  onClose,
}: {
  request: Pick<DeletionRequest, 'id' | 'full_name' | 'cod_blocked'>;
  warningBanner: string;
  confirmed?: boolean;
  submitting?: boolean;
  error?: string | null;
  successMessage?: string | null;
  onConfirmedChange?: (checked: boolean) => void;
  onSubmit?: () => void;
  onClose?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="deletion-approve-title" className="w-full max-w-md rounded-md bg-white p-4 shadow-lg">
        <h2 id="deletion-approve-title" className="font-display text-lg font-extrabold">
          Approve deletion: {request.full_name}
        </h2>
        <div className="mt-2">
          <DeletionWarningBanner warningBanner={warningBanner} />
        </div>
        {successMessage ? (
          <p role="status" className="mt-3 rounded-md bg-pale-green p-2 text-sm font-semibold text-forest">
            {successMessage}
          </p>
        ) : (
          <label className="mt-3 flex items-start gap-2 text-sm font-semibold">
            <input type="checkbox" checked={confirmed} onChange={(e) => onConfirmedChange?.(e.target.checked)} className="mt-1" />
            I confirm no PG bank refund or manual wallet debit occurred for this customer within the last 14 days.
          </label>
        )}
        {error ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>
            {successMessage ? 'Done' : 'Cancel'}
          </button>
          {successMessage ? null : (
            <button type="button" className={btnPrimary} disabled={!confirmed || submitting} onClick={onSubmit}>
              {submitting ? 'Approving…' : 'Permanently Approve & Anonymize'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminDeletionsClient({
  initialRequests,
  warningBanner,
}: {
  initialRequests: readonly DeletionRequest[];
  warningBanner: string;
}) {
  const [requests, setRequests] = useState<readonly DeletionRequest[]>(initialRequests);
  const [selected, setSelected] = useState<DeletionRequest | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const close = () => {
    setSelected(null);
    setConfirmed(false);
    setError(null);
    setSuccess(null);
  };

  const submit = async () => {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/deletions/${selected.id}/approve`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_no_recent_pg_refund_or_debit: true }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        setError(`${body?.error?.code ?? 'ERROR'}: ${body?.error?.message ?? 'Request failed.'}`);
        return;
      }
      const data = (await res.json().catch(() => null)) as { cod_blocked_hash_stored?: boolean } | null;
      setSuccess(
        data?.cod_blocked_hash_stored
          ? 'Account anonymized. A salted COD restriction hash was stored.'
          : 'Account anonymized. No restriction hash was stored.',
      );
      const list = await fetch('/api/admin/deletions', { cache: 'no-store', credentials: 'same-origin' });
      if (list.ok) {
        const next = (await list.json()) as { requests: DeletionRequest[] };
        setRequests(next.requests);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">Account Deletion Requests</h1>
      <DeletionWarningBanner warningBanner={warningBanner} />
      {requests.length === 0 ? <p className="text-sm text-muted">No pending deletion requests.</p> : null}
      <div className="space-y-3">
        {requests.map((r) => (
          <DeletionRequestCard
            key={r.id}
            request={r}
            onApprove={(req) => {
              setSelected(req);
              setConfirmed(false);
              setError(null);
              setSuccess(null);
            }}
          />
        ))}
      </div>
      {selected ? (
        <DeletionApprovalModal
          request={selected}
          warningBanner={warningBanner}
          confirmed={confirmed}
          submitting={submitting}
          error={error}
          successMessage={success}
          onConfirmedChange={setConfirmed}
          onSubmit={() => void submit()}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
