import { requireRole } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function DeliveryPage() {
  const session = await requireRole(['DELIVERY_PARTNER']);
  return (
    <main className="min-w-[320px]">
      <h1 className="font-display text-xl font-extrabold">Hello, {session.fullName}</h1>
      <p className="mt-2 text-sm text-muted">Your shifts and deliveries will appear here.</p>
      <button
        type="button"
        disabled
        className="mt-4 min-h-11 min-w-11 w-full rounded-md bg-forest px-4 text-sm font-bold text-white opacity-60"
      >
        Start shift (coming soon)
      </button>
    </main>
  );
}
