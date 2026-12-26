# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [x] **Phase 1: Infra & Verified SQL Spine** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Archived in `.context/ARCHIVE.md`.
- [x] **Phase 5: Admin Config, Standalone Cron & Staging** — Archived in `.context/ARCHIVE.md`.
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF + `/api/catalog` Cache Rule, CSP Enforce, k6 load (Suite 6) & Staging R2 restore drill (Suite 7).

---

## Active Phase: Phase 6 (PRD Phase 5) — Live Cutover

- [ ] **M6.1 — Customer Callback & Grievance Tracking (`GRV-{YY}{M}{NNN}`) APIs & UI (PRD-037)**
  - Add `src/shared/schemas/grievance.ts`, `src/server/domain/grievance.service.ts` (Turnstile-verified `POST /api/grievances`, max 3 OPEN per user & 5/hour rate cap, `grievance_ref_seq`-backed `GRV-{YY}{M}{NNN}`, immutable `recorded_copy_snapshot`, immediate `acknowledged_at = NOW()`), `GET/POST /api/grievances`, and `SUPER_ADMIN` `GET /api/admin/grievances` + `PATCH /api/admin/grievances/[id]` (`RESOLVED` + `resolution_note` + audit log).
  - Wire storefront Help/Footer & Order Detail Callback/Grievance modal plus Admin `/admin/grievances` queue (role-gated strictly to `SUPER_ADMIN`); add unit tests.

- [ ] **M6.2 — Live Payment Gateway Adapter (`IPaymentGateway`) & `POST /api/webhooks/pg` (PRD-055, PRD-099, PRD-155)**
  - Implement live PG adapter behind `IPaymentGateway` (selected vendor: Razorpay / Cashfree / PhonePe PG per PRD-189) supporting One-Time `ONLINE_PG` orders, `wallet_topups`, and WhatsApp payment links with 8s timeout and embedded JS or GET-return checkout (no cross-site POST cookie drops).
  - Implement `POST /api/webhooks/pg`: streaming 64 KB `readBoundedBytes` before JSON parse, constant-time HMAC-SHA256 verification (`401` on invalid signature), `< 5s` response with zero outbound calls, `200 OK` on valid non-captured events (`payment.failed`, `refund.processed`), strict `INR` + `amount_paise` + `purpose` (`ORDER` | `WALLET_TOPUP`) + `ref_id` routing, late/duplicate auto-credit to `wallets.available_balance_paise`, and `ORPHANED_PAYMENT_DELETED_USER` Critical Sentry alert for anonymized users; add unit tests.

- [ ] **M6.3 — Live Meta Cloud API Direct (`IMessagingProvider`) for Synchronous OTP & Cron Outbox (PRD-056, PRD-073, PRD-189)**
  - Implement live Meta Cloud API Direct adapter in `src/server/integrations/messaging.adapter.ts` (6s hard timeout, 0 automatic retries for synchronous Login OTPs, `X-Hub-Signature-256` constant-time verification) and in `cron-worker/` (8s per Meta API call, max 4 parallel sends, `2m -> 10m -> 30m` exponential backoff, live opt-out `SKIPPED_OPT_OUT`).
  - Gate provider selection cleanly by environment (`APP_ENV` + credentials) while keeping `StubMessagingProvider` isolated strictly to non-production dev/test; add unit tests.

- [ ] **M6.4 — Multi-Turn WhatsApp One-Time Ordering Bot (`POST /api/webhooks/whatsapp`, PRD-057, PRD-069, PRD-156)**
  - Implement `GET/POST /api/webhooks/whatsapp`: Meta hub verify challenge (`GET`), streaming 1 MB `readBoundedBytes` + constant-time `X-Hub-Signature-256` verification (`POST`), atomic `wamid` deduplication (`whatsapp_webhook_events`), 30-min `whatsapp_sessions` state machine (pack selection -> native GPS pin `@turf/*` validation -> BSUID 10-digit phone prompt when phone omitted -> unified `rpc_checkout_one_time` -> PG payment link or COD confirmation); add unit tests.

