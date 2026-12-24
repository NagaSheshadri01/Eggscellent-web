import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { WalletClient } from '@/components/storefront/WalletClient';
import { getCurrentSession } from '@/server/auth/guards';
import { isStubPaymentAllowed } from '@/server/integrations/payment.adapter';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My wallet · Eggscellent' };

export default async function WalletPage() {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          The wallet is available to customer accounts only.
        </p>
      </section>
    );
  }
  return (
    <section className="storefront-section flex flex-col gap-4">
      <WalletClient isStubPaymentEnabled={isStubPaymentAllowed()} />
    </section>
  );
}
