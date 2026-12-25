import { expect, type Page } from '@playwright/test';

export interface E2eConfig {
  baseUrl: string;
  customerPhone: string;
  adminPhone: string;
  adminPin: string;
  riderPhone: string;
  riderPin: string;
  staffPhone: string;
  staffPin: string;
}

export function getE2eConfig(): E2eConfig {
  const env = process.env;
  return {
    baseUrl: env.E2E_BASE_URL ?? 'http://127.0.0.1:3000',
    customerPhone: env.E2E_CUSTOMER_PHONE ?? '9000000001',
    adminPhone: env.E2E_ADMIN_PHONE ?? '9000000002',
    adminPin: env.E2E_ADMIN_PIN ?? '123456',
    riderPhone: env.E2E_RIDER_PHONE ?? '9000000003',
    riderPin: env.E2E_RIDER_PIN ?? '654321',
    staffPhone: env.E2E_STAFF_PHONE ?? '9000000004',
    staffPin: env.E2E_STAFF_PIN ?? '111222',
  };
}

/** Minimal JPEG: SOI + JFIF APP0 + EOI. Starts with the FF D8 FF magic bytes. */
export function createMinimalValidJpegBuffer(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01,
    0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, ...new Array<number>(64).fill(0x08), 0xff, 0xc0, 0x00, 0x0b,
    0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08,
    0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9,
  ]);
}

/** Minimal lossy WebP container: `RIFF<size>WEBPVP8 ` with a tiny key-frame payload (well under 150 KB). */
export function createMinimalValidWebpBuffer(): Buffer {
  const payload = Buffer.from([
    0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x34, 0x25, 0xa4, 0x00, 0x03, 0x70,
    0x00, 0xfe, 0xfb, 0x94, 0x00, 0x00,
  ]);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write('VP8 ', 0, 'ascii');
  chunkHeader.writeUInt32LE(payload.length, 4);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), chunkHeader, payload]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

async function completeOtpStep(page: Page, phone: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Mobile number').fill(phone);
  const send = page.getByRole('button', { name: 'Send OTP' });
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await send.click();
  const banner = page.getByText(/Development code:/);
  await expect(banner).toBeVisible();
  const code = (await banner.locator('strong').innerText()).trim();
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
}

export async function loginCustomerViaDevOtp(page: Page, phone: string): Promise<void> {
  await completeOtpStep(page, phone);
  const terms = page.locator('#consent-terms');
  const consentShown = await terms.waitFor({ state: 'visible', timeout: 5_000 }).then(
    () => true,
    () => false,
  );
  if (consentShown) {
    await terms.check();
    await expect(page.locator('#consent-whatsapp')).not.toBeChecked();
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  const me = await page.request.get('/api/me');
  expect(me.ok()).toBe(true);
  const body = (await me.json()) as { authenticated?: boolean };
  expect(body.authenticated).toBe(true);
}

export async function loginStaffWithPin(
  page: Page,
  opts: { phone: string; pin: string; expectedPath: '/admin' | '/delivery' },
): Promise<void> {
  await completeOtpStep(page, opts.phone);
  await expect(page.getByRole('heading', { name: 'Enter your staff PIN' })).toBeVisible();
  await page.getByLabel('6-digit PIN').fill(opts.pin);
  await page.getByRole('button', { name: 'Verify PIN' }).click();
  await page.waitForURL((url) => url.pathname.startsWith(opts.expectedPath));
  expect(new URL(page.url()).pathname.startsWith(opts.expectedPath)).toBe(true);
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}
