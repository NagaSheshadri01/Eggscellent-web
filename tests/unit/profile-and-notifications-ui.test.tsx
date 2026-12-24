import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  NotificationListView,
  sanitizeNotificationLink,
  type NotificationView,
} from '@/components/storefront/NotificationDrawer';
import {
  AccountDeletionCard,
  DpdpPrivacyNoticeCard,
  ProfileClient,
  type DeletionBlockerView,
} from '@/components/storefront/ProfileClient';
import { StorefrontHeader } from '@/components/storefront/StorefrontHeader';

const FORBIDDEN = ['% Off', 'Sale', 'Organic', '/admin', '/delivery'];

function expectClean(html: string) {
  for (const word of FORBIDDEN) expect(html).not.toContain(word);
}

describe('sanitizeNotificationLink', () => {
  it('allows internal absolute paths', () => {
    expect(sanitizeNotificationLink('/orders')).toBe('/orders');
    expect(sanitizeNotificationLink('/wallet')).toBe('/wallet');
    expect(sanitizeNotificationLink('/subscriptions/calendar')).toBe('/subscriptions/calendar');
  });

  it('rejects external, protocol-relative, script and empty values', () => {
    expect(sanitizeNotificationLink('https://evil.com')).toBeNull();
    expect(sanitizeNotificationLink('//evil.com')).toBeNull();
    expect(sanitizeNotificationLink('javascript:alert(1)')).toBeNull();
    expect(sanitizeNotificationLink(null)).toBeNull();
    expect(sanitizeNotificationLink(undefined)).toBeNull();
    expect(sanitizeNotificationLink('')).toBeNull();
  });
});

const notes: NotificationView[] = [
  {
    id: 'n-old',
    title: 'Older note',
    body: 'Old body',
    link_url: 'https://evil.com/x',
    is_read: true,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'n-new',
    title: 'Newer note',
    body: 'New body',
    link_url: '/orders',
    is_read: false,
    created_at: '2026-01-02T00:00:00.000Z',
  },
];

describe('NotificationListView', () => {
  it('renders newest first with IST time, unread controls and safe links only', () => {
    const html = renderToStaticMarkup(
      <NotificationListView notifications={notes} unreadCount={1} nextCursor="abc" />,
    );
    expect(html.indexOf('Newer note')).toBeLessThan(html.indexOf('Older note'));
    expect(html).toContain('2026-01-02 05:30 IST');
    expect(html).toContain('data-unread="true"');
    expect(html).toContain('Mark read');
    expect(html).toContain('Mark all read');
    expect(html).toContain('Load more');
    expect(html).toContain('href="/orders"');
    expect(html).not.toContain('evil.com');
    expectClean(html);
  });

  it('strips control-char, /admin and /delivery links to no View link', () => {
    const bad = ['/\t/evil.com', '/admin/orders', '/delivery'].map((link_url, i) => ({
      id: `bad-${i}`, title: `Bad ${i}`, body: 'b', link_url, is_read: true, created_at: '2026-01-03T00:00:00.000Z',
    }));
    const html = renderToStaticMarkup(<NotificationListView notifications={bad} unreadCount={0} nextCursor={null} />);
    expect(html).not.toContain('>View<');
    expect(html).not.toContain('evil.com');
    expect(html).not.toContain('href="/admin');
    expect(html).not.toContain('href="/delivery');
  });

  it('hides bulk/more controls when nothing applies and shows the empty state', () => {
    const html = renderToStaticMarkup(<NotificationListView notifications={[]} unreadCount={0} nextCursor={null} />);
    expect(html).toContain('No notifications yet.');
    expect(html).not.toContain('Mark all read');
    expect(html).not.toContain('Load more');
  });
});

describe('DpdpPrivacyNoticeCard', () => {
  it('renders the three PRD-032 disclosures', () => {
    const html = renderToStaticMarkup(<DpdpPrivacyNoticeCard />);
    expect(html).toContain('mobile number, name, delivery address and GPS pin, and your order and wallet records');
    expect(html).toContain('egg order fulfillment, morning subscriptions, and billing');
    expect(html).toContain('withdraw WhatsApp marketing consent');
    expect(html).toContain('href="/policies/grievance"');
    expect(html).toContain('account deletion');
    expect(html).toContain('Data Protection Board of India');
    expect(html).toContain('href="/policies/privacy"');
    expect(html).toContain('href="/policies/terms"');
    expectClean(html);
  });
});

const blockers: DeletionBlockerView[] = [
  { code: 'OPEN_ORDERS', count: 2, message: 'Wait for your open orders to be delivered or cancelled.' },
  { code: 'PENDING_WALLET_TOPUPS', count: 1, message: 'Wait for pending wallet top-ups to complete or expire.' },
  { code: 'OPEN_GRIEVANCES', count: 1, message: 'Wait for your open grievances to be resolved.' },
  {
    code: 'NON_ZERO_WALLET_BALANCE',
    available_balance_paise: 5000,
    locked_balance_paise: 0,
    total_balance_paise: 5000,
    message: 'Wallet balance must be ₹0 before account deletion.',
  },
];

describe('AccountDeletionCard', () => {
  it('lists every blocker with actionable links', () => {
    const html = renderToStaticMarkup(
      <AccountDeletionCard
        deletionRequestedAt={null}
        blockers={blockers}
        confirmChecked={false}
        busy={false}
        error={null}
      />,
    );
    for (const b of blockers) {
      expect(html).toContain(`data-blocker="${b.code}"`);
      expect(html).toContain(b.message.replace('₹', '₹'));
    }
    expect(html).toContain('href="/orders"');
    expect(html).toContain('href="/wallet"');
    expect(html).toContain('href="/policies/grievance"');
    expectClean(html);
  });

  it('shows the freeze notice and cancel button when pending', () => {
    const html = renderToStaticMarkup(
      <AccountDeletionCard
        deletionRequestedAt="2026-01-02T00:00:00.000Z"
        blockers={[]}
        confirmChecked={false}
        busy={false}
        error={null}
      />,
    );
    expect(html).toContain('2026-01-02 05:30 IST');
    expect(html).toContain('frozen');
    expect(html).toContain('Cancel Deletion Request');
    expect(html).not.toContain('Request Account Deletion');
  });

  it('renders an unchecked confirmation and a disabled request button when eligible', () => {
    const html = renderToStaticMarkup(
      <AccountDeletionCard
        deletionRequestedAt={null}
        blockers={[]}
        confirmChecked={false}
        busy={false}
        error={null}
      />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
    expect(html).toContain('Request Account Deletion');
    expect(html).toContain('disabled=""');
    expect(html).toContain('GST order records retain only State and Pincode');
    expect(html).not.toContain('Cancel Deletion Request');
  });
});

describe('ProfileClient and StorefrontHeader SSR', () => {
  it('render outside a browser without forbidden copy', () => {
    const profile = renderToStaticMarkup(<ProfileClient initialBlockers={[]} />);
    expect(profile).toContain('WhatsApp Promotional Updates');
    expect(profile).toContain('Request Account Deletion');
    expectClean(profile);
    const header = renderToStaticMarkup(<StorefrontHeader />);
    expect(header).toContain('href="/checkout"');
    expectClean(header);
  });
});
