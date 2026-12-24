import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ProfileClient } from '@/components/storefront/ProfileClient';
import { getCurrentSession } from '@/server/auth/guards';
import { checkAccountDeletionBlockers } from '@/server/domain/account.service';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My profile · Eggscellent' };

export default async function ProfilePage() {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          The profile page is available to customer accounts only.
        </p>
      </section>
    );
  }
  const blockersResult = await checkAccountDeletionBlockers(result.session.userId);
  return (
    <section className="storefront-section flex flex-col gap-4">
      <ProfileClient initialBlockers={blockersResult.blockers} />
    </section>
  );
}
