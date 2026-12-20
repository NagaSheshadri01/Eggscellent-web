# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [ ] **Phase 1: Infra & Verified SQL Spine** — Replace legacy Vite prototype with Next.js 15 + Cloudflare/OpenNext + `cron-worker/` + Ubuntu CI (preserving visual theme & `public/assets/*`), apply 30 tables + 25 `public.rpc_*` + `lockdown.sql` + `seed.sql`, generate `database.types.ts`, and pass Vitest DB Suites 1, 2 & 4.
- [ ] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — `adminClient`, opaque sessions, `__Host-`/dev cookies, OTP + Turnstile dev, 2FA PIN (AES-256-GCM AAD), Edge `middleware.ts` Stealth 404 + 3-state `MAINTENANCE_MODE`, `requireRole`, CSRF + streaming byte caps, `GET /api/catalog`, `GET/PATCH /api/me`, public session-independent SSR storefront + Legal Metrology accordion + 6 CMS policy pages. Pass Suite 3.
- [ ] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Saved addresses + MapLibre (OpenFreeMap -> OSM/CARTO fallback + GPS) + server `@turf/*` geo-fence, `/api/cart/quote`, `/api/checkout/one-time` (stub PG), Wallet + top-ups, Direct Subscribe + Calendar Ledger + Orphaned Add-On modal, Order History + `@media print` Bill of Supply, In-App Notifications, DPDP deletion request/cancel.
- [ ] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Mobile `/delivery` shift/POD/complete/fail portal, `/admin/orders` 7 Tabs + All Orders Search + SQL Packing Summary + Assign/Force Reassign + Manual Orders + 4-mode OOS/Cancel/Disputes + Manual Wallet (with Debit-First PG SOP banner) + Multi-Wave Shift COD + 4-line GST/ITR-4 card + 14-col GSTR-1 CSV + Shift Sheet.
- [ ] **Phase 5: Admin Config, Standalone Cron & Staging** — Catalog CRUD + WebP upload + soft-archive/migrate, Service Zones re-eval, Slots/Fees/CMS/Append-only Legal Profiles, Staff CRUD + audited `/reveal-pin`, Deletion queue, Campaigns, 7-job Automation Panel, decoupled `cron-worker/` jobs, Sentry + daily `pg_dump`/age backup, Staging deploy & Playwright E2E (Suites 1–5).
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF burst rule + `/api/catalog` Cache Rule, CSP Enforce, k6 Staging load (Suite 6) & encrypted R2 backup restore drill (Suite 7).

---

## Active Phase: Phase 1 — Infra & Verified SQL Spine

- [x] **M1.1 — Remove Legacy Vite Prototype & Scaffold Next.js 15 + Cloudflare Config**
  - Delete disposable Vite prototype files (`index.html`, `src/main.jsx`, `src/Home.jsx`, `src/styles.css`, `package-lock.json`); preserve `public/assets/*` untouched.
  - Author Next.js 15 (App Router, strict TypeScript), Tailwind CSS, shadcn/ui (`components.json`), Zod, Vitest, and `@opennextjs/cloudflare` configs: `package.json` (`typecheck`, `lint`, `build`, `test` scripts), `tsconfig.json`, `next.config.ts` (`images: { unoptimized: true }`, non-nonce CSP with `connect-src` + security headers), `open-next.config.ts`, `wrangler.jsonc` (`nodejs_compat`, `compatibility_date >= 2024-09-23`, `"keep_vars": true`, Cron RPC binding; R2 bindings deferred to Phase 6).
  - Install dependencies cleanly and confirm zero forbidden packages (`vite`, `@supabase/ssr`, Vercel adapters, tracking scripts).

- [x] **M1.2 — Port Locked Visual Theme Shell & Vitest Harness**
  - Port the verbatim visual theme tokens from `.context/CONVENTIONS.md` into `src/app/globals.css` (`:root` variables, typography, radii, shadows, focus-visible gold ring, responsive storefront frame utilities).
  - Create `src/app/layout.tsx` (`Plus Jakarta Sans` + `Inter` via `next/font/google`, `theme-color: #faf9f5`), minimal session-independent `src/app/page.tsx` storefront shell, `src/app/not-found.tsx` stealth 404 view, and `vitest.config.ts` with a smoke unit test.
  - Verify `npm run typecheck && npm run build && npm test -- --run`.

