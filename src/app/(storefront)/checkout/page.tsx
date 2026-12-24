import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CheckoutClient, DEFAULT_DOORSTEP_NOTICE } from '@/components/storefront/CheckoutClient';
import { getCurrentSession } from '@/server/auth/guards';
import { isStubPaymentAllowed } from '@/server/integrations/payment.adapter';
import { getCmsBanners, getPolicyDocumentBySlug } from '@/server/domain/storefront.service';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Checkout · Eggscellent' };

export default async function CheckoutPage() {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          Checkout is available to customer accounts only.
        </p>
      </section>
    );
  }

  const [banners, terms] = await Promise.all([getCmsBanners(), getPolicyDocumentBySlug('terms')]);
  const doorstepNotice =
    banners.find((b) => b.key === 'doorstep_rejection_notice')?.text.trim() || DEFAULT_DOORSTEP_NOTICE;
  const termsPolicyVersion = terms ? `v${terms.updatedAt.slice(0, 10)}` : 'v1';
  const isStubPaymentEnabled = isStubPaymentAllowed();

  return (
    <section className="storefront-section flex flex-col gap-4">
      <CheckoutClient
        doorstepNotice={doorstepNotice}
        termsPolicyVersion={termsPolicyVersion}
        isStubPaymentEnabled={isStubPaymentEnabled}
      />
    </section>
  );
}
