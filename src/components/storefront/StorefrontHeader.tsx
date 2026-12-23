'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatInr } from '@/shared/utils/money';
import { maskIndianPhone } from '@/shared/utils/phone';
import { useCart } from './CartProvider';

interface MeUser {
  full_name: string;
  phone: string;
  role: string;
}

type MeState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: MeUser; availablePaise: number | null; unread: number };

interface MeResponse {
  authenticated?: boolean;
  user?: MeUser;
  wallet_summary?: { available_balance_paise: number } | null;
  unread_notifications?: number;
}

const touch = 'inline-flex min-h-11 min-w-11 items-center justify-center';

export function StorefrontHeader() {
  const [me, setMe] = useState<MeState>({ status: 'loading' });
  const { totalQuantity } = useCart();

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch('/api/me', { cache: 'no-store', signal: controller.signal });
        const data = (await res.json()) as MeResponse;
        if (data.authenticated && data.user) {
          setMe({
            status: 'authenticated',
            user: data.user,
            availablePaise: data.wallet_summary?.available_balance_paise ?? null,
            unread: data.unread_notifications ?? 0,
          });
        } else {
          setMe({ status: 'anonymous' });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.warn('Session hydration failed', error instanceof Error ? error.name : 'unknown');
          setMe({ status: 'anonymous' });
        }
      }
    })();
    return () => controller.abort();
  }, []);

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch (error) {
      console.warn('Sign out failed', error instanceof Error ? error.name : 'unknown');
    }
    setMe({ status: 'anonymous' });
    window.location.reload();
  }, []);

  return (
    <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-white px-4 py-2 shadow-header">
      <Link href="/" className={`${touch} font-display text-lg font-extrabold text-forest`}>
        Eggscellent
      </Link>
      <nav className="flex items-center gap-2 text-sm" aria-label="Account">
        <Link
          href="/checkout"
          aria-label={`Cart, ${totalQuantity} ${totalQuantity === 1 ? 'item' : 'items'}`}
          className={`${touch} gap-2 rounded-[18px] bg-forest px-3 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold`}
        >
          <span aria-hidden="true">Cart</span>
          <span
            aria-hidden="true"
            className="flex h-6 min-w-6 items-center justify-center rounded-full bg-gold px-1 text-xs font-extrabold text-forest"
          >
            {totalQuantity}
          </span>
        </Link>
        {me.status === 'anonymous' && (
          <Link href="/login" className={`${touch} rounded-pill bg-gold px-4 font-bold text-forest`}>
            Sign In
          </Link>
        )}
        {me.status === 'authenticated' && (
          <>
            <span className="max-w-[96px] truncate font-semibold text-forest">
              {me.user.full_name.trim() || maskIndianPhone(me.user.phone)}
            </span>
            {me.user.role === 'CUSTOMER' && me.availablePaise !== null && (
              <span className="rounded-pill bg-pale-green px-3 py-1 text-xs font-bold text-forest">
                {formatInr(me.availablePaise, { suppressZeroDecimals: true })}
              </span>
            )}
            {me.unread > 0 && (
              <span
                aria-label={`${me.unread} unread notifications`}
                className="flex h-6 min-w-6 items-center justify-center rounded-full bg-gold px-1 text-xs font-bold text-forest"
              >
                {me.unread}
              </span>
            )}
            <button type="button" onClick={signOut} className={`${touch} px-2 font-semibold text-forest underline`}>
              Sign Out
            </button>
          </>
        )}
      </nav>
    </header>
  );
}
