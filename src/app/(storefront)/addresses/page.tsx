import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AddressBookClient } from '@/components/storefront/AddressBookClient';
import { getCurrentSession } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My addresses · Eggscellent' };

export default async function AddressesPage() {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          The address book is available to customer accounts only.
        </p>
      </section>
    );
  }
  return (
    <section className="storefront-section flex flex-col gap-4">
      <AddressBookClient />
    </section>
  );
}
