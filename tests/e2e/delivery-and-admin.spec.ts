import { expect, test } from '@playwright/test';
import {
  E2E_AUTH_STATES,
  assertNoHorizontalOverflow,
  assertTouchTargetsMin44px,
  attachConsoleErrorCollector,
  createMinimalValidJpegBuffer,
  createMinimalValidWebpBuffer,
} from './helpers';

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

const STEALTH_PATHS = [
  '/admin/orders',
  '/admin/settings',
  '/admin/staff',
  '/admin/deletions',
  '/admin/campaigns',
  '/admin/automation',
  '/delivery',
] as const;

const SHIFT_SHEET_HEADER = 'route_sequence,order_number,status,slot_name,partner_name';
const INVOICE_NUMBER = /^EG\/\d{4}\/\d{5}$/;
/** Browsers log intentional 4xx API answers (stealth 404s, 409 blockers) as console errors. */
const EXPECTED_HTTP_4XX = /Failed to load resource: the server responded with a status of 4(04|09|22|23)/i;

function todayIst(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

test.describe('Journey 7 — Stealth 404 perimeter @staging-smoke', () => {
  test('unauthenticated portal paths return 404 with zero redirect', async ({ request }) => {
    for (const path of STEALTH_PATHS) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(404);
      expect(res.headers()['location'], path).toBeUndefined();
    }
  });

  test('stealth 404 page renders with zero console errors', async ({ page }) => {
    const consoleErrors = attachConsoleErrorCollector(page, { ignorePatterns: [EXPECTED_HTTP_4XX] });
    for (const path of ['/admin/orders', '/delivery']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      expect(new URL(page.url()).pathname, path).toBe(path);
    }
    consoleErrors.assertZeroErrors();
  });
});