- [x] **M1.3 — Scaffold Standalone `cron-worker/`, Local Supabase Config & Ubuntu CI Workflow**
  - Create decoupled `cron-worker/` (`package.json`, `tsconfig.json`, `wrangler.jsonc` with `*/2 * * * *`, `workers_dev: false`, `preview_urls: false`, `"keep_vars": true`, and minimal `src/index.ts` exporting `scheduled` + `WorkerEntrypoint` manual trigger stub).
  - Create `supabase/config.toml` configured for local Docker Postgres (configuring [db.seed] sql_paths = ["./migrations/lockdown.sql", "./migrations/seed.sql"] so supabase db reset runs 0001–0005, lockdown.sql, and seed.sql in order; CI runs lockdown.sql explicitly after supabase db push) and `.github/workflows/ci.yml` (Ubuntu PR gate: `typecheck`, `lint`, `vitest`, `npm audit --audit-level=high`, SQL Permission Gate, `opennextjs-cloudflare build`).
  - Verify `cron-worker/` (`npx tsc --noEmit && npx wrangler deploy --dry-run`) and root web app checks.

- [x] **M1.4 — Reset Local Postgres, Verify 7 SQL Files, Generate DB Types & `adminClient`**
  - Run `supabase db reset` against Gemini's 7 SQL files (`0001_initial_schema.sql`, `0002_rpc_auth_and_catalog.sql`, `0003_rpc_quote_checkout_wallet.sql`, `0004_rpc_subscriptions_and_automation.sql`, `0005_rpc_ops_delivery_and_dpdp.sql`, `lockdown.sql`, `seed.sql`), reporting any error before patching.
  - Generate `src/shared/types/database.types.ts` via `supabase gen types typescript` and implement `src/server/supabase/adminClient.ts` (`import 'server-only'`, `service_role` HTTPS client only, zero `NEXT_PUBLIC_SUPABASE_*`).
  - Verify `npm run typecheck && npm run build`.

- [ ] **M1.5 — Vitest DB Suite 1: SQL Permission & `lockdown.sql` Penetration Gate (PRD-180)**
  - Create `tests/db/suite1-lockdown.test.ts` testing against local Docker Postgres: 100% of 30 `public` tables have `relrowsecurity = true`; zero `anon`/`authenticated` `SELECT`/`INSERT`/`UPDATE`/`DELETE` or `EXECUTE` access across all 30 tables, sequences (`grievance_ref_seq`), and 25 `public.rpc_*` functions; `service_role` has full access + `statement_timeout = '15s'`; every `rpc_*` declares `SECURITY INVOKER` (`prosecdef = false`) and `search_path = ''`.
  - Verify `npx vitest run tests/db/suite1-lockdown.test.ts`.

- [ ] **M1.6 — Vitest DB Suite 2: `Promise.all` Concurrency & Race-Condition Matrix (PRD-181)**
  - Create `tests/db/suite2-concurrency.test.ts` verifying 6 parallel `Promise.all` Postgres race scenarios: (1) 10 parallel `rpc_checkout_one_time` on `one_time_stock_count = 1` (1 wins, 9 get `OUT_OF_STOCK`), (2) 9:59:59 PM `rpc_upsert_ledger_override` vs. `rpc_run_morning_cutoff_batch` per-user advisory lock, (3) concurrent cutoff batch lease race & idempotent `last_skip_date`, (4) parallel `rpc_expire_pending_pg_orders` vs. `rpc_confirm_pg_order` (single stock restore + late-payment wallet auto-credit), (5) parallel Force Reassign vs. old rider `rpc_complete_order_delivery`, (6) 10 parallel wrong PIN attempts against `rpc_claim_pin_attempt` (exact lockout at #5).
  - Verify `npx vitest run tests/db/suite2-concurrency.test.ts`.

- [ ] **M1.7 — Vitest DB Suite 4: Financial, GST & DPDP SQL Matrix (PRD-183)**
  - Create `tests/db/suite4-financial-dpdp.test.ts` verifying: 4-step delivery fee engine (grace buffer -> distance slabs -> MOV waiver -> Express surcharge); 4-mode (`WALLET`, `ONLINE_PG`, `PAID_OFFLINE`, `COD`) Partial OOS, sequential Partial -> Total OOS auto-promotion, Total OOS, pre-dispatch cancel (optional stock restore, zero OOS stock restore, zero 0-paise ledger rows); 4-mode `rpc_resolve_dispute` (0%, 50%, 100% deduction post-OOS); multi-wave `rpc_settle_shift_cod` (`OPEN_SHIFT_ORDERS` guard); sequential `EG/{FY}/{NNNNN}` stamping + April 1 FY rollover; late PG payment on anonymized user (`ORPHANED_PAYMENT_DELETED_USER`); and `rpc_approve_account_deletion` full PII scrub + `phone_restriction_hashes` persistence.
  - Verify `supabase db reset && npx vitest run`.
- [ ] **M1.8 — Phase 1 No-Code Audit (Plan Mode — Playbook D)**
  - Read-only Plan Mode audit verifying zero Vite leftovers, preserved visual theme tokens, zero `NEXT_PUBLIC_SUPABASE_*`, 30 tables + 25 `SECURITY INVOKER` RPCs, and 100% green Suites 1, 2 & 4 before Gemini archives Phase 1 to `.context/ARCHIVE.md` and expands Phase 2.