'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maskIndianPhone, normalizeIndianPhone } from '@/shared/utils/phone';
import { PinGateForm } from './PinGateForm';

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-script';
const RESEND_COOLDOWN_MS = 30_000;

type Step = 'phone' | 'otp' | 'pin' | 'consent';

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: { attempts_remaining?: number } };
}

const PRIMARY_BUTTON =
  'min-h-11 w-full rounded-[19px] bg-forest px-4 text-sm font-semibold text-white hover:bg-forest-hover disabled:bg-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const SECONDARY_BUTTON =
  'min-h-11 rounded-[19px] border border-line bg-white px-4 text-sm font-semibold text-forest hover:bg-pale-green disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const INPUT_CLASS =
  'min-h-11 w-full rounded-[16px] border border-line bg-white px-4 text-base text-forest focus:shadow-[0_0_0_3px_rgba(10,54,34,0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
const CHECKBOX_CLASS =
  'mt-0.5 h-5 w-5 shrink-0 accent-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';

async function readBody(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

function errorOf(body: unknown): ApiErrorBody['error'] {
  return (body as ApiErrorBody | null)?.error;
}

function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-[16px] bg-locked px-3 py-2 text-sm text-cutoff">
      {message}
    </p>
  );
}

function loadTurnstileScript(): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }
    let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = TURNSTILE_SCRIPT_ID;
      script.src = TURNSTILE_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    const onLoad = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile unavailable')));
    const onError = () => reject(new Error('Turnstile failed to load'));
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
  });
}

// ---------------------------------------------------------------- Step 3

