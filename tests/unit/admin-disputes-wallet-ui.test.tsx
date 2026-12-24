import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: null as { role: string; fullName: string } | null,
  listAdminDisputes: vi.fn(),
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!h.session || !allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-financial-ops.service', () => ({ listAdminDisputes: h.listAdminDisputes }));

import AdminDisputesPage from '@/app/admin/disputes/page';
import { AdminOrdersClient } from '@/components/admin/AdminOrdersClient';
import type { AdminOrdersData } from '@/components/admin/AdminOrdersClient';
import { DisputeOrderCard, DisputesClient } from '@/components/admin/DisputesClient';
import type { AdminDisputesData, DisputeOrder } from '@/components/admin/DisputesClient';
import { DEBIT_FIRST_SOP_BANNER, formatWalletAdjustmentOutcome, ManualWalletModal, parseInrToPaise } from '@/components/admin/ManualWalletModal';
import type { AdminWalletAuditResult } from '@/components/admin/ManualWalletModal';

const dispute = (over: Record<string, unknown> = {}): DisputeOrder =>
  ({
    id: 'o-1',
    order_number: 'EG-26KDISP',
    delivery_date: '2026-12-25',
    status: 'DISPUTED_HOLD',
    payment_mode: 'ONLINE_PG',
    payment_status: 'PAID',
    total_amount_paise: 12500,
    locked_amount_paise: 12500,
    customer: { id: 'u-1', full_name: 'Asha Rao', phone: '+919876543210' },
    partner: { id: 'p-1', full_name: 'Ravi Rider', phone: '+919000000001' },
    slot: { id: 's-1', name: 'Morning' },
    items: [{ product_name_snapshot: 'Farm Eggs', variant_label_snapshot: 'Tray of 30', net_quantity: 2, line_total_paise: 12000 }],
    has_pod: true,
    pod_purged: false,
    pod_signed_url: 'https://signed.example/pod.jpg',
    pod_gps_distance_m: 400,
    gps_review_flagged: true,
    failure_fault: 'CUSTOMER',
    failure_reason: 'Customer refused at the door',
    ...over,
  }) as unknown as DisputeOrder;

const queue = (disputes: DisputeOrder[]): AdminDisputesData =>
  ({ disputes, count: disputes.length, limit: 50 }) as unknown as AdminDisputesData;

beforeEach(() => {
  h.session = null;
  h.listAdminDisputes.mockReset();
});

describe('AdminDisputesPage', () => {
  it.each(['OPERATIONS_STAFF', 'DELIVERY_PARTNER', 'CUSTOMER'])('%s gets notFound() before any DB read', async (role) => {
    h.session = { role, fullName: 'x' };
    await expect(AdminDisputesPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listAdminDisputes).not.toHaveBeenCalled();
  });

  it('unauthenticated gets notFound() before any DB read', async () => {
    await expect(AdminDisputesPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listAdminDisputes).not.toHaveBeenCalled();
  });

  it('SUPER_ADMIN loads and renders the queue', async () => {
    h.session = { role: 'SUPER_ADMIN', fullName: 'Boss' };
    h.listAdminDisputes.mockResolvedValue(queue([dispute()]));
    const html = renderToStaticMarkup(await AdminDisputesPage());
    expect(h.listAdminDisputes).toHaveBeenCalledWith({ limit: 50 });
    expect(html).toContain('Disputed Hold Resolution Queue');
    expect(html).toContain('EG-26KDISP');
  });
});

describe('DisputeOrderCard / DisputesClient', () => {
  it('renders fault, GPS flag, signed POD and resolution controls', () => {
    const html = renderToStaticMarkup(<DisputeOrderCard order={dispute()} />);
    expect(html).toContain('Customer refused at the door');
    expect(html).toContain('GPS &gt; 250m — Review Required');
    expect(html).toContain('(400 m)');
    expect(html).toContain('src="https://signed.example/pod.jpg"');
    expect(html).toContain('alt="Proof of Delivery for EG-26KDISP"');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('Open Full POD (5m link)');
    expect(html).toContain('Post-OOS Order Total (Max Deduction): ₹125.00');
    expect(html).toContain('₹0 (Full Refund)');
    expect(html).toContain('50% Deduction');
    expect(html).toContain('100% Deduction');
    expect(html).toContain('Customer Refund');
    expect(html).toContain('Adjust Customer Wallet');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Resolve Dispute<\/button>/);
  });

  it('omits GPS flag when false and shows purged / missing POD fallbacks', () => {
    const none = renderToStaticMarkup(
      <DisputeOrderCard order={dispute({ gps_review_flagged: false, pod_signed_url: null, has_pod: false })} />,
    );
    expect(none).not.toContain('GPS &gt; 250m');
    expect(none).toContain('No POD photo uploaded by rider.');
    const purged = renderToStaticMarkup(
      <DisputeOrderCard order={dispute({ pod_signed_url: null, pod_purged: true })} />,
    );
    expect(purged).toContain('POD photo purged after 30-day retention.');
    expect(purged).not.toContain('<img');
  });

  it('client renders count badge, toolbar buttons and empty state', () => {
    const html = renderToStaticMarkup(<DisputesClient initialData={queue([])} />);
    expect(html).toContain('Refresh Queue');
    expect(html).toContain('Manual Wallet Adjust');
    expect(html).toContain('No disputed orders are awaiting resolution.');
  });
});

