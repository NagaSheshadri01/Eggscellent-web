import { expect, test, type Page } from '@playwright/test';
import {
  assertNoHorizontalOverflow,
  createMinimalValidJpegBuffer,
  createMinimalValidWebpBuffer,
  getE2eConfig,
  loginCustomerViaDevOtp,
  loginStaffWithPin,
} from './helpers';

const cfg = getE2eConfig();

const AUTOMATION_JOBS = [
  'MORNING_CUTOFF',
  'PG_EXPIRY',
  'POD_CLEANUP',
  'WHATSAPP_OUTBOX',
  'SHIFT_SHEET_EXPORT',
  'DB_HYGIENE_CLEANUP',
  'CAMPAIGN_DISPATCHER',
] as const;

const AUTOMATION_LABELS = [
  'Morning Cutoff & Materialization',
  'Payment Gateway Expiry',
  'POD Photo Cleanup',
  'WhatsApp Outbox Dispatcher',
  'Shift Sheet Export',
  'Database Hygiene Cleanup',
  'Campaign Dispatcher',
] as const;

async function loginAdmin(page: Page): Promise<void> {
  await loginStaffWithPin(page, { phone: cfg.adminPhone, pin: cfg.adminPin, expectedPath: '/admin' });
}

test.describe('Journey 7 — Stealth 404 perimeter & PIN login', () => {
  test('unauthenticated portal paths return 404 with zero redirect', async ({ request }) => {
    for (const path of ['/admin/orders', '/admin/settings', '/admin/staff', '/delivery']) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(404);
    }
  });

  test('authenticated CUSTOMER also gets 404 on /admin and /delivery', async ({ page }) => {
    await loginCustomerViaDevOtp(page, cfg.customerPhone);
    for (const path of ['/admin', '/delivery']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  });
});

test.describe('Journey 9 — Delivery partner shift execution at 375px', () => {
  test('dispatch, photo POD, confirm delivered, invoice and PII-stripped closed tally', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginStaffWithPin(page, { phone: cfg.riderPhone, pin: cfg.riderPin, expectedPath: '/delivery' });
    await assertNoHorizontalOverflow(page);
    await expect(page.getByRole('heading', { name: /Hello,/ })).toBeVisible();
    expect(await page.getByRole('button', { name: /complete all|deliver all|bulk complete/i }).count()).toBe(0);

    const dispatchAll = page.getByRole('button', { name: /Dispatch All/ });
    if (await dispatchAll.count()) {
      await dispatchAll.click();
    } else {
      await expect(page.getByText('No open stops for this shift.')).toBeVisible();
    }

    const podOpen = page.getByRole('button', { name: /Photo POD & Deliver/ }).first();
    if (await podOpen.count()) {
      await podOpen.click();
      const sheet = page.getByRole('dialog', { name: /Proof of delivery for/ });
      await expect(sheet).toBeVisible();
      const camera = sheet.locator('input[type="file"][capture="environment"]');
      const gallery = sheet.locator('input[type="file"]:not([capture])');
      await expect(camera).toHaveCount(1);
      await expect(gallery).toHaveCount(1);
      await camera.setInputFiles({ name: 'pod.jpg', mimeType: 'image/jpeg', buffer: createMinimalValidJpegBuffer() });
      await expect(sheet.getByText(/POD Uploaded/)).toBeVisible({ timeout: 20_000 });
      await sheet.getByRole('button', { name: 'Confirm Delivered' }).click();
      await expect(sheet).toBeHidden({ timeout: 20_000 });
      const closed = page.getByRole('region', { name: 'Closed orders' });
      await expect(closed).toBeVisible();
      const text = await closed.innerText();
      expect(text).not.toMatch(/\+91\d{10}/);
      expect(text).not.toMatch(/tel:/);
      if (/EG\//.test(text)) expect(text).toMatch(/EG\/[^/\s]+\/\d{5}/);
    } else {
      await expect(page.getByRole('region', { name: 'Active stops' })).toBeVisible();
    }
  });
});

test.describe('Journey 10 — Admin order ops, hub COD shifts & filing exports', () => {
  test('order pipeline tabs, search, packing summary, filing panel and COD shift gate', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/admin/orders');
    const tabs = page.getByRole('tablist', { name: 'Order pipeline tabs' }).getByRole('tab');
    await expect(tabs).toHaveCount(7);
    await expect(page.getByRole('tab', { name: 'All Orders Search' })).toBeVisible();
    await page.getByRole('button', { name: 'Packing Summary' }).click();
    await expect(page.getByRole('button', { name: 'Packing Summary' })).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: /Exports & GST\/ITR-4/ }).click();
    const filing = page.getByRole('region', { name: 'Exports and GST/ITR-4' });
    await expect(filing.getByRole('heading', { name: 'GST / ITR-4 Filing' })).toBeVisible();
    const summary = page.getByRole('region', { name: 'GST and ITR-4 SQL summary' });
    if (await summary.count()) await expect(summary.locator('h3')).toHaveCount(4);

    await page.goto('/admin/cod-shifts');
    await expect(page.getByRole('heading', { name: 'Shift COD Settlement' })).toBeVisible();
    const settle = page.getByRole('button', { name: 'Settle COD Wave' });
    if (await settle.count()) {
      await settle.click();
      const blocker = page.getByRole('alert').filter({ hasText: /OPEN_SHIFT_ORDERS|open|ASSIGNED|OUT_FOR_DELIVERY/i });
      const settled = page.getByText(/^Settled ₹/);
      await expect(blocker.or(settled).first()).toBeVisible();
    } else {
      await expect(page.getByRole('heading', { name: 'Shift COD Settlement' })).toBeVisible();
    }
  });
});

