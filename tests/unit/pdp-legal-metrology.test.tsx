import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LegalMetrologyAccordion } from '@/components/storefront/LegalMetrologyAccordion';
import { VariantSelector } from '@/components/storefront/VariantSelector';
import type { PublicCatalogProduct, PublicProductVariant } from '@/server/domain/catalog.service';
import type { ConsumerCareProfile, StoreLegalProfile } from '@/server/domain/storefront.service';

const variant = (over: Partial<PublicProductVariant>): PublicProductVariant => ({
  id: 'v1',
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

const v1 = variant({});
const v2 = variant({
  id: 'v2',
  label: 'Box of 6',
  net_quantity: '6 eggs',
  mrp_paise: 4800,
  one_time_price_paise: 4500,
  subscription_price_paise: 4200,
});

const product = (over: Partial<PublicCatalogProduct> = {}): PublicCatalogProduct => ({
  id: 'p1',
  slug: 'white-eggs',
  name: 'Farm Eggs',
  category: 'Eggs',
  description: 'Fresh eggs.',
  food_type_symbol: 'NON_VEG',
  shelf_life_text: 'Best before 21 days from packing',
  storage_instructions: 'Store in a cool dry place',
  packer_details: 'Packed by Sahasra Group',
  country_of_origin: 'India',
  image_url: '/assets/5-2377.webp',
  sort_order: 1,
  variants: [v1, v2],
  ...over,
});

const legal: StoreLegalProfile = {
  id: 1,
  legal_name: 'Sahasra Group',
  trade_name: 'Eggscellent',
  gstin: '36AAAAA0000A1Z5',
  fssai_number: '12345678901234',
  address_text: '1 Market Road, Hyderabad 500001',
  state_code: '36',
};
const care: ConsumerCareProfile = {
  legalEntity: 'Sahasra Group',
  tradeName: 'Eggscellent',
  phone: '+919876543210',
  email: 'care@example.com',
  supportHoursIst: '9 AM - 6 PM IST',
  grievanceOfficerName: 'A. Officer',
  grievanceOfficerEmail: 'go@example.com',
  grievancePolicyPath: '/policies/grievance',
  address: 'x',
};

const forbidden = ['% Off', 'Sale', 'Organic', 'Antibiotic-Free', 'Hormone-Free', 'Omega-3'];

describe('LegalMetrologyAccordion', () => {
  const html = renderToStaticMarkup(
    <LegalMetrologyAccordion product={product()} variant={v1} legalProfile={legal} consumerCare={care} />,
  );

  it('renders heading and all 9 PRD-015 items', () => {
    expect(html).toContain('Product Specifications &amp; Statutory Declarations');
    expect(html).toContain('Non-Vegetarian');
    expect(html).toContain('₹210.00 (inclusive of all taxes)');
    expect(html).toContain('30 eggs');
    expect(html).toContain('Best before 21 days from packing');
    expect(html).toContain('Store in a cool dry place');
    expect(html).toContain('Packed by Sahasra Group, 1 Market Road, Hyderabad 500001');
    expect(html).toContain('India');
    expect(html).toContain('+919876543210');
    expect(html).toContain('care@example.com');
    expect(html).toContain('9 AM - 6 PM IST');
    expect(html).toContain('A. Officer');
    expect(html).toContain('href="/policies/grievance"');
    expect(html).toContain('12345678901234');
    expect((html.match(/data-item=/g) ?? []).length).toBe(9);
  });

  it('shows Veg symbol and safe fallbacks', () => {
    const veg = renderToStaticMarkup(
      <LegalMetrologyAccordion
        product={product({ food_type_symbol: 'VEG', country_of_origin: '' })}
        variant={v1}
        legalProfile={null}
        consumerCare={null}
      />,
    );
    expect(veg).toContain('Vegetarian');
    expect(veg).not.toContain('Non-Vegetarian');
    expect(veg).toContain('India');
    expect(veg).toContain('href="/policies/grievance"');
  });

  it('has no forbidden claims', () => {
    for (const s of forbidden) expect(html).not.toContain(s);
  });
});

describe('VariantSelector', () => {
  it('defaults to first available variant and shows both prices', () => {
    const html = renderToStaticMarkup(<VariantSelector product={product()} legalProfile={legal} consumerCare={care} />);
    expect(html).toContain('Tray of 30');
    expect(html).toContain('Box of 6');
    expect(html).toContain('₹210.00');
    expect(html).toContain('₹185.00');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Morning Subscription Price');
    for (const s of forbidden) expect(html).not.toContain(s);
  });

  it('defaults to the first in-stock variant and updates MRP / net quantity', () => {
    const p = product({ variants: [variant({ one_time_in_stock: false }), v2] });
    const html = renderToStaticMarkup(<VariantSelector product={p} legalProfile={legal} consumerCare={care} />);
    expect(html).toContain('₹48.00 (inclusive of all taxes)');
    expect(html).toContain('6 eggs');
    expect(html).not.toContain('₹210.00 (inclusive');
  });

  it('reports one-time and subscription availability independently', () => {
    const a = renderToStaticMarkup(
      <VariantSelector
        product={product({ variants: [variant({ one_time_in_stock: false })] })}
        legalProfile={legal}
        consumerCare={care}
      />,
    );
    expect(a).toContain('Currently unavailable for one-time orders');
    expect(a).toContain('Available for morning subscriptions');

    const b = renderToStaticMarkup(
      <VariantSelector
        product={product({ variants: [variant({ one_time_stock_count: 0, subscription_in_stock: false })] })}
        legalProfile={legal}
        consumerCare={care}
      />,
    );
    expect(b).toContain('Currently unavailable for one-time orders');
    expect(b).toContain('Currently unavailable for subscriptions');

    const c = renderToStaticMarkup(
      <VariantSelector
        product={product({ variants: [variant({ allow_subscription: false })] })}
        legalProfile={legal}
        consumerCare={care}
      />,
    );
    expect(c).not.toContain('Morning Subscription Price');
    expect(c).toContain('Available for one-time orders');
  });
});
