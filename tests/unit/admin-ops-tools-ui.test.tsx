import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { role: 'CUSTOMER', userId: 'admin-1', fullName: 'Boss' } as { role: string; userId: string; fullName: string },
  listAdminUsers: vi.fn(),
  listPendingAccountDeletions: vi.fn(),
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-staff.service', () => ({
  listAdminUsers: h.listAdminUsers,
  listPendingAccountDeletions: h.listPendingAccountDeletions,
}));

import AdminStaffPage from '@/app/admin/staff/page';
import AdminDeletionsPage from '@/app/admin/deletions/page';
import {
  AdminStaffClient,
  CustomerCodSection,
  PinRevealModal,
  StaffTable,
} from '@/components/admin/AdminStaffClient';
import type { AdminUserRow } from '@/components/admin/AdminStaffClient';
import {
  AdminDeletionsClient,
  DeletionApprovalModal,
  DeletionRequestCard,
  DeletionWarningBanner,
} from '@/components/admin/AdminDeletionsClient';
import type { DeletionRequest } from '@/components/admin/AdminDeletionsClient';

const BANNER = 'Confirm no PG bank refund or manual debit occurred within the last 14 days before approving.';

const user = (over: Record<string, unknown>): AdminUserRow =>
  ({
    id: 'u-1',
    phone: '+919876543210',
    full_name: 'Rider One',
    role: 'DELIVERY_PARTNER',
    is_active: true,
    cod_blocked: false,
    pin_failed_attempts: 0,
    pin_locked_until: null,
    is_pin_locked: false,
    ...over,
  }) as unknown as AdminUserRow;

const request = (over: Record<string, unknown>): DeletionRequest =>
  ({
    id: 'd-1',
    phone: '+919876543210',
    full_name: 'Asha Customer',
    cod_blocked: false,
    deletion_requested_at: '2026-12-01T10:00:00Z',
    can_approve: true,
    blockers: [],
    ...over,
  }) as unknown as DeletionRequest;

beforeEach(() => {
  h.session = { role: 'CUSTOMER', userId: 'admin-1', fullName: 'Boss' };
  h.listAdminUsers.mockReset();
  h.listPendingAccountDeletions.mockReset();
});

describe('AdminStaffPage', () => {
  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound() before any loader runs', async (role) => {
    h.session = { role, userId: 'x', fullName: 'x' };
    await expect(AdminStaffPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listAdminUsers).not.toHaveBeenCalled();
  });

  it('SUPER_ADMIN renders cleanly', async () => {
    h.session = { role: 'SUPER_ADMIN', userId: 'admin-1', fullName: 'Boss' };
    h.listAdminUsers.mockResolvedValue({ view: 'staff', users: [user({})] });
    const html = renderToStaticMarkup(await AdminStaffPage());
    expect(h.listAdminUsers).toHaveBeenCalledTimes(2);
    expect(html).toContain('Rider One');
  });
});

describe('AdminDeletionsPage', () => {
  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound() before the loader runs', async (role) => {
    h.session = { role, userId: 'x', fullName: 'x' };
    await expect(AdminDeletionsPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listPendingAccountDeletions).not.toHaveBeenCalled();
  });

  it('SUPER_ADMIN renders cleanly', async () => {
    h.session = { role: 'SUPER_ADMIN', userId: 'admin-1', fullName: 'Boss' };
    h.listPendingAccountDeletions.mockResolvedValue({ requests: [request({})], warning_banner: BANNER });
    const html = renderToStaticMarkup(await AdminDeletionsPage());
    expect(h.listPendingAccountDeletions).toHaveBeenCalledTimes(1);
    expect(html).toContain('Asha Customer');
    expect(html).toContain(BANNER);
  });
});

describe('StaffTable / AdminStaffClient', () => {
  const rows = [
    user({ id: 'admin-1', full_name: 'Boss', role: 'SUPER_ADMIN' }),
    user({ id: 'u-2', full_name: 'Ops Person', role: 'OPERATIONS_STAFF', is_active: false }),
    user({ id: 'u-3', full_name: 'Locked Rider', is_pin_locked: true, pin_failed_attempts: 5, pin_encrypted: 'v1:SECRET:CIPHER' }),
  ];

  it('renders roles, badges, current account and Reveal PIN with no PIN data', () => {
    const html = renderToStaticMarkup(<StaffTable staff={rows} currentAdminUserId="admin-1" />);
    for (const role of ['SUPER_ADMIN', 'OPERATIONS_STAFF', 'DELIVERY_PARTNER']) expect(html).toContain(role);
    expect(html).toContain('Inactive');
    expect(html).toContain('PIN Locked');
    expect(html.match(/Current Account/g)).toHaveLength(1);
    expect(html).toContain('Reveal PIN');
    expect(html).toContain('Edit');
    expect(html).not.toContain('pin_encrypted');
    expect(html).not.toContain('v1:SECRET');
  });

  it('client renders both tabs and create form', () => {
    const html = renderToStaticMarkup(
      <AdminStaffClient initialStaff={rows} initialCustomers={[]} currentAdminUserId="admin-1" />,
    );
    expect(html).toContain('Staff &amp; Riders');
    expect(html).toContain('Customer COD Controls');
    expect(html).toContain('Create Staff');
    expect(html).not.toContain('pin_encrypted');
    expect(html).not.toMatch(/\b\d{6}\b(?=<\/p>)/);
  });
});