test.describe('Journey 7b — Authenticated CUSTOMER portal isolation', () => {
  test.use({ storageState: E2E_AUTH_STATES.customer });

  test('authenticated CUSTOMER also gets 404 on /admin and /delivery', async ({ page }) => {
    for (const path of ['/admin', '/delivery']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  });
});

test.describe('Journey 8 — Morning cutoff & shift sheet export', () => {
  test.use({ storageState: E2E_AUTH_STATES.admin });

  test('automation shows MORNING_CUTOFF and SHIFT_SHEET_EXPORT readouts; shift-sheet CSV downloads', async ({ page }) => {
    const consoleErrors = attachConsoleErrorCollector(page);
    await page.goto('/admin/automation');
    await expect(page.getByRole('heading', { name: 'Automation Control Panel' })).toBeVisible();
    for (const key of ['MORNING_CUTOFF', 'SHIFT_SHEET_EXPORT'] as const) {
      const card = page.locator(`article[data-job-key="${key}"]`);
      await expect(card, key).toBeVisible();
      await expect(card.getByText(/^Last run: /)).toBeVisible();
      await expect(card.getByText(/^(Active|Paused)$/).first()).toBeVisible();
    }

    const csv = await page.request.get(`/api/admin/orders/shift-sheet?delivery_date=${todayIst()}`);
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    expect(csv.headers()['cache-control']).toContain('no-store');
    const firstLine = (await csv.text()).replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '';
    expect(firstLine.startsWith(SHIFT_SHEET_HEADER)).toBe(true);
    consoleErrors.assertZeroErrors();
  });
});

test.describe('Journey 9 — Delivery partner shift execution at 375px', () => {
  test.use({ storageState: E2E_AUTH_STATES.rider });

  test('dispatch, photo POD, confirm delivered, EG/{FY}/{NNNNN} invoice and PII-stripped closed tally', async ({ page }) => {
    const consoleErrors = attachConsoleErrorCollector(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/delivery');
    await expect(page.getByRole('heading', { name: /Hello,/ })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertTouchTargetsMin44px(page, 'button, a[href^="tel:"], select');
    expect(await page.getByRole('button', { name: /complete all|deliver all|bulk complete/i }).count()).toBe(0);

    const dispatchAll = page.getByRole('button', { name: /Dispatch All/ });
    if (await dispatchAll.count()) {
      await dispatchAll.click();
    } else {
      await expect(page.getByRole('region', { name: 'Active stops' })).toBeVisible();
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

      const completeRespPromise = page.waitForResponse(
        (res) => /\/api\/delivery\/orders\/[^/]+\/complete$/.test(new URL(res.url()).pathname) && res.request().method() === 'POST',
      );
      await sheet.getByRole('button', { name: 'Confirm Delivered' }).click();
      const completeResp = await completeRespPromise;
      expect(completeResp.status()).toBe(200);
      const invoice = /"invoice_number"\s*:\s*"([^"]+)"/.exec(await completeResp.text())?.[1];
      expect(invoice).toMatch(INVOICE_NUMBER);
      await expect(sheet).toBeHidden({ timeout: 20_000 });

      const closed = page.getByRole('region', { name: 'Closed orders' });
      await expect(closed).toBeVisible();
      const text = await closed.innerText();
      expect(text).not.toMatch(/\+91\d{10}/);
      expect(text).not.toMatch(/tel:/);
      expect(await closed.locator('a[href^="tel:"]').count()).toBe(0);
      const rendered = text.match(/EG\/\S+/g) ?? [];
      for (const number of rendered) expect(number).toMatch(INVOICE_NUMBER);
    } else {
      await expect(page.getByRole('region', { name: 'Active stops' })).toBeVisible();
    }
    consoleErrors.assertZeroErrors();
  });
});

test.describe('Journeys 10 & 11 — Admin Control Room', () => {
  test.use({ storageState: E2E_AUTH_STATES.admin });

  test.describe('Journey 10 — Admin order ops, multi-wave hub COD shifts & filing exports', () => {
    test('order pipeline tabs, packing summary, filing panel and multi-wave COD shift gate', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page, { ignorePatterns: [EXPECTED_HTTP_4XX] });
      await page.goto('/admin/orders');
      const tabs = page.getByRole('tablist', { name: 'Order pipeline tabs' }).getByRole('tab');
      await expect(tabs).toHaveCount(7);
      await expect(page.getByRole('tab', { name: 'All Orders Search' })).toBeVisible();
      const packing = page.getByRole('button', { name: 'Packing Summary', exact: true });
      await packing.click();
      await expect(packing).toHaveAttribute('aria-expanded', 'true');
      await page.getByRole('button', { name: /Exports & GST\/ITR-4/ }).click();
      const filing = page.getByRole('region', { name: 'Exports and GST/ITR-4' });
      await expect(filing.getByRole('heading', { name: 'GST / ITR-4 Filing' })).toBeVisible();
      const summary = page.getByRole('region', { name: 'GST and ITR-4 SQL summary' });
      if (await summary.count()) await expect(summary.locator('h3')).toHaveCount(4);

      const invalid = await page.request.get('/api/admin/cod-shifts');
      expect(invalid.status()).toBe(400);
      const invalidBody = (await invalid.json()) as { error?: { code?: string; message?: string } };
      expect(typeof invalidBody.error?.code).toBe('string');

      await page.goto('/admin/cod-shifts');
      await expect(page.getByRole('heading', { name: 'Shift COD Settlement' })).toBeVisible();
      const partnerId = await page.getByLabel('Partner').inputValue();
      const shiftDate = await page.getByLabel('Shift date').inputValue();
      const slotId = await page.getByLabel('Slot').inputValue();
      if (partnerId && shiftDate && slotId) {
        const qs = new URLSearchParams({ partner_id: partnerId, shift_date: shiftDate, slot_id: slotId });
        const overview = await page.request.get(`/api/admin/cod-shifts?${qs.toString()}`);
        expect(overview.status()).toBe(200);
        expect(overview.headers()['cache-control']).toContain('no-store');
        const body = (await overview.json()) as {
          open_order_count?: number;
          open_orders?: unknown[];
          settlement_waves?: unknown[];
          unsettled_cod_total_paise?: number;
        };
        expect(typeof body.open_order_count).toBe('number');
        expect(Array.isArray(body.open_orders)).toBe(true);
        expect(Array.isArray(body.settlement_waves)).toBe(true);
        expect(typeof body.unsettled_cod_total_paise).toBe('number');

        await page.getByRole('button', { name: 'Load Shift COD' }).click();
        await expect(page.getByRole('heading', { name: 'Settlement Wave History' })).toBeVisible();
        const statusGroup = page.getByRole('radiogroup', { name: 'Settlement status' });
        await expect(statusGroup.getByRole('radio', { name: /RECONCILED/ })).toBeChecked();
        await expect(statusGroup.getByRole('radio', { name: /SHORTFALL/ })).toBeVisible();
        const waves = page.getByRole('columnheader', { name: 'Wave #' });
        const noWaves = page.getByText('No settlement waves recorded yet for this shift.');
        await expect(waves.or(noWaves).first()).toBeVisible();
        if ((body.open_order_count ?? 0) > 0) {
          await expect(page.getByRole('alert').filter({ hasText: /Hub COD settlement is blocked/ })).toBeVisible();
          const settle = page.getByRole('button', { name: 'Settle COD Wave' });
          if (await settle.isEnabled()) {
            await settle.click();
            await expect(page.getByRole('alert').filter({ hasText: /blocked|OPEN_SHIFT_ORDERS/i }).first()).toBeVisible();
          }
        }
      }
      consoleErrors.assertZeroErrors();
    });
  });

  test.describe('Journey 11 — Catalog, settings, staff, deletions, campaigns, automation', () => {
    test('catalog shows batch_number, subscriber counts and WebP upload control', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page);
      await page.goto('/admin/catalog');
      await expect(page.getByRole('heading', { name: 'Catalog' })).toBeVisible();
      await expect(page.getByText('batch_number').first()).toBeVisible();
      await expect(page.getByText(/Active subs: \d+/).first()).toBeVisible();
      await page.getByRole('button', { name: 'Edit Parent' }).first().click();
      const form = page.getByRole('dialog', { name: 'Parent product form' });
      const upload = form.locator('input[type="file"]');
      await expect(upload).toHaveCount(1);
      await upload.setInputFiles({ name: 'egg.webp', mimeType: 'image/webp', buffer: createMinimalValidWebpBuffer() });
      consoleErrors.assertZeroErrors();
    });

    test('settings: zones, slots, scoped Subscription fee-slab gap error, CMS policies, append-only profiles', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page);
      await page.goto('/admin/settings');
      await expect(page.getByRole('heading', { name: 'Service Zones' })).toBeVisible();
      await page.getByRole('tab', { name: 'Delivery Slots' }).click();
      await expect(page.getByRole('heading', { name: 'Delivery Slots' })).toBeVisible();
      await page.getByRole('tab', { name: 'Delivery Fees' }).click();
      await expect(page.getByRole('heading', { name: 'Delivery Fees' })).toBeVisible();

      const subscriptionFees = page.locator('article[data-scope="SUBSCRIPTION"]');
      await expect(subscriptionFees).toHaveCount(1);
      await subscriptionFees.getByLabel('Pricing mode').selectOption('SLABS');
      await subscriptionFees.getByRole('button', { name: 'Add Slab' }).click();
      const slabCount = await subscriptionFees.getByLabel(/^Slab \d+ min_km$/).count();
      expect(slabCount).toBeGreaterThan(0);
      await expect(subscriptionFees.getByLabel('Slab 1 max_km', { exact: true })).toHaveCount(1);
      if (slabCount === 1) {
        await subscriptionFees.getByLabel('Slab 1 min_km', { exact: true }).fill('2');
      } else {
        const prev = slabCount - 1;
        const prevMin = Number(await subscriptionFees.getByLabel(`Slab ${prev} min_km`, { exact: true }).inputValue()) || 0;
        await subscriptionFees.getByLabel(`Slab ${prev} max_km`, { exact: true }).fill(String(prevMin + 1));
        await subscriptionFees.getByLabel(`Slab ${slabCount} min_km`, { exact: true }).fill(String(prevMin + 5));
        await subscriptionFees.getByLabel(`Slab ${slabCount} fee`, { exact: true }).fill('10');
      }
      await expect(subscriptionFees.getByRole('alert').filter({ hasText: 'Slab validation' })).toBeVisible();
      await expect(subscriptionFees.getByRole('button', { name: 'Save SUBSCRIPTION Fees', exact: true })).toBeDisabled();

      await page.getByRole('tab', { name: 'CMS & Legal Policies' }).click();
      const options = page.getByLabel('Policy').locator('option');
      await expect(options).toHaveCount(6);
      await page.getByRole('tab', { name: 'Store Legal Profiles' }).click();
      const profiles = page.getByRole('region', { name: 'Store legal profiles' });
      await expect(profiles.getByRole('heading', { name: 'Append New Legal Profile' })).toBeVisible();
      await expect(profiles.getByRole('button', { name: /^(Edit|Delete)/ })).toHaveCount(0);
      consoleErrors.assertZeroErrors();
    });

    test('staff: bulk /api/admin/staff list omits PINs; Reveal PIN shows STAFF_PIN_REVEALED notice first', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page);
      const bulk = await page.request.get('/api/admin/staff?view=staff');
      expect(bulk.status()).toBe(200);
      const bulkText = await bulk.text();
      expect(bulkText).not.toContain('pin_encrypted');
      expect(bulkText).not.toContain('v1:');
      await page.goto('/admin/staff');
      const table = page.getByRole('table').first();
      const tableText = await table.innerText();
      expect(tableText).not.toContain('pin_encrypted');
      expect(tableText).not.toMatch(/\b\d{6}\b/);
      await page.getByRole('button', { name: 'Reveal PIN' }).first().click();
      await expect(page.getByText(/STAFF_PIN_REVEALED/)).toBeVisible();
      await page.getByRole('button', { name: 'Confirm & Reveal PIN' }).click();
      await expect(page.getByText(/\b\d{6}\b/).first()).toBeVisible();
      consoleErrors.assertZeroErrors();
    });

    test('deletions: persistent 14-day warning banner, unchecked confirmation gate and DPDP approval scrub', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page);
      await page.goto('/admin/deletions');
      await expect(page.getByRole('heading', { name: 'Account Deletion Requests' })).toBeVisible();
      await expect(page.getByRole('alert').filter({ hasText: /14/ }).first()).toBeVisible();

      const eligible = page.locator('article[data-request-id]:has(button:enabled)').first();
      if (await eligible.count()) {
        const phone = (await eligible.locator('h2 + span').innerText()).trim();
        await eligible.getByRole('button', { name: 'Approve & Anonymize', exact: true }).click();
        const dialog = page.getByRole('dialog');
        const confirm = dialog.getByRole('checkbox');
        const finalApprove = dialog.getByRole('button', { name: 'Permanently Approve & Anonymize', exact: true });
        await expect(dialog).toContainText('14 days');
        await expect(confirm).not.toBeChecked();
        await expect(finalApprove).toBeDisabled();
        await confirm.check();
        await expect(finalApprove).toBeEnabled();
        const approveRespPromise = page.waitForResponse(
          (res) => /\/api\/admin\/deletions\/[^/]+\/approve$/.test(new URL(res.url()).pathname) && res.request().method() === 'POST',
        );
        await finalApprove.click();
        expect((await approveRespPromise).status()).toBe(200);
        await expect(dialog.getByRole('status')).toContainText('Account anonymized');

        const orders = await page.request.get('/api/admin/orders?limit=100');
        expect(orders.status()).toBe(200);
        const ordersText = await orders.text();
        if (/^\+91\d{10}$/.test(phone)) expect(ordersText).not.toContain(phone);
        if (ordersText.includes('"address_snapshot"')) expect(ordersText).toMatch(/Telangana|"state_code"\s*:\s*"36"/);
      }
      consoleErrors.assertZeroErrors();
    });

    test('campaigns cost preview and automation panel with 7 job cards', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page);
      await page.goto('/admin/campaigns');
      await expect(page.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
      await page.getByRole('button', { name: 'Preview Audience & WhatsApp Cost' }).click();
      await expect(page.getByText('Estimated WhatsApp Cost')).toBeVisible();

      await page.goto('/admin/automation');
      await expect(page.getByRole('heading', { name: 'Automation Control Panel' })).toBeVisible();
      expect(AUTOMATION_JOBS).toHaveLength(7);
      for (const key of AUTOMATION_JOBS) await expect(page.locator(`article[data-job-key="${key}"]`), key).toHaveCount(1);
      for (const label of AUTOMATION_LABELS) await expect(page.getByText(label).first()).toBeVisible();
      await expect(page.getByText(/Dead-Letter FAILED: \d+/)).toBeVisible();
      await expect(page.getByText('500 MB Free cap')).toBeVisible();
      consoleErrors.assertZeroErrors();
    });
  });
});
