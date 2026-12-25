import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { role: 'CUSTOMER', userId: 'admin-1', fullName: 'Boss' } as { role: string; userId: string; fullName: string },
  listAdminUsers: vi.fn(),
  listPendingAccountDeletions: vi.fn(),
  listNotificationCampaigns: vi.fn(),
  listAdminCatalog: vi.fn(),
  listAdminServiceZones: vi.fn(),
  listAutomationSchedules: vi.fn(),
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

vi.mock('@/server/domain/admin-automation.service', () => ({
  listNotificationCampaigns: h.listNotificationCampaigns,
  listAutomationSchedules: h.listAutomationSchedules,
}));
vi.mock('@/server/domain/admin-catalog.service', () => ({ listAdminCatalog: h.listAdminCatalog }));
vi.mock('@/server/domain/admin-settings.service', () => ({ listAdminServiceZones: h.listAdminServiceZones }));

import AdminCampaignsPage from '@/app/admin/campaigns/page';
import AdminAutomationPage from '@/app/admin/automation/page';
import {
  AdminCampaignsClient,
  CampaignBuilderForm,
  CampaignCostPreviewCard,
  CampaignListTable,
  initialFormState,
} from '@/components/admin/AdminCampaignsClient';
import type { CampaignRow } from '@/components/admin/AdminCampaignsClient';
import {
  AdminAutomationClient,
  AutomationJobCard,
  formatBytesToMb,
  formatManualRunFeedback,
} from '@/components/admin/AdminAutomationClient';
import type { AutomationData } from '@/components/admin/AdminAutomationClient';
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
  h.listNotificationCampaigns.mockReset();
  h.listAdminCatalog.mockReset();
  h.listAdminServiceZones.mockReset();
  h.listAutomationSchedules.mockReset();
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

/* ───────────── M5.7b: campaigns & automation ───────────── */

const VARIANT_ID = '11111111-1111-4111-8111-111111111111';
const PARENTS = [{ id: 'p-1', name: 'Country Eggs', variants: [{ id: VARIANT_ID, label: 'Tray of 30' }] }] as never;
const ZONES = [{ id: 'z-1', name: 'Gachibowli' }] as never;

const campaign = (over: Record<string, unknown>): CampaignRow =>
  ({
    id: 'c-1',
    name: 'Diwali Promo',
    channel: 'WHATSAPP',
    schedule_type: 'ONCE',
    scheduled_date: '2026-12-30',
    run_time_ist: '09:00:00',
    is_enabled: true,
    last_run_ist_date: null,
    created_at: '2026-12-01T10:00:00Z',
    ...over,
  }) as unknown as CampaignRow;

const PREVIEW = {
  matched_customer_count: 120,
  in_app_recipient_count: 120,
  whatsapp_recipient_count: 80,
  per_message_cost_paise: 88,
  estimated_whatsapp_cost_paise: 7040,
  category: 'MARKETING' as const,
};

const JOB_KEYS = [
  'MORNING_CUTOFF',
  'PG_EXPIRY',
  'POD_CLEANUP',
  'WHATSAPP_OUTBOX',
  'SHIFT_SHEET_EXPORT',
  'DB_HYGIENE_CLEANUP',
  'CAMPAIGN_DISPATCHER',
];

const automation = (over: Record<string, unknown> = {}, jobOver: Record<string, unknown> = {}): AutomationData =>
  ({
    jobs: JOB_KEYS.map((job_key) => ({
      job_key,
      is_enabled: true,
      run_time_ist: '02:00:00',
      interval_minutes: 5,
      config_json: { timeout_minutes: 30, retention_days: 90 },
      last_run_at: '2026-12-24T20:30:00Z',
      last_status: job_key === 'PG_EXPIRY' ? 'FAILED' : 'SUCCEEDED',
      last_error: job_key === 'PG_EXPIRY' ? 'gateway timeout boom' : null,
      last_completed_delivery_date: '2026-12-25',
      ...jobOver,
    })),
    badges: {
      whatsapp_dead_letter_failed_count: 2,
      whatsapp_dead_letter_alert: false,
      db_size_bytes: 100 * 1024 * 1024,
      db_size_alert: false,
    },
    morning_cutoff_window: {
      today_ist: '2026-12-25',
      tomorrow_ist: '2026-12-26',
      default_target_date: '2026-12-26',
      can_run_today: false,
    },
    ...over,
  }) as unknown as AutomationData;

