import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const session = await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  return (
    <main>
      <h1 className="font-display text-2xl font-extrabold">Welcome, {session.fullName}</h1>
      <p className="mt-2 text-sm text-muted">Operations modules arrive in Phase 4/5.</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {['Orders', 'Catalog', 'Customers'].map((m) => (
          <section key={m} className="rounded-md border border-line bg-white p-4">
            <h2 className="font-bold">{m}</h2>
            <p className="mt-1 text-xs text-muted">Placeholder</p>
          </section>
        ))}
      </div>
    </main>
  );
}
