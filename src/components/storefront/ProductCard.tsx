import Link from 'next/link';
import type { PublicCatalogProduct } from '@/server/domain/catalog.service';
import { formatInr } from '@/shared/utils/money';

function NonVegMark() {
  return (
    <span
      role="img"
      aria-label="Non-vegetarian"
      className="inline-flex h-4 w-4 items-center justify-center border-2 border-[#7a3e12]"
    >
      <span className="h-2 w-2 rounded-full bg-[#7a3e12]" />
    </span>
  );
}

export function ProductCard({ product }: { product: PublicCatalogProduct }) {
  const start = product.variants[0];
  const subscriptionPrices = product.variants.filter((v) => v.allow_subscription).map((v) => v.subscription_price_paise);
  const subscriptionFrom = subscriptionPrices.length > 0 ? Math.min(...subscriptionPrices) : null;

  return (
    <article className="flex gap-3 rounded-[16px] border border-line bg-white p-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized local assets */}
      <img
        src={product.image_url}
        alt={product.name}
        loading="lazy"
        className="storefront-product-photo shrink-0 rounded-[12px] object-cover"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="storefront-product-name flex items-center gap-2 font-display font-extrabold text-forest">
          {product.food_type_symbol === 'NON_VEG' && <NonVegMark />}
          <span>{product.name}</span>
        </h3>
        <p className="line-clamp-2 text-xs text-muted">{product.description}</p>
        {start ? (
          <div className="text-xs text-forest">
            <p>
              MRP (incl. of all taxes): <span className="font-semibold">{formatInr(start.mrp_paise, { suppressZeroDecimals: true })}</span>
            </p>
            <p>
              Selling Price: <span className="font-bold">{formatInr(start.one_time_price_paise, { suppressZeroDecimals: true })}</span>
            </p>
            {subscriptionFrom !== null && (
              <p className="mt-1 inline-block rounded-md bg-pale-yellow px-2 py-0.5">
                Morning Subscription: <span className="font-bold">{formatInr(subscriptionFrom, { suppressZeroDecimals: true })}</span>
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">Currently unavailable.</p>
        )}
        {product.variants.length > 0 && (
          <ul className="flex flex-wrap gap-1">
            {product.variants.map((v) => (
              <li key={v.id} className="rounded-md bg-pale-green px-2 py-0.5 text-[11px] font-semibold text-forest">
                {v.label}
              </li>
            ))}
          </ul>
        )}
        <Link
          href={`/products/${product.slug}`}
          className="mt-1 inline-flex min-h-11 items-center justify-center rounded-pill bg-forest px-4 text-sm font-bold text-white hover:bg-forest-hover"
        >
          View Packs
        </Link>
      </div>
    </article>
  );
}
