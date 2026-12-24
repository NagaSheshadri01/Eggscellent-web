import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DEFAULT_DOORSTEP_NOTICE } from '@/components/storefront/CheckoutClient';
import { SubscriptionsClient } from '@/components/storefront/SubscriptionsClient';
import { getCurrentSession } from '@/server/auth/guards';
import { getCmsBanners, getPolicyDocumentBySlug } from '@/server/domain/storefront.service';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My Subscriptions · Eggscellent' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ subscribe?: string | string[] }>;
}) {
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  if (result.session.role !== 'CUSTOMER') {
    return (
      <section className="storefront-section">
        <p className="rounded-[16px] border border-line bg-white p-4 text-sm text-muted">
          Subscriptions are available to customer accounts only.
        </p>
      </section>
    );
  }

  const [banners, terms, params] = await Promise.all([
    getCmsBanners(),
    getPolicyDocumentBySlug('terms'),
    searchParams,
  ]);
  const doorstepNotice =
    banners.find((b) => b.key === 'doorstep_rejection_notice')?.text.trim() || DEFAULT_DOORSTEP_NOTICE;
  const termsPolicyVersion = terms ? `v${terms.updatedAt.slice(0, 10)}` : 'v1';
  const raw = Array.isArray(params.subscribe) ? params.subscribe[0] : params.subscribe;
  const initialSubscribeVariantId = raw && UUID_RE.test(raw) ? raw : undefined;

  return (
    <section className="storefront-section flex flex-col gap-4">
      <SubscriptionsClient
        doorstepNotice={doorstepNotice}
        termsPolicyVersion={termsPolicyVersion}
        {...(initialSubscribeVariantId ? { initialSubscribeVariantId } : {})}
      />
    </section>
  );
}
