# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [x] **Phase 1: Infra & Verified SQL Spine** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Archived in `.context/ARCHIVE.md`.
- [ ] **Phase 5: Admin Config, Standalone Cron & Staging** — Catalog CRUD + WebP upload + archive/migrate, Service Zones re-eval, Slots/Fees/CMS/Append-only Legal Profiles, Staff CRUD + audited `/reveal-pin`, Deletion queue, Campaigns, 7-job Automation Panel, decoupled `cron-worker/`, Sentry + daily `pg_dump`/age backup, Staging deploy & Playwright E2E (Suites 1–5).
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF + `/api/catalog` Cache Rule, CSP Enforce, k6 load (Suite 6) & Staging R2 restore drill (Suite 7).

---

## Active Phase: Phase 5 — Admin Config, Standalone Cron & Staging

- [x] **M5.1 — Phase 5 Admin Config Zod Schemas & GeoJSON Polygon / Address Re-Evaluation Helpers**
  - Create `src/shared/schemas/admin-config.ts` (strict `.strict()` Zod schemas for parent/variant catalog CRUD, stock toggles, variant archive + migration, service zone GeoJSON Polygon/MultiPolygon + Hub Pin, delivery slots with `MORNING_SUB` `cutoff_time = NULL` rule, separate `SUBSCRIPTION`/`ONE_TIME` fee configs with contiguous `slabs_json` from `0` ending `max_km: null`, CMS banners/caps/6 legal Markdown policies, append-only store legal profile, staff CRUD + customer `cod_blocked`, notification campaigns, and 7-job automation updates/manual run).
  - Extend `src/server/domain/geo.service.ts` with strict GeoJSON closed-ring validation (`>= 4` vertices, first coord === last coord, finite bounds) and synchronous keyset-paginated (`<= 500` rows/page) active-address `@turf/*` re-evaluation returning newly unserviceable active subscriber count (PRD-046, PRD-109, PRD-149).
  - Add unit tests in `tests/unit/admin-config-foundation.test.ts`.

- [x] **M5.2 — Admin Catalog CRUD, Stock Toggles, Variant Archive/Migrate & WebP Photo Upload APIs**
  - Create `src/server/domain/admin-catalog.service.ts` (`import 'server-only'`) covering parent/variant CRUD (including Admin-only `batch_number` & `compliance_notes`), `OPERATIONS_STAFF` stock-toggle-only path (`one_time_in_stock`, `subscription_in_stock`), `subscription_price_paise` affected-subscriber count response, `rpc_archive_variant_with_migration`, magic-byte verified WebP photo upload (streaming 1 MB cap, Supabase Storage in Dev), audit logging, and catalog cache revalidation (PRD-008, PRD-045, PRD-162).
  - Create `/api/admin/catalog/parents`, `/api/admin/catalog/parents/[id]`, `/api/admin/catalog/variants`, `/api/admin/catalog/variants/[id]`, `/api/admin/catalog/variants/[id]/archive`, and `/api/admin/catalog/upload-image` (split into M5.2a/M5.2b if needed to honor 6-file cap).
  - Add unit tests in `tests/unit/admin-catalog-api.test.ts`.

- [x] **M5.3 — Admin Service Zones, Slots, Fee Configs, CMS Policies & Append-Only Legal Profiles APIs**
  - Create `src/server/domain/admin-settings.service.ts` (`import 'server-only'`) enforcing `SUPER_ADMIN`-only access, GeoJSON validation + synchronous `<= 500` keyset address re-evaluation, single active `MORNING_SUB` slot invariant, contiguous `slabs_json` validation, sanitized CMS Markdown & wallet/COD cap updates, append-only `store_legal_profiles` inserts, and audit logging (PRD-046, PRD-077, PRD-109, PRD-152).
  - Create `SUPER_ADMIN`-only routes under `/api/admin/zones`, `/api/admin/zones/[id]`, `/api/admin/slots`, `/api/admin/slots/[id]`, `/api/admin/fees`, `/api/admin/cms`, and `/api/admin/legal-profiles` (split into M5.3a/M5.3b if needed).
  - Add unit tests in `tests/unit/admin-settings-api.test.ts`.