describe('AdminCampaignsPage / AdminAutomationPage', () => {
  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound() before any loader runs', async (role) => {
    h.session = { role, userId: 'x', fullName: 'x' };
    await expect(AdminCampaignsPage({ searchParams: Promise.resolve({}) })).rejects.toBe(h.notFoundSentinel);
    await expect(AdminAutomationPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listNotificationCampaigns).not.toHaveBeenCalled();
    expect(h.listAdminCatalog).not.toHaveBeenCalled();
    expect(h.listAdminServiceZones).not.toHaveBeenCalled();
    expect(h.listAutomationSchedules).not.toHaveBeenCalled();
  });

  const arrange = () => {
    h.session = { role: 'SUPER_ADMIN', userId: 'admin-1', fullName: 'Boss' };
    h.listNotificationCampaigns.mockResolvedValue({ campaigns: [campaign({})] });
    h.listAdminCatalog.mockResolvedValue({ parents: PARENTS });
    h.listAdminServiceZones.mockResolvedValue({ zones: ZONES });
  };

  it('campaigns page renders for SUPER_ADMIN and forwards a valid variant_id', async () => {
    arrange();
    const html = renderToStaticMarkup(await AdminCampaignsPage({ searchParams: Promise.resolve({ variant_id: VARIANT_ID }) }));
    expect(html).toContain('Diwali Promo');
    expect(html).toContain('Pre-filtered to active subscribers of selected SKU');
  });

  it('campaigns page ignores an invalid or missing variant_id', async () => {
    arrange();
    const bad = renderToStaticMarkup(await AdminCampaignsPage({ searchParams: Promise.resolve({ variant_id: 'not-a-uuid' }) }));
    expect(bad).not.toContain('Pre-filtered to active subscribers');
    const none = renderToStaticMarkup(await AdminCampaignsPage({ searchParams: Promise.resolve({}) }));
    expect(none).not.toContain('Pre-filtered to active subscribers');
  });

  it('automation page renders for SUPER_ADMIN', async () => {
    h.session = { role: 'SUPER_ADMIN', userId: 'admin-1', fullName: 'Boss' };
    h.listAutomationSchedules.mockResolvedValue(automation());
    const html = renderToStaticMarkup(await AdminAutomationPage());
    expect(h.listAutomationSchedules).toHaveBeenCalledTimes(1);
    expect(html).toContain('MORNING_CUTOFF');
  });
});

