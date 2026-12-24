'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MAX_CART_ITEMS, MAX_ITEM_QTY, useCart } from './CartProvider';
import type { CartError } from './CartProvider';
import type { PublicCatalogProduct, PublicProductVariant } from '@/server/domain/catalog.service';
import type { ConsumerCareProfile, StoreLegalProfile } from '@/server/domain/storefront.service';
import { formatInr } from '@/shared/utils/money';
import { DirectSubscribeDrawer } from './DirectSubscribeDrawer';
import { LegalMetrologyAccordion } from './LegalMetrologyAccordion';

function oneTimeAvailable(v: PublicProductVariant): boolean {
  return v.allow_one_time && v.one_time_in_stock && (v.one_time_stock_count === null || v.one_time_stock_count > 0);
}

export function VariantSelector({
  product,
  legalProfile,
  consumerCare,
  onSubscribeClick,
  doorstepNotice,
  termsPolicyVersion,
}: {
  product: PublicCatalogProduct;
  legalProfile: StoreLegalProfile | null;
  consumerCare: ConsumerCareProfile | null;
  onSubscribeClick?: (variantId: string) => void;
  doorstepNotice?: string;
  termsPolicyVersion?: string;
}) {
  const first = product.variants.find(oneTimeAvailable) ?? product.variants[0];
  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(first?.id);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cartError, setCartError] = useState<CartError | undefined>(undefined);
  const { addItem, setQuantity, getItemQuantity } = useCart();
  const selectedVariant = product.variants.find((v) => v.id === selectedVariantId) ?? first;
  if (!selectedVariant) return null;

  const oneTimeOk = oneTimeAvailable(selectedVariant);
  const qty = getItemQuantity(selectedVariant.id);
  const maxQty = Math.min(MAX_ITEM_QTY, selectedVariant.one_time_stock_count ?? MAX_ITEM_QTY);
  const cta =
    'inline-flex min-h-[44px] items-center justify-center rounded-[19px] px-4 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';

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
        <div className="flex flex-col gap-2">
          {!oneTimeOk ? (
            <button
              type="button"
              disabled
              className="min-h-[44px] rounded-[19px] bg-disabled px-4 font-bold text-white"
            >
              {selectedVariant.allow_one_time ? 'Out of Stock' : 'Unavailable for One-Time'}
            </button>
          ) : qty === 0 ? (
            <button
              type="button"
              onClick={() => setCartError(addItem(selectedVariant.id, 1, maxQty))}
              className={`${cta} bg-forest text-white`}
            >
              Add to Cart
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 rounded-[19px] border border-forest bg-white">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() => {
                    setCartError(undefined);
                    setQuantity(selectedVariant.id, qty - 1, maxQty);
                  }}
                  className="min-h-[44px] min-w-[44px] text-lg font-bold text-forest"
                >
                  -
                </button>
                <span aria-live="polite" className="min-w-8 text-center font-bold text-forest">
                  {qty}
                </span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={qty >= maxQty}
                  onClick={() => setCartError(addItem(selectedVariant.id, 1, maxQty))}
                  className="min-h-[44px] min-w-[44px] text-lg font-bold text-forest disabled:text-disabled"
                >
                  +
                </button>
              </div>
              <Link href="/checkout" className="text-sm font-semibold text-forest underline">
                View Cart
              </Link>
            </div>
          )}
          {cartError === 'CART_ITEM_LIMIT' && (
            <p role="alert" className="text-xs font-semibold text-cutoff">
              Your cart is full (maximum {MAX_CART_ITEMS} different items).
            </p>
          )}
          {cartError === 'MAX_QTY_REACHED' && (
            <p role="alert" className="text-xs font-semibold text-cutoff">
              Maximum available quantity reached.
            </p>
          )}
          {selectedVariant.allow_subscription &&
            (selectedVariant.subscription_in_stock ? (
              onSubscribeClick ? (
                <button
                  type="button"
                  onClick={() => onSubscribeClick(selectedVariant.id)}
                  className={`${cta} bg-gold text-forest`}
                >
                  Subscribe (Morning)
                </button>
              ) : (
                <Link
                  href={`/subscriptions?subscribe=${selectedVariant.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    setDrawerOpen(true);
                  }}
                  className={`${cta} bg-gold text-forest`}
                >
                  Subscribe (Morning)
                </Link>
              )
            ) : (
              <button
                type="button"
                disabled
                className="min-h-[44px] rounded-[19px] bg-disabled px-4 font-bold text-white"
              >
                Subscribe (Morning)
              </button>
            ))}
        </div>
      </section>

      {!onSubscribeClick && selectedVariant.allow_subscription ? (
        <DirectSubscribeDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          productName={product.name}
          variant={{
            id: selectedVariant.id,
            label: selectedVariant.label,
            mrp_paise: selectedVariant.mrp_paise,
            subscription_price_paise: selectedVariant.subscription_price_paise,
          }}
          {...(doorstepNotice ? { doorstepNotice } : {})}
          {...(termsPolicyVersion ? { termsPolicyVersion } : {})}
        />
      ) : null}

      <LegalMetrologyAccordion
        product={product}
        variant={selectedVariant}
        legalProfile={legalProfile}
        consumerCare={consumerCare}
      />
    </div>
  );
}
