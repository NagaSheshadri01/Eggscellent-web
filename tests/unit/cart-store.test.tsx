import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CART_STORAGE_KEY,
  MAX_CART_ITEMS,
  MAX_ITEM_QTY,
  addCartItem,
  getCartTotalQuantity,
  parseCartFromStorage,
  removeCartItem,
  serializeCartForStorage,
  setCartItemQuantity,
} from '@/components/storefront/CartProvider';
import type { CartLineItem } from '@/components/storefront/CartProvider';
import { StorefrontHeader } from '@/components/storefront/StorefrontHeader';
import { VariantSelector } from '@/components/storefront/VariantSelector';
import type { PublicCatalogProduct, PublicProductVariant } from '@/server/domain/catalog.service';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = uuid(1);
const B = uuid(2);

describe('parseCartFromStorage', () => {
  it('uses the versioned storage key', () => {
    expect(CART_STORAGE_KEY).toBe('eggscellent_cart_v1');
  });

  it('parses a valid payload and round-trips', () => {
    const items = [{ variant_id: A, quantity: 2 }, { variant_id: B, quantity: 5 }];
    expect(parseCartFromStorage(serializeCartForStorage(items))).toEqual(items);
  });

  it('returns [] for null, corrupt JSON and non-arrays', () => {
    expect(parseCartFromStorage(null)).toEqual([]);
    expect(parseCartFromStorage('{not json')).toEqual([]);
    expect(parseCartFromStorage('{"variant_id":"x"}')).toEqual([]);
  });

  it('drops invalid UUIDs and out-of-range or non-integer quantities', () => {
    const raw = JSON.stringify([
      { variant_id: 'nope', quantity: 1 },
      { variant_id: A, quantity: 0 },
      { variant_id: A, quantity: 51 },
      { variant_id: A, quantity: 1.5 },
      { variant_id: A, quantity: '2' },
      null,
      { variant_id: B, quantity: 3 },
    ]);
    expect(parseCartFromStorage(raw)).toEqual([{ variant_id: B, quantity: 3 }]);
  });

  it('merges duplicates and clamps to 50', () => {
    const raw = JSON.stringify([
      { variant_id: A, quantity: 30 },
      { variant_id: A, quantity: 30 },
      { variant_id: B, quantity: 1 },
      { variant_id: B, quantity: 2 },
    ]);
    expect(parseCartFromStorage(raw)).toEqual([
      { variant_id: A, quantity: 50 },
      { variant_id: B, quantity: 3 },
    ]);
  });

  it('truncates at 20 distinct items', () => {
    const raw = JSON.stringify(Array.from({ length: 25 }, (_, i) => ({ variant_id: uuid(i + 1), quantity: 1 })));
    expect(parseCartFromStorage(raw)).toHaveLength(MAX_CART_ITEMS);
  });
});