describe('Campaign UI', () => {
  it('cost preview card shows counts, opt-in note and formatted INR cost', () => {
    const html = renderToStaticMarkup(<CampaignCostPreviewCard preview={PREVIEW} />);
    expect(html).toContain('marketing_whatsapp_opt_in = true');
    expect(html).toContain('Estimated WhatsApp Cost');
    expect(html).toContain('₹70.40');
    expect(html).toContain('₹0.88');
    expect(html).toContain('120');
    expect(html).toContain('80');
  });

  it('builder form shows SKU banner and defaults when prefiltered', () => {
    const form = initialFormState(VARIANT_ID);
    expect(form.audience).toBe('ACTIVE_SUBSCRIBERS');
    expect(form.variant_id).toBe(VARIANT_ID);
    const html = renderToStaticMarkup(<CampaignBuilderForm form={form} parents={PARENTS} zones={ZONES} prefiltered preview={PREVIEW} />);
    expect(html).toContain('Pre-filtered to active subscribers of selected SKU');
    expect(html).toContain('Preview Audience &amp; WhatsApp Cost');
    expect(html).toContain('Create Campaign');
    expect(html).toContain('Gachibowli');
    expect(html).toContain('Estimated WhatsApp Cost');
  });

  it('builder form omits banner when not prefiltered and requires template for WhatsApp', () => {
    const form = { ...initialFormState(null), channel: 'BOTH' as const };
    const html = renderToStaticMarkup(<CampaignBuilderForm form={form} parents={PARENTS} zones={ZONES} />);
    expect(html).not.toContain('Pre-filtered to active subscribers');
    expect(html).toContain('WhatsApp template name');
  });

  it('list table renders toggle and disables Send when campaign is disabled', () => {
    const html = renderToStaticMarkup(
      <CampaignListTable campaigns={[campaign({}), campaign({ id: 'c-2', name: 'Off One', is_enabled: false })]} />,
    );
    expect(html).toContain('Diwali Promo');
    expect(html).toContain('ONCE · 2026-12-30 · 09:00:00');
    expect(html).toContain('Turn OFF');
    expect(html).toContain('Turn ON');
    expect(html.match(/<button[^>]*disabled=""[^>]*>Send \/ Fan-Out Now<\/button>/g)).toHaveLength(1);
  });

  it('client renders builder and list', () => {
    const html = renderToStaticMarkup(
      <AdminCampaignsClient initialCampaigns={[campaign({})]} parents={PARENTS} zones={ZONES} initialVariantId={null} />,
    );
    expect(html).toContain('Campaign Builder');
    expect(html).toContain('Diwali Promo');
  });
});

