import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DirectSubscribeDrawer, DirectSubscribeFormView } from '@/components/storefront/DirectSubscribeDrawer';
import {
  CanonicalFlatCard,
  OrphanedAddonModal,
  SubscriptionsClient,
  WalletSufficiencyBanner,
} from '@/components/storefront/SubscriptionsClient';

const sufficiency = (over: Partial<Parameters<typeof WalletSufficiencyBanner>[0]['sufficiency']> = {}) => ({
  available_balance_paise: 12000,
  next_delivery_date: '2026-12-25',
  next_delivery_total_paise: 18500,
  is_low_balance: false,
  ...over,
});

const flat = (over = {}) => ({
  id: 'a1',
  tag: 'Home',
  recipient_name: 'Asha',
  flat_floor: 'Flat 4B',
  building_street: 'Lake View Road',
  pincode: '500081',
  is_serviceable: true,
  ...over,
});

const FORBIDDEN = ['% Off', 'Sale', 'Organic', '/admin', '/delivery'];

describe('WalletSufficiencyBanner', () => {
  it('renders Type 1 low-balance warning with wallet link', () => {
    const html = renderToStaticMarkup(<WalletSufficiencyBanner sufficiency={sufficiency({ is_low_balance: true })} />);
    expect(html).toContain('Low wallet balance');
    expect(html).toContain('Top Up Wallet');
    expect(html).toContain('href="/wallet"');
    expect(html).toContain('₹120');
    expect(html).toContain('2026-12-25');
  });

  it('omits the warning when funded', () => {
    const html = renderToStaticMarkup(<WalletSufficiencyBanner sufficiency={sufficiency()} />);
    expect(html).not.toContain('Low wallet balance');
    expect(html).not.toContain('href="/wallet"');
  });
});

describe('OrphanedAddonModal', () => {
  it('renders count, both options and disclosures; Confirm disabled until chosen', () => {
    const html = renderToStaticMarkup(<OrphanedAddonModal pendingCount={3} />);
    expect(html).toContain('<strong>3</strong>');
    expect(html).toContain('Cancel and delete all pending future morning add-ons');
    expect(html).toContain('One-Time item price');
    expect(html).toContain('Subscription Delivery Fee');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm<\/button>/);
  });

  it('enables Confirm once an option is selected', () => {
    const html = renderToStaticMarkup(<OrphanedAddonModal pendingCount={1} selected="CANCEL" />);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm<\/button>/);
  });
});

describe('CanonicalFlatCard', () => {
  it('renders canonical flat and serviceable options', () => {
    const html = renderToStaticMarkup(
      <CanonicalFlatCard canonical={flat()} addresses={[flat(), flat({ id: 'a2', tag: 'Work' }), flat({ id: 'a3', tag: 'Far', is_serviceable: false })]} />,
    );
    expect(html).toContain('Flat 4B');
    expect(html).toContain('Work');
    expect(html).not.toContain('Far ·');
    expect(html).not.toContain('outside our delivery area');
    expect(html).toContain('href="/addresses"');
  });

  it('shows an unserviceable notice', () => {
    const html = renderToStaticMarkup(
      <CanonicalFlatCard canonical={flat({ is_serviceable: false })} addresses={[flat({ id: 'a2' })]} />,
    );
    expect(html).toContain('outside our delivery area');
  });
});

describe('DirectSubscribeDrawer', () => {
  const variant = { id: 'v1', label: 'Tray of 30', mrp_paise: 21000, subscription_price_paise: 18500 };

  it('form view renders controls, disclosure and no forbidden copy', () => {
    const html = renderToStaticMarkup(
      <DirectSubscribeFormView
        productName="Farm Eggs"
        variant={variant}
        frequency="CUSTOM_WEEKDAYS"
        addresses={[flat()]}
        minStartDate="2026-12-25"
        cutoff="22:00"
      />,
    );
    for (const text of ['Daily', 'Alternate days', 'Custom weekdays', 'Sun', 'Sat', 'Leave at my doorstep', 'Hand over to me', 'Start Subscription']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('data-testid="doorstep-rejection-notice"');
    expect(html).toContain('min="2026-12-25"');
    for (const bad of FORBIDDEN) expect(html).not.toContain(bad);
  });

  it('renders nothing when closed and a dialog when open', () => {
    const closed = renderToStaticMarkup(<DirectSubscribeDrawer open={false} onClose={() => undefined} productName="Farm Eggs" variant={variant} />);
    expect(closed).toBe('');
    const open = renderToStaticMarkup(<DirectSubscribeDrawer open onClose={() => undefined} productName="Farm Eggs" variant={variant} />);
    expect(open).toContain('role="dialog"');
  });
});

describe('SubscriptionsClient', () => {
  it('renders safely outside a browser', () => {
    const html = renderToStaticMarkup(<SubscriptionsClient doorstepNotice="Notice" termsPolicyVersion="v1" />);
    expect(html).toContain('Loading your subscriptions');
  });
});
