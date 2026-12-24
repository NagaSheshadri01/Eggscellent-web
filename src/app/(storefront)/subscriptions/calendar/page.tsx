import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CalendarLedgerClient } from '@/components/storefront/CalendarLedgerClient';
import { getCurrentSession } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Delivery Calendar · Eggscellent' };

export default async function SubscriptionCalendarPage() {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          The delivery calendar is available to customer accounts only.
        </p>
      </section>
    );
  }

  return (
    <section className="storefront-section flex flex-col gap-4">
      <CalendarLedgerClient />
    </section>
  );
}
