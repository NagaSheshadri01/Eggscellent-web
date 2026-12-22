'use client';

import { useState } from 'react';
import type { PublicCatalogProduct, PublicProductVariant } from '@/server/domain/catalog.service';
import type { ConsumerCareProfile, StoreLegalProfile } from '@/server/domain/storefront.service';
import { formatInr } from '@/shared/utils/money';
import { LegalMetrologyAccordion } from './LegalMetrologyAccordion';

function oneTimeAvailable(v: PublicProductVariant): boolean {
  return v.allow_one_time && v.one_time_in_stock && (v.one_time_stock_count === null || v.one_time_stock_count > 0);
}

export function VariantSelector({
  product,
  legalProfile,
  consumerCare,
}: {
  product: PublicCatalogProduct;
  legalProfile: StoreLegalProfile | null;
  consumerCare: ConsumerCareProfile | null;
}) {
  const first = product.variants.find(oneTimeAvailable) ?? product.variants[0];
  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(first?.id);
  const selectedVariant = product.variants.find((v) => v.id === selectedVariantId) ?? first;
  if (!selectedVariant) return null;

  const oneTimeOk = oneTimeAvailable(selectedVariant);

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Pack size" className="flex flex-wrap gap-2">
        {product.variants.map((v) => {
          const active = v.id === selectedVariant.id;
          return (
            <button
              key={v.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSelectedVariantId(v.id)}
              className={`flex min-h-[44px] min-w-[44px] flex-col items-start rounded-[16px] border px-4 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${
                active ? 'border-forest bg-pale-green text-forest' : 'border-line bg-white text-forest'
              }`}
            >
              <span className="font-bold">{v.label}</span>
              <span className="text-xs text-muted">{v.net_quantity}</span>
              <span className="text-xs font-semibold">{formatInr(v.one_time_price_paise, { suppressZeroDecimals: true })}</span>
            </button>
          );
        })}
      </div>

      <section aria-label="Pricing" className="space-y-3 rounded-[16px] border border-line bg-white p-4 text-forest">
        <p className="text-sm">
          MRP (incl. of all taxes): <span className="font-semibold">{formatInr(selectedVariant.mrp_paise)}</span>
        </p>
        <div>
          <p className="text-sm">
            One-Time Selling Price:{' '}
            <span className="text-lg font-extrabold">{formatInr(selectedVariant.one_time_price_paise)}</span>
          </p>
          <p className={`text-xs font-semibold ${oneTimeOk ? 'text-forest' : 'text-cutoff'}`}>
            {oneTimeOk ? 'Available for one-time orders' : 'Currently unavailable for one-time orders'}
          </p>
        </div>
        {selectedVariant.allow_subscription && (
          <div className="rounded-[12px] bg-pale-yellow p-3">
            <p className="text-sm">
              Morning Subscription Price (delivery 6:00–8:00 AM):{' '}
              <span className="text-lg font-extrabold">{formatInr(selectedVariant.subscription_price_paise)}</span>
            </p>
            <p className={`text-xs font-semibold ${selectedVariant.subscription_in_stock ? 'text-forest' : 'text-cutoff'}`}>
              {selectedVariant.subscription_in_stock
                ? 'Available for morning subscriptions'
                : 'Currently unavailable for subscriptions'}
            </p>
          </div>
        )}
        <p className="text-xs text-muted">Online ordering and subscriptions will open soon.</p>
      </section>

      <LegalMetrologyAccordion
        product={product}
        variant={selectedVariant}
        legalProfile={legalProfile}
        consumerCare={consumerCare}
      />
    </div>
  );
}