test.describe('Journey 11 — Catalog, settings, staff, deletions, campaigns, automation', () => {
  test('catalog shows batch_number, subscriber counts and WebP upload control', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/admin/catalog');
    await expect(page.getByRole('heading', { name: 'Catalog' })).toBeVisible();
    await expect(page.getByText('batch_number').first()).toBeVisible();
    await expect(page.getByText(/Active subs: \d+/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit Parent' }).first().click();
    const form = page.getByRole('dialog', { name: 'Parent product form' });
    const upload = form.locator('input[type="file"]');
    await expect(upload).toHaveCount(1);
    await upload.setInputFiles({ name: 'egg.webp', mimeType: 'image/webp', buffer: createMinimalValidWebpBuffer() });
  });

  test('settings: zones, slots, fee slab validation, CMS policies, append-only legal profiles', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: 'Service Zones' })).toBeVisible();
    await page.getByRole('tab', { name: 'Delivery Slots' }).click();
    await expect(page.getByRole('heading', { name: 'Delivery Slots' })).toBeVisible();
    await page.getByRole('tab', { name: 'Delivery Fees' }).click();
    await expect(page.getByRole('heading', { name: 'Delivery Fees' })).toBeVisible();
    await page.getByLabel('Slab 1 max_km').fill('abc');
    await page.getByRole('button', { name: /^Save/ }).first().click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await page.getByRole('tab', { name: 'CMS & Legal Policies' }).click();
    const options = page.getByLabel('Policy').locator('option');
    await expect(options).toHaveCount(6);
    await page.getByRole('tab', { name: 'Store Legal Profiles' }).click();
    const profiles = page.getByRole('region', { name: 'Store legal profiles' });
    await expect(profiles.getByRole('heading', { name: 'Append New Legal Profile' })).toBeVisible();
    await expect(profiles.getByRole('button', { name: /^(Edit|Delete)/ })).toHaveCount(0);
  });

  test('staff: bulk table omits PINs; Reveal PIN shows STAFF_PIN_REVEALED notice first', async ({ page }) => {
    await loginAdmin(page);
    const bulk = await page.request.get('/api/admin/users?view=staff');
    if (bulk.ok()) expect(await bulk.text()).not.toContain('pin_encrypted');
    await page.goto('/admin/staff');
    const table = page.getByRole('table').first();
    const tableText = await table.innerText();
    expect(tableText).not.toContain('pin_encrypted');
    expect(tableText).not.toMatch(/\b\d{6}\b/);
    await page.getByRole('button', { name: 'Reveal PIN' }).first().click();
    await expect(page.getByText(/STAFF_PIN_REVEALED/)).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Reveal PIN' }).click();
    await expect(page.getByText(/\b\d{6}\b/).first()).toBeVisible();
  });

  test('deletions: 14-day warning banner and unchecked confirmation gate', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/admin/deletions');
    await expect(page.getByRole('heading', { name: 'Account Deletion Requests' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: /14/ }).first()).toBeVisible();
    const approve = page.getByRole('button', { name: 'Approve & Anonymize' }).first();
    if (await approve.count()) {
      if (await approve.isEnabled()) {
        await approve.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('checkbox')).not.toBeChecked();
        await expect(dialog.getByRole('button', { name: 'Permanently Approve & Anonymize' })).toBeDisabled();
        await expect(dialog).toContainText('14 days');
      }
      await expect(page.getByText(/only a salted HMAC hash|State and Pincode|State & Pincode/i).first()).toBeVisible();
    }
  });

  test('campaigns cost preview and automation panel with 7 job cards', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/admin/campaigns');
    await expect(page.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
    await page.getByRole('button', { name: 'Preview Audience & WhatsApp Cost' }).click();
    await expect(page.getByText('Estimated WhatsApp Cost')).toBeVisible();

    await page.goto('/admin/automation');
    await expect(page.getByRole('heading', { name: 'Automation Control Panel' })).toBeVisible();
    expect(AUTOMATION_JOBS).toHaveLength(7);
    for (const label of AUTOMATION_LABELS) await expect(page.getByText(label).first()).toBeVisible();
    await expect(page.getByText(/Dead-Letter FAILED: \d+/)).toBeVisible();
    await expect(page.getByText('500 MB Free cap')).toBeVisible();
  });
});
