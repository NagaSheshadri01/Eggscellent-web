import { expect, test, type Page } from '@playwright/test';
import {
  E2E_AUTH_STATES,
  assertNoHorizontalOverflow,
  assertTouchTargetsMin44px,
  attachConsoleErrorCollector,
  getE2eConfig,
} from './helpers';

const cfg = getE2eConfig();
const POLICY_SLUGS = ['privacy', 'terms', 'shipping', 'refund-policy', 'wallet-subscriptions', 'grievance'] as const;
/** Browsers log intentional 4xx API answers (e.g. 409 blockers, 423 cutoff) as console errors. */
const EXPECTED_API_4XX = /Failed to load resource: the server responded with a status of 4(09|22|23)/i;

async function firstProductHref(page: Page): Promise<string> {
  await page.goto('/');
  const link = page.locator('a[href^="/products/"]').first();
  await expect(link).toBeVisible();
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^\/products\/[^/]+$/);
  return href as string;
}

test.describe('Journey 1 — Public storefront, Legal Metrology & policies @staging-smoke', () => {
  test('home shows MRP + selling price with no discount/organic claims or portal links', async ({ page }, testInfo) => {
    const consoleErrors = attachConsoleErrorCollector(page);
    await page.goto('/');
    const text = await page.locator('body').innerText();
    expect(text).toMatch(/MRP/i);
    expect(text).toMatch(/₹\s?\d/);
    expect(text).not.toMatch(/%\s*off/i);
    expect(text).not.toMatch(/\bsale\b/i);
    expect(text).not.toMatch(/organic/i);
    expect(await page.locator('a[href^="/admin"], a[href^="/delivery"]').count()).toBe(0);
    if (testInfo.project.name === 'mobile-375') {
      await assertNoHorizontalOverflow(page);
      await assertTouchTargetsMin44px(page, 'header a[href], header button');
    }
    consoleErrors.assertZeroErrors();
  });

  test('PDP accordion updates MRP, Net Quantity and FSSAI when switching pack variant', async ({ page }, testInfo) => {
    const consoleErrors = attachConsoleErrorCollector(page);
    await page.goto(await firstProductHref(page));
    await page.getByText('Product Specifications & Statutory Declarations').click();
    const row = (n: number) => page.locator(`[data-item="${n}"] dd`);
    await expect(row(1)).toContainText('Non-Vegetarian');
    await expect(row(2)).toContainText(/₹\s?\d/);
    await expect(row(9)).not.toBeEmpty();
    const packs = page.getByRole('group', { name: 'Pack size' }).getByRole('button');
    const count = await packs.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const pack = packs.nth(i);
      await pack.click();
      await expect(pack).toHaveAttribute('aria-pressed', 'true');
      const netQty = (await pack.locator('span').nth(1).innerText()).trim();
      await expect(row(2)).toContainText(/₹\s?\d/);
      await expect(row(3)).toContainText(netQty);
      await expect(row(9)).toContainText(/\d{14}|Not available/);
    }
    if (testInfo.project.name === 'mobile-375') {
      await assertNoHorizontalOverflow(page);
      await assertTouchTargetsMin44px(page, '[role="group"][aria-label="Pack size"] button');
    }
    consoleErrors.assertZeroErrors();
  });

  test('all 6 legal policies render 200 without raw <script> tags; no overflow at 375px', async ({ page }) => {
    const consoleErrors = attachConsoleErrorCollector(page);
    for (const slug of POLICY_SLUGS) {
      const res = await page.goto(`/policies/${slug}`);
      expect(res?.status(), slug).toBe(200);
      expect(await page.locator('main script, article script').count(), slug).toBe(0);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await assertNoHorizontalOverflow(page);
    consoleErrors.assertZeroErrors();
  });
});

