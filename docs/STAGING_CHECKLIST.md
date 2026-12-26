# Staging Ops Checklist

Workflow: `.github/workflows/deploy-staging.yml` (push to `staging` or manual `workflow_dispatch`, optional `run_e2e`).
Order: migrate -> `lockdown.sql` -> SQL Permission Gate -> Cron Worker -> Web Worker -> (optional) E2E.

## 1. GitHub Environment `staging`

Secrets:
- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_STAGING_PROJECT_REF`
- `SUPABASE_STAGING_DB_PASSWORD`
- `SUPABASE_STAGING_DB_URL`
- `SUPABASE_STAGING_URL`
- `SUPABASE_STAGING_ANON_KEY`
- `SUPABASE_STAGING_SERVICE_ROLE_KEY`
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

> Database URLs (`SUPABASE_STAGING_DB_URL` here, `SUPABASE_DB_POOLER_URL` for `daily-backup.yml`) MUST use the IPv4 Supavisor Session Pooler host `*.pooler.supabase.com:5432`. Never use the IPv6-only direct host `db.<ref>.supabase.co:5432` (GitHub runners have no IPv6) or the `:6543` transaction pooler; both workflows reject them.

Vars:
- `STAGING_BASE_URL` (used as `E2E_BASE_URL` by Playwright)

## 2. Cloudflare Dashboard (Web Worker AND Cron Worker)

Runtime vars (Dashboard only):
- `APP_ENV=staging`
- `MAINTENANCE_MODE=OFF`
- `APP_ORIGIN` (exact Staging origin, e.g. `https://<staging-host>`)
- `WORKER_TIER=free`

Runtime secrets:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `PIN_ENCRYPTION_KEY_V1`
- `PHONE_RESTRICTION_HMAC_KEY`
- `TURNSTILE_SECRET_KEY`
- `SENTRY_DSN`

Turnstile: create a Staging widget; set its site key as the public Turnstile site key build/runtime value and its secret as `TURNSTILE_SECRET_KEY`.

> `keep_vars: true` is set in both `wrangler.jsonc` files and preserves Dashboard variables on deploy.
> `wrangler.jsonc` must contain ZERO hardcoded `APP_ENV` / `MAINTENANCE_MODE`: any `vars` entry overwrites the Dashboard value.
> The workflow passes `APP_ENV=staging` as a build-time env only.

## 3. One-Time Bootstrap

After the first successful deploy, create the initial SUPER_ADMIN (with encrypted PIN):

```bash
npx tsx scripts/bootstrap-super-admin.ts
```

Run it locally with Staging `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `PIN_ENCRYPTION_KEY_V1` in the shell environment. Never commit these values.

## 4. Verify After Deploy

- [ ] `db-migrate-and-lockdown` green, including `tests/db/suite1-lockdown.test.ts`
- [ ] `/` loads; `/admin` returns 404 without a session cookie (stealth 404)
- [ ] `/api/catalog` returns data without `batch_number` / `compliance_notes`
- [ ] Admin login with bootstrapped SUPER_ADMIN works
- [ ] Cron Worker `*/2 * * * *` trigger fires (Dashboard logs)
- [ ] Optional: re-run with `run_e2e = true`

### Playwright E2E Execution Modes (PRD-184)

- **Staging CI (`E2E_MODE=staging-smoke`):** `e2e-staging` runs only the unauthenticated `@staging-smoke` journeys (public storefront, Legal Metrology accordion, 6 policies, 375px mobile layout, Stealth 404 perimeter) on Desktop + 375px Mobile. `ENABLE_MOCK_OTP` stays unset and Turnstile stays fail-closed on Staging; no auth `storageState` is created.
- **Local Full Suite 5 (`APP_ENV=development` + Docker Supabase):** runs all Journeys 1–11. `tests/e2e/global-setup.ts` logs in once per role (1 OTP/phone/run) and saves `storageState` under `test-results/.auth/`:

  ```bash
  npx playwright install chromium
  E2E_START_SERVER=1 npm run test:e2e
  ```

> WARNING: Journey 11 approves eligible account deletion requests (irreversible DPDP erasure). Run full Suite 5 ONLY against disposable local/dev data, never Staging or Production.

## 5. Rollback (< 2 min Worker rollback)

```bash
npx wrangler rollback            # Web Worker (run from repo root)

cd cron-worker                   # Cron Worker: reads cron-worker/wrangler.jsonc
npx wrangler rollback            # targets eggscellent-cron-worker, never the Web Worker
cd ..
```

Equivalent from repo root: `npx wrangler rollback --config cron-worker/wrangler.jsonc`.

Rollback reverts Worker code only. Database migrations are forward-only: fix forward with a new migration, then re-run the workflow (`lockdown.sql` is repeatable).

## 6. Disaster Recovery (PRD-170)

Restore the latest encrypted daily backup (`daily-backup.yml`) into a fresh Supabase project, then re-apply `supabase/migrations/lockdown.sql` and re-run the SQL Permission Gate. Follow the restore runbook and reconcile with the `SKIPPED_RESTORE` marker before re-pointing Staging secrets and redeploying.
