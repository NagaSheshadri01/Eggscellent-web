import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

const SUPER_ADMIN_LINKS = [
  { href: '/admin/disputes', label: 'Disputes' },
  { href: '/admin/settings', label: 'Settings' },
  { href: '/admin/staff', label: 'Staff & COD' },
  { href: '/admin/deletions', label: 'Deletions' },
  { href: '/admin/campaigns', label: 'Campaigns' },
  { href: '/admin/automation', label: 'Automation' },
] as const;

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
              <Link href="/admin/catalog" className={linkClass}>
                Catalog
              </Link>
              {isSuperAdmin
                ? SUPER_ADMIN_LINKS.map((l) => (
                    <Link key={l.href} href={l.href} className={linkClass}>
                      {l.label}
                    </Link>
                  ))
                : null}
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
