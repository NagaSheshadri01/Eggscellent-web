import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FoodTypeMark } from '@/components/storefront/LegalMetrologyAccordion';
import { DEFAULT_DOORSTEP_NOTICE } from '@/components/storefront/CheckoutClient';
import { VariantSelector } from '@/components/storefront/VariantSelector';
import { getPublicProductBySlug } from '@/server/domain/catalog.service';
import {
  getActiveStoreLegalProfile,
  getCmsBanners,
  getConsumerCareProfile,
  getPolicyDocumentBySlug,
} from '@/server/domain/storefront.service';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getPublicProductBySlug(slug);
  if (!product) return {};
  return { title: `${product.name} · Eggscellent`, description: product.description };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [product, legalProfile, consumerCare, banners, terms] = await Promise.all([
    getPublicProductBySlug(slug),
    getActiveStoreLegalProfile(),
    getConsumerCareProfile(),
    getCmsBanners(),
    getPolicyDocumentBySlug('terms'),
  ]);
  if (!product || product.variants.length === 0) notFound();
  const doorstepNotice =
    banners.find((b) => b.key === 'doorstep_rejection_notice')?.text.trim() || DEFAULT_DOORSTEP_NOTICE;
  const termsPolicyVersion = terms ? `v${terms.updatedAt.slice(0, 10)}` : 'v1';

  return (
    <section className="storefront-section flex flex-col gap-4">
      <Link href="/" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline">
        ← Back to catalog
      </Link>
      {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized local assets */}
      <img src={product.image_url} alt={product.name} className="w-full rounded-[16px] border border-line object-cover" />
      <div className="space-y-2">
        <p className="text-sm text-forest">
          <FoodTypeMark symbol={product.food_type_symbol} />
        </p>
        <h1 className="font-display text-2xl font-extrabold text-forest">{product.name}</h1>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{product.category}</p>
        <p className="text-sm text-muted">{product.description}</p>
      </div>
      <VariantSelector
        product={product}
        legalProfile={legalProfile}
        consumerCare={consumerCare}
        doorstepNotice={doorstepNotice}
        termsPolicyVersion={termsPolicyVersion}
      />
    </section>
  );
}
