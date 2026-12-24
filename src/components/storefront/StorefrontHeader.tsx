'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatInr } from '@/shared/utils/money';
import { maskIndianPhone } from '@/shared/utils/phone';
import { useCart } from './CartProvider';
import { NotificationDrawer } from './NotificationDrawer';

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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { totalQuantity } = useCart();

  const setUnread = useCallback((count: number) => {
    setMe((prev) => (prev.status === 'authenticated' ? { ...prev, unread: count } : prev));
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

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
            {me.user.role === 'CUSTOMER' ? (
              <Link href="/profile" className={`${touch} max-w-[96px] truncate font-semibold text-forest`}>
                {me.user.full_name.trim() || maskIndianPhone(me.user.phone)}
              </Link>
            ) : (
              <span className="max-w-[96px] truncate font-semibold text-forest">
                {me.user.full_name.trim() || maskIndianPhone(me.user.phone)}
              </span>
            )}
            {me.user.role === 'CUSTOMER' && me.availablePaise !== null && (
              <Link
                href="/wallet"
                className="rounded-pill bg-pale-green px-3 py-1 text-xs font-bold text-forest"
              >
                {formatInr(me.availablePaise, { suppressZeroDecimals: true })}
              </Link>
            )}
            {me.user.role === 'CUSTOMER' && (
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-label={`Notifications, ${me.unread} unread`}
                aria-expanded={drawerOpen}
                className={`${touch} relative rounded-[18px] text-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold`}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.7 21a2 2 0 0 1-3.4 0" />
                </svg>
                {me.unread > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 top-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1 text-[11px] font-extrabold text-forest"
                  >
                    {me.unread}
                  </span>
                )}
              </button>
            )}
            <button type="button" onClick={signOut} className={`${touch} px-2 font-semibold text-forest underline`}>
              Sign Out
            </button>
          </>
        )}
      </nav>
      {me.status === 'authenticated' && me.user.role === 'CUSTOMER' && (
        <NotificationDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          unreadCount={me.unread}
          onUnreadCountChange={setUnread}
        />
      )}
    </header>
  );
}
