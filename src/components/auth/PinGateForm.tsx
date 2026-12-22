'use client';

import { useEffect, useState, type FormEvent } from 'react';

/** `mm:ss`, clamped at `00:00`. */
export function formatLockoutRemaining(ms: number): string {
  const totalSeconds = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: { attempts_remaining?: number; locked_until?: string | null } };
}

const BUTTON_CLASS =
  'min-h-11 w-full rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';

export function PinGateForm({ onRestart }: { onRestart?: () => void }) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsRestart, setNeedsRestart] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (lockedUntil === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lockedUntil]);

  const remainingMs = lockedUntil === null ? 0 : lockedUntil - now;
  const locked = remainingMs > 0;

  function restart() {
    if (onRestart) onRestart();
    else window.location.assign('/login');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || locked || !/^\d{6}$/.test(pin)) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/pin/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const redirectTo = (body as { redirect_to?: unknown } | null)?.redirect_to;
        window.location.assign(typeof redirectTo === 'string' ? redirectTo : '/');
        return;
      }
      const err = (body as ApiErrorBody | null)?.error;
      setPin('');
      if (err?.code === 'INVALID_PIN') {
        const left = err.details?.attempts_remaining;
        setError(typeof left === 'number' ? `Incorrect PIN. ${left} attempt(s) remaining.` : 'Incorrect PIN.');
      } else if (err?.code === 'PIN_LOCKED') {
        const until = err.details?.locked_until ? Date.parse(err.details.locked_until) : NaN;
        setError('Too many attempts. PIN entry is locked.');
        setNeedsRestart(true);
        if (!Number.isNaN(until)) {
          setNow(Date.now());
          setLockedUntil(until);
        }
      } else if (err?.code === 'INVALID_PIN_GATE' || err?.code === 'ACCOUNT_INACTIVE') {
        setError(err.message ?? 'Sign-in session expired. Please start again.');
        setNeedsRestart(true);
      } else {
        setError(err?.message ?? 'Something went wrong. Please try again.');
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
      <div className="space-y-1">
        <h2 className="font-display text-xl font-bold text-forest">Enter your staff PIN</h2>
        <p className="text-sm text-muted">Enter the 6-digit PIN issued to you.</p>
      </div>
      <label htmlFor="staff-pin" className="text-sm font-semibold text-forest">
        6-digit PIN
      </label>
      <input
        id="staff-pin"
        name="pin"
        type="password"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        autoComplete="off"
        required
        value={pin}
        disabled={locked}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
        className="min-h-11 rounded-[16px] border border-line bg-white px-4 text-lg tracking-[0.4em] text-forest focus:shadow-[0_0_0_3px_rgba(10,54,34,0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      />
      {error ? (
        <p role="alert" className="rounded-[16px] bg-locked px-3 py-2 text-sm text-cutoff">
          {error}
        </p>
      ) : null}
      {locked ? (
        <p aria-live="polite" className="text-sm font-semibold text-cutoff">
          Try again in {formatLockoutRemaining(remainingMs)}
        </p>
      ) : null}
      <button type="submit" disabled={submitting || locked || pin.length !== 6} className={BUTTON_CLASS}>
        {submitting ? 'Verifying…' : 'Verify PIN'}
      </button>
      {needsRestart ? (
        <button
          type="button"
          onClick={restart}
          className="min-h-11 w-full rounded-[19px] border border-line bg-white px-4 text-sm font-semibold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        >
          Back to phone login
        </button>
      ) : null}
    </form>
  );
}