- [x] **M5.4 — Admin Staff/Rider CRUD, Audited PIN Reveal, Customer `cod_blocked` & DPDP Deletion Approval APIs**
  - Create `src/server/domain/admin-staff.service.ts` (`import 'server-only'`) enforcing `SUPER_ADMIN`-only access: Staff/Rider CRUD with AAD-bound AES-256-GCM PIN encryption, bulk list strictly omitting `pin_*`, dedicated audited PIN reveal (`STAFF_PIN_REVEALED`, `Cache-Control: no-store`), 0s revocation of `user_sessions` + `pin_gate_challenges` on PIN/role/deactivation edits, self-lockout & sole-`SUPER_ADMIN` guards, customer `cod_blocked` toggle, and DPDP Deletion Approval Queue invoking `rpc_approve_account_deletion` with salted HMAC `phone_restriction_hashes` when `cod_blocked = true` (PRD-010, PRD-011, PRD-050, PRD-110, PRD-158, PRD-167 #22).
  - Create `/api/admin/staff`, `/api/admin/staff/[id]`, `/api/admin/staff/[id]/reveal-pin`, `/api/admin/deletions`, and `/api/admin/deletions/[id]/approve`.
  - Add unit tests in `tests/unit/admin-staff-deletions-api.test.ts`.

- [x] **M5.5 — Admin Notification Campaigns & 7-Job Automation Control APIs**
  - Create `src/server/domain/admin-automation.service.ts` (`import 'server-only'`) covering `SUPER_ADMIN`-only Campaign Builder CRUD, live audience & WhatsApp cost preview, 100% SQL `rpc_fanout_campaign`, 7-job `automation_schedules` read/patch (including `MORNING_CUTOFF` `target_delivery_date`), manual "Run Now" strictly via private Cloudflare Workers RPC Service Binding (`CRON_WORKER`), and audit logging (PRD-048, PRD-068, PRD-152).
  - Create `/api/admin/campaigns`, `/api/admin/campaigns/[id]/send`, `/api/admin/automation`, `/api/admin/automation/[job_key]`, and `/api/admin/automation/[job_key]/run`.
  - Add unit tests in `tests/unit/admin-campaigns-automation-api.test.ts`.

- [x] **M5.6 — Admin Catalog & Settings UI (`/admin/catalog`, `/admin/settings`)**
  - Update `src/app/admin/layout.tsx` Control Room navigation with role-gated links (`/admin/catalog` for Staff & Super Admin; `/admin/settings`, `/admin/staff`, `/admin/deletions`, `/admin/campaigns`, `/admin/automation` strictly for `SUPER_ADMIN`).
  - Build `/admin/catalog` (`OPERATIONS_STAFF` stock-toggle view vs. `SUPER_ADMIN` full CRUD, WebP `<= 150 KB` compressed photo upload, subscriber count + 1-click Campaign shortcut, variant archive/migrate modal) and `/admin/settings` (`SUPER_ADMIN`-only Service Zones editor + unserviceable subscriber banner, Slots, Contiguous Fee Slabs, CMS & 6 Legal Policies, Append-Only Legal Profile history).
  - Add component unit tests in `tests/unit/admin-catalog-settings-ui.test.tsx`.

- [x] **M5.7 — Admin Staff, DPDP Deletions, Campaigns & 7-Job Automation UI (`/admin/staff`, `/admin/deletions`, `/admin/campaigns`, `/admin/automation`)**
  - Build `SUPER_ADMIN`-only pages (line-1 `requireRole(['SUPER_ADMIN'])` stealth guards): `/admin/staff` (Staff/Rider CRUD, audited PIN Reveal modal, customer `cod_blocked`), `/admin/deletions` (blocker summary + mandatory 14-day PG refund/debit warning banner per PRD-050), `/admin/campaigns` (filter builder, SKU pre-filter, WhatsApp cost preview, SQL fan-out send), and `/admin/automation` (all 7 job control cards with `last_run_at`/`last_status`/`last_error`, `WHATSAPP_OUTBOX` dead-letter badge, `DB_HYGIENE_CLEANUP` size badge, `MORNING_CUTOFF` `target_delivery_date` Run Now).
  - Add component unit tests in `tests/unit/admin-ops-tools-ui.test.tsx`.

- [x] **M5.8 — Decoupled Standalone Cron Worker (`cron-worker/`) Full 7-Job Engine**
  - Implement all 7 jobs in `cron-worker/src/` (`MORNING_CUTOFF` keyset batching + 5-min lease, `PG_EXPIRY`, `POD_CLEANUP` `<= 50` deletes/tick skipping open `DISPUTED_HOLD`, `WHATSAPP_OUTBOX` via `rpc_claim_outbox_batch` + max 4 parallel sends using Stub provider until Phase 6, `SHIFT_SHEET_EXPORT`, `DB_HYGIENE_CLEANUP` + 350 MB alert check, `CAMPAIGN_DISPATCHER`), `*/2 * * * *` scheduler enforcing at most 1 heavy job per tick + `MAINTENANCE_MODE = FULL` short-circuit, and `CronWorkerEntrypoint.runJob` for Admin Service Binding triggers (PRD-048, PRD-065, PRD-073, PRD-176).
  - Verify `cron-worker/` unit tests, `npx tsc --noEmit`, and `npx wrangler deploy --dry-run`.

- [ ] **M5.9 — Sentry Observability, Capacity Alerts & Daily Encrypted `pg_dump`/age Backup Pipeline**
  - Wire redacted Sentry error/alert reporting into both the Web Worker and `cron-worker/` covering 5xx errors, cron failures, stale/dead-letter `FAILED > 10` outbox alerts, daily OTP `> 500`, DB size `>= 350 MB`, and POD storage `>= 700 MB` (PRD-164, PRD-177).
  - Create `.github/workflows/daily-backup.yml` (4:00 AM IST over IPv4 Supavisor port 5432, `pg_dump --format=custom --schema=public --no-owner --no-privileges`, `age` asymmetric public-key encryption, UTC filename, 7-day GitHub Artifacts retention in Staging ready for Phase 6 R2 bucket lock, PRD-169).
  - Add unit tests in `tests/unit/observability-and-backup.test.ts`.

- [ ] **M5.10 — Expand Vitest Security Suite 3 with Phase 5 Config, PIN Reveal, GeoJSON & Upload Gates**
  - Expand `tests/security/suite3-app-security.test.ts` (PRD-182): Stealth 404 on `/admin/settings`, `/admin/staff`, `/admin/deletions`, `/admin/campaigns`, `/admin/automation`; `OPERATIONS_STAFF` 403 on all `SUPER_ADMIN`-only Phase 5 endpoints (allowing only catalog stock toggles); bulk staff list omitting `pin_encrypted`; audited PIN reveal & 0s session revocation on PIN/role/deactivation; malformed GeoJSON & non-contiguous slab rejections; WebP magic-byte & 1 MB cap; CSRF & byte caps across all Phase 5 routes.

- [ ] **M5.11 — Staging Deployment Workflow & Playwright E2E Suite 5 (PRD-184)**
  - Create `.github/workflows/deploy-staging.yml` (`supabase db push` + `lockdown.sql` + CI SQL Permission Gate + OpenNext Web Worker & `cron-worker/` Staging deploy) and document Staging secrets/env checklist.
  - Install Playwright and author Suite 5 (`tests/e2e/`) verifying Journeys 1–11 across desktop + 375px mobile viewports (auth/2FA, MapLibre pin picker + tile failover, checkout/wallet/subscriptions/ledger, `@media print` Bill of Supply, `/delivery` shift + POD upload + completion, `/admin` orders/disputes/COD/exports/catalog/settings/staff/automation).

- [ ] **M5.12 — Phase 5 Read-Only No-Code Audit (Playbook D) & P0/P1 Remediation**
  - Run mandatory Playbook D read-only audit (`/model opus`, Plan Mode) across all Phase 5 admin config APIs/UI, `cron-worker/`, Sentry redaction, encrypted backup workflow, Suite 3, and Playwright Suite 5; remediate any P0/P1 findings and verify full gates green before Playbook G Phase 5 archival & Phase 6 Live Cutover.