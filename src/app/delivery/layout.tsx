import type { ReactNode } from 'react';
import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function DeliveryLayout({ children }: { children: ReactNode }) {
  const session = await requireRole(['DELIVERY_PARTNER']);
  return (
    <div className="min-h-screen min-w-[320px] bg-cream text-forest">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 shadow-header">
        <p className="font-display text-base font-extrabold">Delivery Partner</p>
        <span className="flex min-h-11 min-w-11 items-center justify-center rounded-md bg-pale-green px-3 text-xs font-bold">
          {session.fullName}
        </span>
      </header>
      <div className="p-4">{children}</div>
    </div>
  );
}