describe('PinRevealModal', () => {
  const target = { id: 'u-3', full_name: 'Locked Rider' };

  it('shows the audit notice and confirm button before reveal', () => {
    const html = renderToStaticMarkup(<PinRevealModal target={target} />);
    expect(html).toContain('STAFF_PIN_REVEALED');
    expect(html).toContain('security_audit_logs');
    expect(html).toContain('Confirm &amp; Reveal PIN');
    expect(html).not.toContain('data-revealed-pin');
  });

  it('shows the revealed PIN when provided', () => {
    const html = renderToStaticMarkup(<PinRevealModal target={target} revealedPin="482915" />);
    expect(html).toContain('482915');
    expect(html).not.toContain('Confirm &amp; Reveal PIN');
  });
});

describe('CustomerCodSection', () => {
  const customers = [
    user({ id: 'c-1', full_name: 'Blocked Cust', role: 'CUSTOMER', cod_blocked: true }),
    user({ id: 'c-2', full_name: 'Free Cust', role: 'CUSTOMER', cod_blocked: false }),
  ];

  it('renders status badges and disables toggles until a 3-char reason is given', () => {
    const html = renderToStaticMarkup(<CustomerCodSection customers={customers} reasonById={{ 'c-2': 'abuse' }} />);
    expect(html).toContain('COD Blocked');
    expect(html).toContain('COD Allowed');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Unblock COD<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Block COD<\/button>/);
    expect(html).toContain('Reason (min 3 characters)');
  });
});

describe('Deletions UI', () => {
  it('banner is a persistent alert with the 14-day warning', () => {
    const html = renderToStaticMarkup(<DeletionWarningBanner warningBanner={BANNER} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain(BANNER);
  });

  it('client renders the banner and requests', () => {
    const html = renderToStaticMarkup(<AdminDeletionsClient initialRequests={[request({})]} warningBanner={BANNER} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain(BANNER);
    expect(html).toContain('Asha Customer');
  });

  it('card lists blockers and disables approval when can_approve is false', () => {
    const html = renderToStaticMarkup(
      <DeletionRequestCard
        request={request({
          can_approve: false,
          blockers: [
            { code: 'OPEN_ORDERS', count: 2, message: 'Wait for orders.' },
            {
              code: 'NON_ZERO_WALLET_BALANCE',
              available_balance_paise: 12000,
              locked_balance_paise: 500,
              total_balance_paise: 12500,
              message: 'Wallet balance must be ₹0.',
            },
          ],
        })}
      />,
    );
    expect(html).toContain('OPEN_ORDERS');
    expect(html).toContain('NON_ZERO_WALLET_BALANCE');
    expect(html).toContain('₹120.00');
    expect(html).toContain('₹125.00');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve &amp; Anonymize<\/button>/);
  });

  it('card enables approval when can_approve is true', () => {
    const html = renderToStaticMarkup(<DeletionRequestCard request={request({})} />);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Approve &amp; Anonymize<\/button>/);
  });

  it('card shows the COD hash retention notice', () => {
    const html = renderToStaticMarkup(<DeletionRequestCard request={request({ cod_blocked: true })} />);
    expect(html).toContain('COD Blocked (Abuse Hash Retained)');
    expect(html).toContain('salted HMAC');
  });

  it('modal gates the final confirm on the checkbox', () => {
    const req = { id: 'd-1', full_name: 'Asha Customer', cod_blocked: false } as never;
    const off = renderToStaticMarkup(<DeletionApprovalModal request={req} warningBanner={BANNER} confirmed={false} />);
    expect(off).toContain(BANNER);
    expect(off).toContain('I confirm no PG bank refund or manual wallet debit');
    expect(off).not.toContain('checked=""');
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Permanently Approve &amp; Anonymize<\/button>/);
    const on = renderToStaticMarkup(<DeletionApprovalModal request={req} warningBanner={BANNER} confirmed />);
    expect(on).not.toMatch(/<button[^>]*disabled=""[^>]*>Permanently Approve &amp; Anonymize<\/button>/);
  });
});
