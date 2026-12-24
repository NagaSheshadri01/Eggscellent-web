import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AddonVariantPicker,
  CalendarDayCard,
  CalendarLedgerClient,
  CutoffCountdownBanner,
  computeIstCutoffCountdown,
  filterEligibleAddonVariants,
} from '@/components/storefront/CalendarLedgerClient';
import type { CatalogProductLike, LedgerDayView, LedgerItemView } from '@/components/storefront/CalendarLedgerClient';

const FORBIDDEN = ['% Off', 'Sale', 'Organic', '/admin', '/delivery'];

const variant = (id: string, label: string, over = {}) => ({
  id,
  label,
  subscription_price_paise: 9000,
  allow_subscription: true,
  subscription_in_stock: true,
  ...over,
});

const products: CatalogProductLike[] = [
  {
    name: 'Farm Eggs',
    variants: [
      variant('v-sched', 'Tray of 30'),
      variant('v-skipped', 'Box of 12'),
      variant('v-oos', 'Box of 6', { subscription_in_stock: false }),
      variant('v-nosub', 'Box of 10', { allow_subscription: false }),
      variant('v-free', 'Box of 18'),
    ],
  },
];

const sub = (over: Partial<LedgerItemView> = {}): LedgerItemView => ({
  kind: 'SUBSCRIPTION',
  subscription_id: 'sub-1',
  override_id: null,
  variant_id: 'v-sched',
  product_name: 'Farm Eggs',
  variant_label: 'Tray of 30',
  quantity: 2,
  base_quantity: 2,
  is_skipped: false,
  pricing_tier: 'SUBSCRIPTION',
  unit_price_paise: 9000,
  ...over,
});

const day = (over: Partial<LedgerDayView> = {}): LedgerDayView => ({
  date: '2026-12-26',
  is_locked: false,
  items: [sub()],
  scheduled_variant_ids: ['v-sched'],
  quote: { subtotal_paise: 18000, delivery_fee_paise: 0, total_amount_paise: 18000, mov_waived: true },
  ...over,
});

// 2026-12-24 21:15:00 IST == 15:45:00 UTC
const ist = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 24, h, m) - (5 * 60 + 30) * 60 * 1000);
};

describe('filterEligibleAddonVariants', () => {
  it('excludes scheduled (active or skipped), out-of-stock and non-subscribable variants', () => {
    const out = filterEligibleAddonVariants(products, ['v-sched', 'v-skipped']);
    expect(out.map((o) => o.variant_id)).toEqual(['v-free']);
  });

  it('retains eligible unscheduled variants', () => {
    const out = filterEligibleAddonVariants(products, []);
    expect(out.map((o) => o.variant_id)).toEqual(['v-sched', 'v-skipped', 'v-free']);
  });
});

describe('computeIstCutoffCountdown', () => {
  it('computes remaining time before cutoff', () => {
    const c = computeIstCutoffCountdown('22:00:00', ist('21:15'));
    expect(c.isPastCutoff).toBe(false);
    expect(c.hours).toBe(0);
    expect(c.minutes).toBe(45);
    expect(c.seconds).toBe(0);
  });

  it('flags past cutoff', () => {
    const c = computeIstCutoffCountdown('22:00:00', ist('22:05'));
    expect(c.isPastCutoff).toBe(true);
    expect(c.formattedLabel).toContain('locked');
  });
});

describe('CalendarDayCard', () => {
  it('renders unlocked controls, server quote and add-on trigger', () => {
    const html = renderToStaticMarkup(<CalendarDayCard day={day()} products={products} />);
    expect(html).toContain('Skip');
    expect(html).toContain('Increase quantity');
    expect(html).toContain('Decrease quantity');
    expect(html).toContain('₹180.00');
    expect(html).toContain('Delivery fee waived');
    expect(html).toContain('Add Morning Add-On');
    expect(html).not.toContain('Locked after cutoff');
  });

  it('renders skipped state with restore action', () => {
    const html = renderToStaticMarkup(<CalendarDayCard day={day({ items: [sub({ is_skipped: true })] })} />);
    expect(html).toContain('Skipped');
    expect(html).toContain('Restore');
  });

  it('renders ONE_TIME pricing indicator for orphaned add-ons', () => {
    const addon = sub({ kind: 'ONE_TIME_ADDON', subscription_id: null, override_id: 'o1', pricing_tier: 'ONE_TIME' });
    const html = renderToStaticMarkup(<CalendarDayCard day={day({ items: [addon] })} />);
    expect(html).toContain('One-Time Price');
    expect(html).not.toContain('Subscription Price');
  });

  it('renders edit stepper and Remove on unlocked add-on rows, disabled when locked', () => {
    const addon = sub({ kind: 'ONE_TIME_ADDON', subscription_id: null, override_id: 'o1', pricing_tier: 'ONE_TIME' });
    const open = renderToStaticMarkup(<CalendarDayCard day={day({ items: [addon] })} />);
    expect(open).toContain('Increase quantity');
    expect(open).toContain('Decrease quantity');
    expect(open).not.toMatch(/disabled=""[^>]*>Remove<\/button>/);
    expect(open).toContain('>Remove</button>');
    const locked = renderToStaticMarkup(<CalendarDayCard day={day({ items: [addon], is_locked: true })} />);
    expect(locked).toMatch(/disabled=""[^>]*>Remove<\/button>/);
    expect(locked).toMatch(/disabled=""[^>]*aria-label="Increase quantity"|aria-label="Increase quantity"[^>]*disabled=""/);
  });

  it('renders locked D+1 day with disabled controls', () => {
    const html = renderToStaticMarkup(<CalendarDayCard day={day({ is_locked: true })} />);
    expect(html).toContain('Locked after cutoff');
    expect(html).toContain('edits apply from D+2 onward');
    expect(html).not.toContain('Add Morning Add-On');
    expect(html).not.toMatch(/<button(?![^>]*disabled)[^>]*>\s*Skip/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Skip<\/button>/);
  });
});

describe('AddonVariantPicker', () => {
  it('renders only non-scheduled eligible variants', () => {
    const html = renderToStaticMarkup(
      <AddonVariantPicker products={products} scheduledVariantIds={['v-sched', 'v-skipped']} />,
    );
    expect(html).toContain('Box of 18');
    expect(html).toContain('Add to Morning Delivery');
    expect(html).not.toContain('Tray of 30');
    expect(html).not.toContain('Box of 12');
    expect(html).not.toContain('Box of 6');
    expect(html).not.toContain('Box of 10');
  });

  it('renders empty state when everything is scheduled', () => {
    const html = renderToStaticMarkup(
      <AddonVariantPicker products={products} scheduledVariantIds={['v-sched', 'v-skipped', 'v-free']} />,
    );
    expect(html).toContain('already scheduled');
  });
});

describe('CutoffCountdownBanner / CalendarLedgerClient', () => {
  it('renders cutoff time and back link without hydration-dependent output', () => {
    const html = renderToStaticMarkup(<CutoffCountdownBanner morningCutoffIst="22:00:00" />);
    expect(html).toContain('10:00 PM IST');
    expect(html).toContain('href="/subscriptions"');
  });

  it('renders safely outside a browser with no forbidden strings', () => {
    const html = renderToStaticMarkup(<CalendarLedgerClient />);
    for (const word of FORBIDDEN) expect(html).not.toContain(word);
  });
});