describe('Automation UI', () => {
  it('formatBytesToMb handles null and values', () => {
    expect(formatBytesToMb(null)).toBe('Not reported yet');
    expect(formatBytesToMb(367001600)).toBe('350.0 MB');
  });

  describe('formatManualRunFeedback', () => {
    const result = (over: Record<string, unknown>) => ({ jobKey: 'PG_EXPIRY', executedAt: 'now', ...over });

    it('200 executed -> success', () => {
      const fb = formatManualRunFeedback(true, {
        ok: true,
        skipped: false,
        reason: null,
        job_key: 'PG_EXPIRY',
        target_delivery_date: null,
        result: result({ ok: true, skipped: false }),
      });
      expect(fb).toEqual({ kind: 'success', text: 'Job executed successfully.' });
    });

    it('200 LEASE_HELD -> info', () => {
      const fb = formatManualRunFeedback(true, {
        ok: true,
        skipped: true,
        reason: 'LEASE_HELD',
        job_key: 'PG_EXPIRY',
        result: result({ ok: true, skipped: true, reason: 'LEASE_HELD' }),
      });
      expect(fb).toEqual({ kind: 'info', text: 'Job is already running (active lease held) — skipped duplicate trigger.' });
    });

    it('502 CRON_JOB_FAILED -> error with safe server message', () => {
      const fb = formatManualRunFeedback(false, { error: { code: 'CRON_JOB_FAILED', message: 'rpc timeout after 15s' } });
      expect(fb.kind).toBe('error');
      expect(fb.text).toContain('rpc timeout after 15s');
      expect(fb.text).not.toContain('Job triggered');
    });

    it('503 MAINTENANCE_MODE_FULL -> error', () => {
      const fb = formatManualRunFeedback(false, {
        error: { code: 'MAINTENANCE_MODE_FULL', message: 'Automation execution is paused while MAINTENANCE_MODE is FULL.' },
      });
      expect(fb.kind).toBe('error');
      expect(fb.text).toContain('MAINTENANCE_MODE is FULL');
      expect(fb.text).not.toContain('Job triggered');
    });

    it('falls back safely on failed result payloads and unparseable bodies', () => {
      expect(formatManualRunFeedback(true, { ok: true, result: { ok: false, error: 'boom' } })).toEqual({ kind: 'error', text: 'boom' });
      expect(formatManualRunFeedback(false, null)).toEqual({ kind: 'error', text: 'Manual job execution failed.' });
      expect(formatManualRunFeedback(true, { ok: false })).toEqual({ kind: 'error', text: 'Manual job execution failed.' });
    });
  });

  it('client renders all 7 job cards with status and last_error', () => {
    const html = renderToStaticMarkup(<AdminAutomationClient initialData={automation()} />);
    for (const k of JOB_KEYS) expect(html).toContain(`data-job-key="${k}"`);
    expect(html).toContain('SUCCEEDED');
    expect(html).toContain('FAILED');
    expect(html).toContain('gateway timeout boom');
    expect(html).toContain('Run Cutoff Now');
    expect(html.match(/>Run Now</g)).toHaveLength(6);
  });

  it('renders never-run status', () => {
    const data = automation({}, { last_status: 'NEVER_RUN', last_run_at: null, last_error: null });
    const html = renderToStaticMarkup(<AdminAutomationClient initialData={data} />);
    expect(html).toContain('NEVER_RUN');
    expect(html).not.toContain('Last error');
  });

  it('WHATSAPP_OUTBOX shows dead-letter badge in normal and alert styling', () => {
    const base = automation();
    const job = base.jobs.find((j) => j.job_key === 'WHATSAPP_OUTBOX')!;
    const normal = renderToStaticMarkup(<AutomationJobCard job={job} badges={base.badges} window={base.morning_cutoff_window} />);
    expect(normal).toContain('Dead-Letter FAILED: 2');
    expect(normal).toContain('Pausing retains messages safely in queue');
    expect(normal).not.toContain('text-cutoff');
    const alert = renderToStaticMarkup(
      <AutomationJobCard
        job={job}
        badges={{ ...base.badges, whatsapp_dead_letter_failed_count: 11, whatsapp_dead_letter_alert: true }}
        window={base.morning_cutoff_window}
      />,
    );
    expect(alert).toContain('Dead-Letter FAILED: 11');
    expect(alert).toContain('bg-locked text-cutoff');
  });

  it('DB_HYGIENE_CLEANUP shows size badge in normal and alert styling', () => {
    const base = automation();
    const job = base.jobs.find((j) => j.job_key === 'DB_HYGIENE_CLEANUP')!;
    const normal = renderToStaticMarkup(<AutomationJobCard job={job} badges={base.badges} window={base.morning_cutoff_window} />);
    expect(normal).toContain('100.0 MB');
    expect(normal).toContain('500 MB Free cap');
    expect(normal).not.toContain('bg-locked text-cutoff');
    const alert = renderToStaticMarkup(
      <AutomationJobCard job={job} badges={{ ...base.badges, db_size_bytes: 367001600, db_size_alert: true }} window={base.morning_cutoff_window} />,
    );
    expect(alert).toContain('350.0 MB');
    expect(alert).toContain('bg-locked text-cutoff');
    const unknown = renderToStaticMarkup(
      <AutomationJobCard job={job} badges={{ ...base.badges, db_size_bytes: null }} window={base.morning_cutoff_window} />,
    );
    expect(unknown).toContain('Not reported yet');
  });

  it('MORNING_CUTOFF offers today_ist only when can_run_today', () => {
    const base = automation();
    const job = base.jobs.find((j) => j.job_key === 'MORNING_CUTOFF')!;
    const closed = renderToStaticMarkup(<AutomationJobCard job={job} badges={base.badges} window={base.morning_cutoff_window} />);
    expect(closed).not.toContain('today_ist');
    expect(closed).toContain("Today&#x27;s cutoff is only permitted before 6:00 AM IST");
    expect(closed).toContain('2026-12-26');
    const open = renderToStaticMarkup(
      <AutomationJobCard job={job} badges={base.badges} window={{ ...base.morning_cutoff_window, can_run_today: true }} />,
    );
    expect(open).toContain('today_ist');
    expect(open).not.toContain('only permitted before 6:00 AM IST');
  });
});