describe('ManualWalletModal', () => {
  const audit = {
    customer: { id: 'u-1', full_name: 'Asha Rao', phone: '+919876543210' },
    wallet: { user_id: 'u-1', available_balance_paise: 50000, locked_balance_paise: 12500, updated_at: 'x' },
    transactions: [
      {
        id: 't-1',
        txn_type: 'ADMIN_CREDIT',
        amount_paise: 10000,
        available_after_paise: 50000,
        locked_after_paise: 12500,
        reason: 'Goodwill',
        external_ref: 'UPI-REF-9',
      },
    ],
  } as unknown as AdminWalletAuditResult;

  it('renders persistent SOP banner, balances, audit rows and controls', () => {
    const html = renderToStaticMarkup(<ManualWalletModal initialAudit={audit} onClose={() => undefined} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/role="alert"[^>]*>\s*<p>Execute Admin Manual Wallet Debit FIRST/);
    expect(html).toContain(DEBIT_FIRST_SOP_BANNER);
    expect(html).toContain('Available Balance');
    expect(html).toContain('₹500.00');
    expect(html).toContain('Locked Escrow (non-debitable)');
    expect(html).toContain('₹125.00');
    expect(html).toContain('ADMIN_CREDIT');
    expect(html).toContain('UPI-REF-9');
    expect(html).toContain('value="DEBIT"');
    expect(html).toContain('value="CREDIT"');
    expect(html).toContain('External ref');
  });

  it('renders the banner even before a customer is loaded', () => {
    const html = renderToStaticMarkup(<ManualWalletModal onClose={() => undefined} />);
    expect(html).toContain(DEBIT_FIRST_SOP_BANNER);
  });

  it('parseInrToPaise converts exactly and rejects invalid input', () => {
    expect(parseInrToPaise('0')).toBe(0);
    expect(parseInrToPaise('125.5')).toBe(12550);
    expect(parseInrToPaise('19.99')).toBe(1999);
    expect(parseInrToPaise(' 7 ')).toBe(700);
    expect(parseInrToPaise('-5')).toBeNull();
    expect(parseInrToPaise('12.345')).toBeNull();
    expect(parseInrToPaise('abc')).toBeNull();
    expect(parseInrToPaise('1e3')).toBeNull();
    expect(parseInrToPaise('')).toBeNull();
  });
});

describe('AdminOrdersClient Manual Wallet Adjust button', () => {
  const empty = { orders: [], next_cursor: null, has_more: false, limit: 25, delivery_partners: [], slots: [] } as unknown as AdminOrdersData;
  const render = (role: string) =>
    renderToStaticMarkup(<AdminOrdersClient initialData={empty} initialTab="UNASSIGNED" todayIst="2026-12-24" actorRole={role} />);

  it('shows for SUPER_ADMIN only', () => {
    expect(render('SUPER_ADMIN')).toContain('Manual Wallet Adjust');
    expect(render('OPERATIONS_STAFF')).not.toContain('Manual Wallet Adjust');
  });
});

describe('formatWalletAdjustmentOutcome', () => {
  it('warns on idempotent replay that no additional balance change occurred', () => {
    const r = formatWalletAdjustmentOutcome({ idempotent_replay: true }, 'DEBIT', 5000);
    expect(r.isReplay).toBe(true);
    expect(r.message).toContain('Idempotent replay');
    expect(r.message).toContain('no additional balance change');
  });

  it('reports a fresh adjustment with the formatted INR amount', () => {
    const debit = formatWalletAdjustmentOutcome({ idempotent_replay: false }, 'DEBIT', 12550);
    expect(debit).toEqual({ isReplay: false, message: expect.stringMatching(/^Debited .*125\.50 successfully\.$/) });
    const credit = formatWalletAdjustmentOutcome(null, 'CREDIT', 100);
    expect(credit.isReplay).toBe(false);
    expect(credit.message).toMatch(/^Credited .*1\.00 successfully\.$/);
  });
});
