import { defineConfig, devices } from '@playwright/test';

const stagingSmoke = process.env.E2E_MODE === 'staging-smoke';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  // Staging CI runs only unauthenticated storefront/policy/Stealth-404 checks (dev_otp + Turnstile stay fail-closed).
  ...(stagingSmoke ? { grep: /@staging-smoke/ } : {}),
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile-375',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  ...(process.env.E2E_START_SERVER === '1'
    ? {
        webServer: {
          command: 'npm run start',
          url: 'http://127.0.0.1:3000',
          reuseExistingServer: !process.env.CI,
        },
      }
    : {}),
});
