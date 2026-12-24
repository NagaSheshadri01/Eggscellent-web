import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  const isSuperAdmin = session.role === 'SUPER_ADMIN';
  const linkClass =
    'rounded-md px-3 py-2 text-sm font-semibold text-forest hover:bg-pale-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
  return (
    <div className="min-h-screen bg-cream text-forest">
      <header className="border-b border-line bg-white shadow-header">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <p className="font-display text-lg font-extrabold">Eggscellent Control Room</p>
            <nav aria-label="Admin modules" className="flex flex-wrap items-center gap-1">
              <Link href="/admin/orders" className={linkClass}>
                Orders
              </Link>
              <Link href="/admin/cod-shifts" className={linkClass}>
                Shift COD
              </Link>
              {isSuperAdmin ? (
                <Link href="/admin/disputes" className={linkClass}>
                  Disputes
                </Link>
              ) : null}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="rounded-md bg-pale-green px-3 py-1 text-xs font-bold">
              {isSuperAdmin ? 'Super Admin' : 'Operations Staff'}
            </span>
            <span className="font-semibold">{session.fullName}</span>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[1440px] p-4 md:p-6">{children}</div>
    </div>
  );
}
