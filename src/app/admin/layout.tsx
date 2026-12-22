import type { ReactNode } from 'react';
import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

const MODULES = ['Orders', 'Catalog', 'Customers', 'Delivery', 'Finance', 'Settings'];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  return (
    <div className="min-h-screen bg-cream text-forest">
      <header className="flex items-center justify-between border-b border-line bg-white px-6 py-3 shadow-header">
        <p className="font-display text-lg font-extrabold">Eggscellent Control Room</p>
        <span className="rounded-md bg-pale-green px-3 py-1 text-xs font-bold">{session.role}</span>
      </header>
      <div className="flex">
        <nav aria-label="Modules" className="hidden min-h-[calc(100vh-57px)] w-56 flex-col gap-1 border-r border-line bg-white p-4 md:flex">
          {MODULES.map((m) => (
            <span key={m} className="rounded-sm px-3 py-2 text-sm font-semibold text-muted">
              {m} <span className="text-xs">(Phase 4/5)</span>
            </span>
          ))}
        </nav>
        <div className="flex-1 p-6">{children}</div>
      </div>
    </div>
  );
}