describe('cart reducers', () => {
  it('adds a new item and increments an existing one immutably', () => {
    const start: CartLineItem[] = [];
    const one = addCartItem(start, A);
    expect(one).toEqual({ items: [{ variant_id: A, quantity: 1 }] });
    expect(start).toEqual([]);
    const two = addCartItem(one.items, A, 2);
    expect(two.items).toEqual([{ variant_id: A, quantity: 3 }]);
    expect(one.items).toEqual([{ variant_id: A, quantity: 1 }]);
  });

  it('clamps to the stock ceiling and reports MAX_QTY_REACHED', () => {
    const r = addCartItem([{ variant_id: A, quantity: 2 }], A, 5, 4);
    expect(r.items).toEqual([{ variant_id: A, quantity: 4 }]);
    expect(r.error).toBe('MAX_QTY_REACHED');
    const again = addCartItem(r.items, A, 1, 4);
    expect(again.items).toBe(r.items);
    expect(again.error).toBe('MAX_QTY_REACHED');
  });

  it('clamps to 50 regardless of a larger maxQty', () => {
    const r = addCartItem([{ variant_id: A, quantity: 49 }], A, 10, 999);
    expect(r.items[0]?.quantity).toBe(MAX_ITEM_QTY);
    expect(r.error).toBe('MAX_QTY_REACHED');
  });

  it('blocks a 21st distinct item with CART_ITEM_LIMIT but still allows increments', () => {
    const full = Array.from({ length: MAX_CART_ITEMS }, (_, i) => ({ variant_id: uuid(i + 1), quantity: 1 }));
    const blocked = addCartItem(full, uuid(99));
    expect(blocked.error).toBe('CART_ITEM_LIMIT');
    expect(blocked.items).toBe(full);
    expect(addCartItem(full, uuid(1)).items[0]?.quantity).toBe(2);
  });

  it('setCartItemQuantity sets, clamps and removes at <= 0', () => {
    const items = [{ variant_id: A, quantity: 2 }, { variant_id: B, quantity: 1 }];
    expect(setCartItemQuantity(items, A, 7)[0]?.quantity).toBe(7);
    expect(setCartItemQuantity(items, A, 80)[0]?.quantity).toBe(50);
    expect(setCartItemQuantity(items, A, 9, 4)[0]?.quantity).toBe(4);
    expect(setCartItemQuantity(items, A, 0)).toEqual([{ variant_id: B, quantity: 1 }]);
    expect(setCartItemQuantity(items, B, -1)).toEqual([{ variant_id: A, quantity: 2 }]);
  });

  it('removeCartItem and getCartTotalQuantity', () => {
    const items = [{ variant_id: A, quantity: 2 }, { variant_id: B, quantity: 3 }];
    expect(getCartTotalQuantity(items)).toBe(5);
    expect(removeCartItem(items, A)).toEqual([{ variant_id: B, quantity: 3 }]);
    expect(getCartTotalQuantity([])).toBe(0);
  });
});

const variant = (over: Partial<PublicProductVariant>): PublicProductVariant => ({
  id: A,
  parent_product_id: 'p1',
  label: 'Tray of 30',
  net_quantity: '30 eggs',
  mrp_paise: 21000,
  one_time_price_paise: 19500,
  subscription_price_paise: 18500,
  hsn_code: '0407',
  gst_rate_bps: 0,
  one_time_stock_count: null,
  one_time_in_stock: true,
  subscription_in_stock: true,
  allow_one_time: true,
  allow_subscription: true,
  ...over,
});

const product = (v: PublicProductVariant): PublicCatalogProduct => ({
  id: 'p1',
  slug: 'white-eggs',
  name: 'Farm Eggs',
  category: 'Eggs',
  description: 'Fresh eggs.',
  food_type_symbol: 'NON_VEG',
  shelf_life_text: 'Best before 21 days',
  storage_instructions: 'Cool dry place',
  packer_details: 'Packed by Sahasra Group',
  country_of_origin: 'India',
  image_url: '/assets/5-2377.webp',
  sort_order: 1,
  variants: [v],
});

describe('storefront cart SSR', () => {
  it('StorefrontHeader renders the /checkout cart link with an accessible label', () => {
    const html = renderToStaticMarkup(<StorefrontHeader />);
    expect(html).toContain('href="/checkout"');
    expect(html).toContain('aria-label="Cart, 0 items"');
    expect(html).not.toContain('/admin');
    expect(html).not.toContain('/delivery');
  });

  it('VariantSelector renders Add to Cart and Subscribe CTAs', () => {
    const html = renderToStaticMarkup(
      <VariantSelector product={product(variant({}))} legalProfile={null} consumerCare={null} />,
    );
    expect(html).toContain('Add to Cart');
    expect(html).toContain('Subscribe (Morning)');
    expect(html).toContain(`href="/subscriptions?subscribe=${A}"`);
  });

  it('shows disabled states when unavailable', () => {
    const html = renderToStaticMarkup(
      <VariantSelector
        product={product(variant({ one_time_stock_count: 0, subscription_in_stock: false }))}
        legalProfile={null}
        consumerCare={null}
      />,
    );
    expect(html).toContain('Out of Stock');
    expect(html).not.toContain('Add to Cart');
    expect(html).toContain('disabled');
    expect(html).not.toContain('/subscriptions?subscribe=');
  });

  it('uses onSubscribeClick instead of a link when provided', () => {
    const html = renderToStaticMarkup(
      <VariantSelector
        product={product(variant({}))}
        legalProfile={null}
        consumerCare={null}
        onSubscribeClick={() => undefined}
      />,
    );
    expect(html).toContain('Subscribe (Morning)');
    expect(html).not.toContain('/subscriptions?subscribe=');
  });
});