test.describe('Authenticated customer journeys 2–6', () => {
  test.use({ storageState: E2E_AUTH_STATES.customer });

  test.describe('Journey 2 — Address pin picker & OpenFreeMap 4s tile failover', () => {
    test('failover to backup raster, GPS stays usable, saves serviceable flat, rejects out-of-zone', async ({ page, context }) => {
      const consoleErrors = attachConsoleErrorCollector(page, {
        ignorePatterns: [/openfreemap\.org|Failed to load resource/i],
      });
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: 17.5089, longitude: 78.5266 });
      await page.route(/openfreemap\.org/i, (route) => route.abort());
      await page.goto('/addresses');
      await page.getByRole('button', { name: 'Add address' }).click();
      await expect(page.getByText('Backup map')).toBeVisible({ timeout: 15_000 });
      const gps = page.getByRole('button', { name: 'Use My Current GPS Location' });
      await expect(gps).toBeEnabled();
      await gps.click();
      await expect(page.getByText(/Pin at 17\.\d+, 78\.\d+/)).toBeVisible();

      await page.getByLabel('Recipient name').fill('E2E Customer');
      await page.getByLabel('Flat / floor').fill('Flat 101');
      await page.getByLabel('Building / street').fill('Alwal Main Road');
      await page.getByLabel('Pincode').fill('500010');
      await page.getByRole('button', { name: 'Save address' }).click();
      await expect(page.getByText('Flat 101').first()).toBeVisible();

      const res = await page.request.post('/api/addresses', {
        headers: { Origin: cfg.baseUrl },
        data: {
          tag: 'Far',
          recipient_name: 'E2E Customer',
          flat_floor: 'Flat 9',
          building_street: 'Out of zone street',
          pincode: '110001',
          lat: 28.6139,
          lng: 77.209,
        },
      });
      const body = (await res.json()) as { error?: { code?: string }; is_serviceable?: boolean };
      const rejected = body.error?.code === 'OUT_OF_SERVICE_AREA' || body.is_serviceable === false;
      expect(rejected).toBe(true);
      consoleErrors.assertZeroErrors();
    });
  });

  test.describe('Journey 3 — One-time checkout & print Bill of Supply', () => {
    test('quote breakdown, doorstep disclosure, checkout, pre-delivery 409 and bill under print media', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page, { ignorePatterns: [EXPECTED_API_4XX] });
      await page.goto(await firstProductHref(page));
      await page.getByRole('button', { name: 'Add to Cart' }).click();
      const quoteResp = page.waitForResponse((r) => r.url().includes('/api/cart/quote'));
      await page.goto('/checkout');
      expect((await quoteResp).status()).toBe(200);
      await expect(page.getByText('Order summary')).toBeVisible();
      await expect(page.getByText('Total to pay')).toBeVisible();
      await expect(page.getByTestId('doorstep-rejection-notice')).toBeVisible();

      await page.getByLabel(/Cash on Delivery/).check().catch(async () => {
        await page.getByLabel(/Pay Online/).check();
      });
      const terms = page.getByRole('checkbox', { name: /Terms/i });
      if (await terms.count()) await terms.first().check();
      const checkoutRespPromise = page.waitForResponse(
        (res) => res.url().includes('/api/checkout/one-time') && res.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Place Order' }).click();
      const checkoutResp = await checkoutRespPromise;
      expect([200, 201]).toContain(checkoutResp.status());
      const placed = (await checkoutResp.json()) as { order?: { id?: string } };
      const orderId = placed.order?.id;
      expect(orderId).toMatch(/^[0-9a-f-]{36}$/i);

      const stub = page.getByRole('dialog', { name: 'Stub payment gateway' });
      if (await stub.isVisible().catch(() => false)) {
        await stub.getByRole('button', { name: 'Simulate Successful Payment' }).click();
      }

      const preDelivery = await page.request.get(`/api/orders/${orderId}/bill`);
      expect(preDelivery.status()).toBe(409);
      const preBody = (await preDelivery.json()) as { error?: { code?: string } };
      expect(preBody.error?.code).toBe('BILL_NOT_AVAILABLE');
      const pre = await page.goto(`/orders/${orderId}/bill`);
      expect(pre?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'Bill of Supply Not Yet Available' })).toBeVisible();

      await page.goto('/orders');
      const billLink = page.locator('a[href$="/bill"]').first();
      if (await billLink.count()) {
        await billLink.click();
        await page.emulateMedia({ media: 'print' });
        const sheet = page.locator('.bill-of-supply-sheet');
        await expect(sheet.locator('header')).toBeVisible();
        await expect(sheet.locator('footer')).toBeVisible();
        await expect(sheet.locator('header')).toContainText(/GSTIN/);
        await expect(sheet.locator('header')).toContainText(/FSSAI/);
        await expect(sheet.locator('header')).toContainText('State Code: 36');
        await expect(page.locator('.no-print').first()).toBeHidden();
        await expect(page.locator('nav').first()).toBeHidden();
      } else {
        await expect(page.getByText('Bill available after delivery').first()).toBeVisible();
      }
      consoleErrors.assertZeroErrors();
    });
  });

  test.describe('Journeys 4 & 5 — Wallet, direct subscribe, calendar cutoff, orphaned add-on modal', () => {
    test('wallet balances, stub top-up, subscribe, calendar D+1 lock and orphan modal disclosure', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page, { ignorePatterns: [EXPECTED_API_4XX] });
      await page.goto('/wallet');
      await expect(page.getByText('Spendable Balance')).toBeVisible();
      await expect(page.getByText('Locked in Escrow')).toBeVisible();
      await expect(page.getByText('Closed-loop wallet')).toBeVisible();
      await page.getByLabel('Custom amount (₹)').fill('500');
      await page.getByRole('button', { name: /^Add ₹/ }).click();
      await expect(page.getByRole('status').filter({ hasText: /.+/ }).first()).toBeVisible();

      await page.goto(await firstProductHref(page));
      await page
        .getByRole('button', { name: /Subscribe \(Morning\)/ })
        .or(page.getByRole('link', { name: /Subscribe \(Morning\)/ }))
        .first()
        .click();
      const drawer = page.getByRole('dialog', { name: 'Start a morning subscription' });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByTestId('doorstep-rejection-notice')).toBeVisible();
      await drawer.getByRole('button', { name: 'Start Subscription' }).click();

      await page.goto('/subscriptions/calendar');
      await expect(page.getByRole('heading', { name: 'Delivery Calendar' })).toBeVisible();
      await expect(page.getByLabel('Daily cutoff')).toBeVisible();
      await expect(
        page.getByText('Changes for tomorrow close at the daily cutoff.').or(page.getByText(/locked/i).first()).first(),
      ).toBeVisible();

      await page.goto('/subscriptions');
      await expect(page.getByRole('heading', { name: 'My Subscriptions' })).toBeVisible();
      await page.getByRole('button', { name: 'Pause' }).first().click();
      const modal = page.getByRole('dialog', { name: 'Pending morning add-ons' });
      if (await modal.isVisible().catch(() => false)) {
        await expect(modal).toContainText('One-Time item price');
        await expect(modal).toContainText('Subscription Delivery Fee');
        await expect(modal.getByRole('button', { name: 'Confirm' })).toBeDisabled();
        await modal.getByLabel(/re-priced at the One-Time item price/).check();
        await expect(modal.getByRole('button', { name: 'Confirm' })).toBeEnabled();
        await modal.getByRole('button', { name: 'Go back' }).click();
      }
      consoleErrors.assertZeroErrors();
    });
  });

  test.describe('Journey 6 — DPDP account deletion request', () => {
    test('PRD-032 notice, blocker gate, freeze notice and reversal', async ({ page }) => {
      const consoleErrors = attachConsoleErrorCollector(page, { ignorePatterns: [EXPECTED_API_4XX] });
      await page.goto('/profile');
      await expect(page.getByRole('heading', { name: 'How we use your personal data' })).toBeVisible();
      await expect(page.getByText('Data Protection Board of India')).toBeVisible();
      const deletion = page.getByRole('region', { name: 'Delete my account' });
      const blockers = deletion.locator('[data-blocker]');
      if (await blockers.count()) {
        await expect(deletion.getByText('Resolve the following before you can request deletion:')).toBeVisible();
        await deletion.getByRole('checkbox').check();
        await deletion.getByRole('button', { name: 'Request Account Deletion' }).click();
        await expect(page.getByRole('alert').first()).toBeVisible();
      } else {
        await deletion.getByRole('checkbox').check();
        await deletion.getByRole('button', { name: 'Request Account Deletion' }).click();
        await expect(deletion.getByRole('status')).toContainText('frozen');
        await deletion.getByRole('button', { name: 'Cancel Deletion Request' }).click();
        await expect(deletion.getByRole('button', { name: 'Request Account Deletion' })).toBeVisible();
      }
      consoleErrors.assertZeroErrors();
    });
  });
});
