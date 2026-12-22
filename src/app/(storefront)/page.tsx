import Link from 'next/link';
import { ProductCard } from '@/components/storefront/ProductCard';
import { listPublicCatalog } from '@/server/domain/catalog.service';
import { getCmsBanners } from '@/server/domain/storefront.service';

export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawCategory = Array.isArray(params.category) ? params.category[0] : params.category;
  const category = rawCategory?.trim().slice(0, 64) || undefined;

  const [products, allProducts, banners] = await Promise.all([
    listPublicCatalog({ category }),
    category ? listPublicCatalog() : Promise.resolve(null),
    getCmsBanners(),
  ]);
  const categories = [...new Set((allProducts ?? products).map((p) => p.category))];
  const text = (key: string) => banners.find((b) => b.key === key)?.text;
  const announcement = text('announcement_bar');

  const pill = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-pill border px-4 text-sm font-semibold ${
      active ? 'border-forest bg-forest text-white' : 'border-line bg-white text-forest'
    }`;

  return (
    <>
      {announcement && (
        <p className="bg-pale-yellow px-4 py-2 text-center text-xs font-semibold text-forest">{announcement}</p>
      )}
      <section className="storefront-section">
        <h1 className="storefront-hero-title text-forest">
          {text('hero_headline') ?? 'Fresh eggs, delivered to your door.'}
        </h1>
        <p className="mt-3 text-sm text-muted">
          {text('hero_subheadline') ?? 'Eggs from Sahasra Group, delivered in Telangana.'}
        </p>
      </section>
      <section className="px-4 pb-6">
        {categories.length > 0 && (
          <nav aria-label="Categories" className="mb-4 flex flex-wrap gap-2">
            <Link href="/" className={pill(!category)}>
              All
            </Link>
            {categories.map((c) => (
              <Link key={c} href={`/?category=${encodeURIComponent(c)}`} className={pill(c === category)}>
                {c}
              </Link>
            ))}
          </nav>
        )}
        {products.length === 0 ? (
          <p className="rounded-[16px] border border-line bg-white p-6 text-center text-sm text-muted">
            No products are available right now. Please check back soon.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
