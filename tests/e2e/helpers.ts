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

/** Saved per-role browser states (inside the already-gitignored `test-results/`), written once by global-setup.ts. */
export const E2E_AUTH_STATES = {
  customer: 'test-results/.auth/customer.json',
  admin: 'test-results/.auth/admin.json',
  rider: 'test-results/.auth/rider.json',
} as const;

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

/* ───────────── Decodable binary fixtures (no external files) ───────────── */

function jpegSegment(marker: number, payload: readonly number[]): number[] {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
}

/** ITU-T T.81 Annex K.3 standard luminance DC Huffman table. */
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0] as const;
const DC_LUMA_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
/** ITU-T T.81 Annex K.3 standard luminance AC Huffman table (162 symbols). */
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d] as const;
const AC_LUMA_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71,
  0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72,
  0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37,
  0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
  0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83,
  0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3,
  0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
] as const;

/**
 * Genuine 1x1 baseline JFIF JPEG (8-bit grayscale): SOI, APP0, DQT, SOF0, full DC + AC DHT tables, SOS,
 * one entropy-coded block (DC category 0 = `00`, AC EOB = `1010`, padded with 1-bits -> 0x2B) and EOI.
 */
export function createMinimalValidJpegBuffer(): Buffer {
  const bytes = [
    0xff, 0xd8,
    ...jpegSegment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
    ...jpegSegment(0xdb, [0x00, ...new Array<number>(64).fill(0x01)]),
    ...jpegSegment(0xc0, [0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]),
    ...jpegSegment(0xc4, [0x00, ...DC_LUMA_BITS, ...DC_LUMA_VALUES]),
    ...jpegSegment(0xc4, [0x10, ...AC_LUMA_BITS, ...AC_LUMA_VALUES]),
    ...jpegSegment(0xda, [0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]),
    0x2b,
    0xff, 0xd9,
  ];
  return Buffer.from(bytes);
}

/** LSB-first bit writer for the VP8L bitstream. */
function packBitsLsbFirst(fields: ReadonlyArray<readonly [value: number, bits: number]>): Buffer {
  const out: number[] = [];
  let acc = 0;
  let n = 0;
  for (const [value, bits] of fields) {
    for (let i = 0; i < bits; i += 1) {
      acc |= ((value >> i) & 1) << n;
      n += 1;
      if (n === 8) {
        out.push(acc);
        acc = 0;
        n = 0;
      }
    }
  }
  if (n > 0) out.push(acc);
  return Buffer.from(out);
}

/**
 * Genuine 1x1 lossless WebP (`RIFF....WEBPVP8L`): no transforms, no color cache, no meta prefix codes and five
 * single-symbol "simple" prefix codes (green, red, blue, alpha = 0xFF; distance = 0) -> one opaque white pixel.
 */
export function createMinimalValidWebpBuffer(): Buffer {
  const simpleCode = (symbol: number): Array<readonly [number, number]> =>
    symbol > 1 ? [[1, 1], [0, 1], [1, 1], [symbol, 8]] : [[1, 1], [0, 1], [0, 1], [symbol, 1]];
  const bitstream = packBitsLsbFirst([
    [0, 14], // width - 1
    [0, 14], // height - 1
    [0, 1], // alpha_is_used
    [0, 3], // version
    [0, 1], // no transform
    [0, 1], // no color cache
    [0, 1], // no meta prefix codes
    ...simpleCode(0xff), // green
    ...simpleCode(0xff), // red
    ...simpleCode(0xff), // blue
    ...simpleCode(0xff), // alpha
    ...simpleCode(0), // distance
  ]);
  const payload = Buffer.concat([Buffer.from([0x2f]), bitstream]);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write('VP8L', 0, 'ascii');
  chunkHeader.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), chunkHeader, payload, pad]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

/* ───────────── Auth flows (used once per role by global-setup.ts) ───────────── */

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

/* ───────────── Browser hygiene (PRD-184) ───────────── */

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

export interface ConsoleErrorCollector {
  readonly errors: readonly string[];
  assertZeroErrors(): void;
}

/** Collects `console.error` messages and uncaught page errors, minus any matching `ignorePatterns`. */
export function attachConsoleErrorCollector(
  page: Page,
  options?: { ignorePatterns?: RegExp[] },
): ConsoleErrorCollector {
  const ignore = options?.ignorePatterns ?? [];
  const errors: string[] = [];
  const record = (text: string) => {
    if (!ignore.some((re) => re.test(text))) errors.push(text);
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const loc = msg.location();
      record(loc.url ? `${msg.text()} (${loc.url})` : msg.text());
    }
  });
  page.on('pageerror', (err) => record(`pageerror: ${err.message}`));
  return {
    errors,
    assertZeroErrors() {
      expect(errors, `unexpected browser console errors:\n${errors.join('\n')}`).toEqual([]);
    },
  };
}

/** Asserts every visible element matching `selector` renders at least 44x44 CSS px (0.5px sub-pixel tolerance). */
export async function assertTouchTargetsMin44px(page: Page, selector: string): Promise<void> {
  const result = await page.evaluate((sel) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    let checked = 0;
    const tooSmall: string[] = [];
    for (const el of nodes) {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.visibility === 'hidden' || style.display === 'none' || rect.width === 0 || rect.height === 0) continue;
      checked += 1;
      if (rect.width < 43.5 || rect.height < 43.5) {
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40);
        tooSmall.push(`${el.tagName.toLowerCase()} "${label}" ${rect.width.toFixed(1)}x${rect.height.toFixed(1)}`);
      }
    }
    return { checked, tooSmall };
  }, selector);
  expect(result.checked, `no visible touch targets matched ${selector}`).toBeGreaterThan(0);
  expect(result.tooSmall, `touch targets below 44x44px for ${selector}`).toEqual([]);
}