- [ ] **M6.5 — Cloudflare Workers Paid & 3 R2 Buckets Integration (PRD-169, PRD-173)**
  - Configure native R2 bindings in `wrangler.jsonc` (`eggscellent-products-public` -> `media.eggscellent.in` with immutable cache headers for Admin Catalog WebP uploads) and `cron-worker/wrangler.jsonc` (`eggscellent-ops-private` for `shift-sheets/{date}.csv` with 2-day lifecycle, no bucket lock).
  - Upgrade `.github/workflows/daily-backup.yml` to upload UTC `.dump.age` backups to private R2 bucket `eggscellent-backups-private` (bucket-scoped CI Read/Write token, 30-day R2 Bucket Lock + 31-day lifecycle delete rule); update unit/workflow contract tests.

- [ ] **M6.6 — Production Edge Hardening: CSP Enforce, Turnstile Prod, WAF, Cache Rule & Deploy Workflow (PRD-163, PRD-174, PRD-187)**
  - Switch `next.config.ts` from `Content-Security-Policy-Report-Only` to enforced `Content-Security-Policy` (aligned with live PG checkout hosts, Turnstile, `media.eggscellent.in`, and map tile hosts; zero `'unsafe-eval'` outside `development`).
  - Create `.github/workflows/deploy-production.yml` (manual approval `environment: production`, IPv4 `pooler.supabase.com:5432` check, `supabase db push` -> `lockdown.sql` -> live Suite 1 -> `test:security` -> `working-directory: cron-worker` deploy -> Web Worker deploy) and `docs/PRODUCTION_RUNBOOK.md` (Cloudflare WAF burst rule, `GET /api/catalog` Cache Rule, `wrangler rollback` < 2m, PRD-170 DR restore); add workflow/CSP tests.

- [ ] **M6.7 — Expand Security Suite 3 & Financial/Webhook Matrix Suite 4 for Live Cutover (PRD-182, PRD-183)**
  - Expand `tests/security/suite3-app-security.test.ts` covering `/api/grievances` (Turnstile, rate cap, IDOR, `SUPER_ADMIN` queue RBAC), `/api/webhooks/pg` (forged HMAC `401`, > 64 KB `413`), `/api/webhooks/whatsapp` (forged `X-Hub-Signature-256` `401`, > 1 MB `413`), enforced CSP header assertions, and fail-closed production provider guards.
  - Expand `tests/db/suite4-financial-dpdp.test.ts` / webhook matrix verifying 3x replayed PG webhooks & WhatsApp `wamid`, `payment.failed` `200 OK`, `ORDER` vs. `WALLET_TOPUP` routing, late/duplicate PG auto-credit, and `ORPHANED_PAYMENT_DELETED_USER`.

- [ ] **M6.8 — Suite 6 Abuse Protection & 30-VU k6 Load Script + Suite 7 Encrypted R2 Restore Drill Tooling (PRD-170, PRD-185, PRD-186)**
  - Author `tests/load/suite6-k6-staging.js` (30 concurrent users for 2 min across `/api/catalog` edge cache HIT with zero `Set-Cookie`, `/api/cart/quote`, and checkout; thresholds: checkout p95 `< 800 ms`, `0 HTTP 1102` CPU errors, OTP burst/WAF `403`/`429`, 3rd COD/PG `409`).
  - Author `scripts/verify-dr-restore.sql` / runbook verification checks for Suite 7 (PRD-170 restore drill: `lockdown.sql` + Suite 1 + `SKIPPED_RESTORE` outbox suppression + zero duplicate WhatsApp sends).

- [ ] **M6.9 — Phase 6 Read-Only No-Code Final Launch Audit (Playbook D) & P0/P1 Remediation**
  - Run mandatory Playbook D read-only audit (`/model opus`, Plan Mode) across all Phase 6 live PG/Meta/WhatsApp bot adapters, grievances, R2 bindings, enforced CSP, Production deploy/backup workflows, and Suites 1–7; remediate all P0/P1 findings before cutover.

- [ ] **M6.10 — Production Cutover Checklist Sign-Off (PRD-188)**
  - Verify authentic Sahasra Group WebP product photos (`<= 150 KB`), live Staging k6 (Suite 6) & R2 restore drill (Suite 7) sign-off, offline statutory gates (FSSAI, Legal Metrology, GHMC, NCH, CA), live PG/Meta production webhooks, and final `MAINTENANCE_MODE = OFF` launch checklist.