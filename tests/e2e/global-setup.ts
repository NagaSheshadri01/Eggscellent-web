import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium, type Browser, type FullConfig, type Page } from '@playwright/test';
import { E2E_AUTH_STATES, getE2eConfig, loginCustomerViaDevOtp, loginStaffWithPin } from './helpers';

const EMPTY_STORAGE_STATE = JSON.stringify({ cookies: [], origins: [] });

async function saveRoleState(
  browser: Browser,
  baseURL: string,
  path: string,
  login: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await login(page);
    await context.storageState({ path });
  } finally {
    await context.close();
  }
}

/**
 * Logs in ONCE per role for the entire run (at most 1 OTP per phone, well under the 3/15m OTP cap) and saves each
 * browser state. Staging smoke runs (or E2E_SKIP_AUTH_SETUP=1) never call /api/auth/otp/*.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const paths = Object.values(E2E_AUTH_STATES);
  for (const path of paths) mkdirSync(dirname(path), { recursive: true });

  if (process.env.E2E_MODE === 'staging-smoke' || process.env.E2E_SKIP_AUTH_SETUP === '1') {
    for (const path of paths) writeFileSync(path, EMPTY_STORAGE_STATE, 'utf8');
    return;
  }

  const cfg = getE2eConfig();
  const baseURL = config.projects[0]?.use.baseURL ?? cfg.baseUrl;
  const browser = await chromium.launch();
  try {
    await saveRoleState(browser, baseURL, E2E_AUTH_STATES.customer, (page) =>
      loginCustomerViaDevOtp(page, cfg.customerPhone),
    );
    await saveRoleState(browser, baseURL, E2E_AUTH_STATES.admin, (page) =>
      loginStaffWithPin(page, { phone: cfg.adminPhone, pin: cfg.adminPin, expectedPath: '/admin' }),
    );
    await saveRoleState(browser, baseURL, E2E_AUTH_STATES.rider, (page) =>
      loginStaffWithPin(page, { phone: cfg.riderPhone, pin: cfg.riderPin, expectedPath: '/delivery' }),
    );
  } finally {
    await browser.close();
  }
}