export function UnbundledConsentStep({ onDone }: { onDone: () => void }) {
  const [fullName, setFullName] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!acceptTerms || submitting) return;
    setSubmitting(true);
    setError(null);
    const trimmedName = fullName.trim();
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(trimmedName ? { full_name: trimmedName } : {}),
          accept_terms: { policy_version: 'v1' },
          marketing_whatsapp_opt_in: whatsappOptIn,
        }),
      });
      if (!res.ok) {
        setError(errorOf(await readBody(res))?.message ?? 'Could not save your preferences. Please try again.');
        return;
      }
      onDone();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="space-y-1">
        <h2 className="font-display text-xl font-bold text-forest">Welcome to Eggscellent</h2>
        <p className="text-sm text-muted">A couple of quick details before you start.</p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="consent-full-name" className="text-sm font-semibold text-forest">
          Full name <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id="consent-full-name"
          name="full_name"
          type="text"
          autoComplete="name"
          maxLength={100}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>
      <div className="flex min-h-11 items-start gap-3">
        <input
          id="consent-terms"
          name="accept_terms"
          type="checkbox"
          required
          checked={acceptTerms}
          onChange={(e) => setAcceptTerms(e.target.checked)}
          className={CHECKBOX_CLASS}
        />
        <label htmlFor="consent-terms" className="text-sm text-forest">
          I agree to the{' '}
          <Link href="/policies/terms" target="_blank" className="font-semibold underline">
            Terms &amp; Conditions
          </Link>{' '}
          and{' '}
          <Link href="/policies/privacy" target="_blank" className="font-semibold underline">
            Privacy Policy
          </Link>
        </label>
      </div>
      <div className="flex min-h-11 items-start gap-3">
        <input
          id="consent-whatsapp"
          name="marketing_whatsapp_opt_in"
          type="checkbox"
          checked={whatsappOptIn}
          onChange={(e) => setWhatsappOptIn(e.target.checked)}
          className={CHECKBOX_CLASS}
        />
        <label htmlFor="consent-whatsapp" className="text-sm text-forest">
          Receive promotional offers &amp; updates on WhatsApp{' '}
          <span className="text-muted">(optional)</span>
        </label>
      </div>
      <ErrorText message={error} />
      <button type="submit" disabled={!acceptTerms || submitting} className={PRIMARY_BUTTON}>
        {submitting ? 'Saving…' : 'Continue'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------- Main form

export function OtpLoginForm({
  turnstileSiteKey,
  initialStep,
}: {
  turnstileSiteKey: string;
  initialStep: 'phone' | 'pin';
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep);
  const [phoneInput, setPhoneInput] = useState('');
  const [phone, setPhone] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(
    turnstileSiteKey ? null : 'Security check is not configured. Please try again later.',
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const widgetContainer = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (step !== 'phone' || !turnstileSiteKey) return;
    let cancelled = false;
    loadTurnstileScript()
      .then((api) => {
        if (cancelled || !widgetContainer.current) return;
        widgetId.current = api.render(widgetContainer.current, {
          sitekey: turnstileSiteKey,
          action: 'otp_request',
          callback: (token) => {
            setTurnstileToken(token);
            setTurnstileError(null);
          },
          'expired-callback': () => setTurnstileToken(null),
          'error-callback': () => {
            setTurnstileToken(null);
            setTurnstileError('Security check failed. Please refresh and try again.');
          },
        });
      })
      .catch(() => {
        if (!cancelled) setTurnstileError('Security check could not load. Please check your connection.');
      });
    return () => {
      cancelled = true;
      if (widgetId.current !== undefined) window.turnstile?.remove(widgetId.current);
      widgetId.current = undefined;
      setTurnstileToken(null);
    };
  }, [step, turnstileSiteKey]);

  useEffect(() => {
    if (step !== 'otp') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step]);

  const resendRemaining = Math.max(0, Math.ceil((resendAt - now) / 1000));

  function goToPin() {
    setStep('pin');
    window.history.replaceState(null, '', '/login?step=pin');
  }

  function finish(redirectTo: string) {
    router.push(redirectTo);
    router.refresh();
  }

  function restart() {
    setStep('phone');
    setOtp('');
    setDevOtp(null);
    setChallengeId('');
    setError(null);
    window.history.replaceState(null, '', '/login');
  }

  async function handleRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const normalized = normalizeIndianPhone(phoneInput);
    if (!normalized) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!turnstileToken) {
      setError('Please complete the security check.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/otp/request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: normalized, turnstile_token: turnstileToken }),
      });
      const body = await readBody(res);
      if (!res.ok) {
        setError(errorOf(body)?.message ?? 'Could not send the code. Please try again.');
        setTurnstileToken(null);
        if (widgetId.current !== undefined) window.turnstile?.reset(widgetId.current);
        return;
      }
      const data = body as { challenge_id?: unknown; dev_otp?: unknown } | null;
      if (typeof data?.challenge_id !== 'string') {
        setError('Unexpected response. Please try again.');
        return;
      }
      setPhone(normalized);
      setChallengeId(data.challenge_id);
      setDevOtp(typeof data.dev_otp === 'string' ? data.dev_otp : null);
      setOtp('');
      const current = Date.now();
      setNow(current);
      setResendAt(current + RESEND_COOLDOWN_MS);
      setStep('otp');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !/^\d{6}$/.test(otp)) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge_id: challengeId, phone, otp }),
      });
      const body = await readBody(res);
      if (!res.ok) {
        const err = errorOf(body);
        const left = err?.details?.attempts_remaining;
        setOtp('');
        setError(
          `${err?.message ?? 'Verification failed.'}${typeof left === 'number' ? ` ${left} attempt(s) remaining.` : ''}`,
        );
        return;
      }
      const data = body as { pin_required?: unknown; redirect_to?: unknown } | null;
      if (data?.pin_required === true) {
        goToPin();
        return;
      }
      const redirectTo = typeof data?.redirect_to === 'string' ? data.redirect_to : '/';
      const meRes = await fetch('/api/me', { cache: 'no-store', credentials: 'same-origin' });
      const me = (await readBody(meRes)) as { user?: { terms_accepted_at?: string | null } } | null;
      if (meRes.ok && me?.user && me.user.terms_accepted_at === null) {
        setStep('consent');
        return;
      }
      finish(redirectTo);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleResend() {
    if (resendRemaining > 0) return;
    setOtp('');
    setDevOtp(null);
    setError(null);
    setStep('phone');
  }

  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-line bg-white p-4">
      {step === 'phone' ? (
        <form onSubmit={handleRequest} className="flex flex-col gap-3" noValidate>
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-extrabold text-forest">Sign in</h1>
            <p className="text-sm text-muted">We&apos;ll send a 6-digit code to your mobile number.</p>
          </div>
          <label htmlFor="login-phone" className="text-sm font-semibold text-forest">
            Mobile number
          </label>
          <div className="flex items-center gap-2">
            <span className="inline-flex min-h-11 items-center rounded-[16px] bg-pale-green px-3 text-sm font-semibold text-forest">
              +91
            </span>
            <input
              id="login-phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={10}
              placeholder="10-digit mobile"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className={INPUT_CLASS}
            />
          </div>
          <div ref={widgetContainer} className="min-h-[65px]" />
          <ErrorText message={turnstileError} />
          <ErrorText message={error} />
          <button
            type="submit"
            disabled={submitting || !turnstileToken || phoneInput.length !== 10}
            className={PRIMARY_BUTTON}
          >
            {submitting ? 'Sending…' : 'Send OTP'}
          </button>
        </form>
      ) : null}

      {step === 'otp' ? (
        <form onSubmit={handleVerify} className="flex flex-col gap-3" noValidate>
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-extrabold text-forest">Enter code</h1>
            <p className="text-sm text-muted">Sent to {maskIndianPhone(phone)}</p>
          </div>
          {devOtp ? (
            <p className="rounded-[16px] bg-pale-yellow px-3 py-2 text-sm text-forest">
              Development code: <strong className="font-mono tracking-widest">{devOtp}</strong>
            </p>
          ) : null}
          <label htmlFor="login-otp" className="text-sm font-semibold text-forest">
            6-digit code
          </label>
          <input
            id="login-otp"
            name="otp"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            autoComplete="one-time-code"
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className={`${INPUT_CLASS} tracking-[0.4em]`}
          />
          <ErrorText message={error} />
          <button type="submit" disabled={submitting || otp.length !== 6} className={PRIMARY_BUTTON}>
            {submitting ? 'Verifying…' : 'Verify'}
          </button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={handleResend} disabled={resendRemaining > 0} className={SECONDARY_BUTTON}>
              {resendRemaining > 0 ? `Resend in ${resendRemaining}s` : 'Resend code'}
            </button>
            <button type="button" onClick={restart} className={SECONDARY_BUTTON}>
              Change number
            </button>
          </div>
        </form>
      ) : null}

      {step === 'pin' ? <PinGateForm onRestart={restart} /> : null}

      {step === 'consent' ? <UnbundledConsentStep onDone={() => finish('/')} /> : null}
    </div>
  );
}
