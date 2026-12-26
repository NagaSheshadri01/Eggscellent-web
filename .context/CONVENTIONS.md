# EGGSCELLENT (`eggscellent-web`) — Architectural Conventions & Invariants

> Auto-injected static prefix for Claude Code and OpenCode. Strictly read-only during active implementation; append durable gotchas only during passing Session Closure.

---

## 1. Locked Technology Stack & Runtime Split

- **Framework:** **Next.js 15 (latest stable, App Router, TypeScript)** with classic Edge `src/middleware.ts` (never Next.js 15.2+ Node.js middleware runtime, never Next.js 16 `proxy.ts`, never Pages Router, never Vite) and `images: { unoptimized: true }`.
- **UI & Validation:** **Tailwind CSS**, **shadcn/ui (Radix)**, **Zod** (`.strict()` on all API inputs), server-only `@turf/boolean-point-in-polygon` + `@turf/distance`, client-only **MapLibre GL JS** (`ssr: false`, OpenFreeMap primary with OSM/CARTO fallback + GPS button), `browser-image-compression`.
- **Cloudflare Web Worker:** `@opennextjs/cloudflare` with `nodejs_compat`, `compatibility_date >= 2024-09-23`, `"keep_vars": true` in `wrangler.jsonc`, native R2 bindings (no R2 S3 keys in Workers), and private Cron RPC Service Binding.
- **Standalone Cron Worker (`cron-worker/`):** Decoupled Cloudflare Worker (`*/2 * * * *`, `workers_dev: false`, `preview_urls: false`, `"keep_vars": true`, `WorkerEntrypoint` for Admin manual triggers).
- **Windows Dev vs. Ubuntu CI:** Local verification runs on Windows (`npm run typecheck && npm run build && npm test -- --run`; `cron-worker/`: `npx tsc --noEmit && npx wrangler deploy --dry-run`; SQL: `supabase db reset && npx vitest run` + `supabase gen types typescript > src/shared/types/database.types.ts`). **Never** run `opennextjs-cloudflare build` locally on Windows — Ubuntu GitHub Actions CI owns OpenNext builds and deploys.
- **Brownfield Cleanup Rule:** The legacy Vite prototype (`index.html`, `src/main.jsx`, `src/Home.jsx`, `src/styles.css`, Vite `package.json`/`package-lock.json`) is 100% disposable and replaced in M1.1. Preserve **only** the visual theme tokens in Section 2 and the local files in `public/assets/*` (replace any placeholder egg `.webp` files with authentic Sahasra Group smartphone photos before Phase 5 launch per `PRD-006`/`PRD-113`).

---

## 2. Preserved Visual Theme (LOCKED VERBATIM)

All storefront, delivery, and admin UI must preserve this exact brand palette, typography, radii, shadows, and surface hierarchy. Load `Inter` and `Plus Jakarta Sans` via `next/font/google` in `src/app/layout.tsx` and expose them via CSS variables (`--font-inter`, `--font-jakarta`). Set `<meta name="theme-color" content="#faf9f5" />`.

### 2.1 Verbatim CSS Custom Properties (`src/app/globals.css`)

```css
:root {
  --cream: #faf9f5;
  --white: #ffffff;
  --forest: #0a3622;
  --forest-hover: #12492f;
  --canvas: #e9eee8;
  --muted: #6e786f;
  --line: #dee3d9;
  --pale-green: #eef3e9;
  --pale-green-hover: #e3eddf;
  --pale-yellow: #fff1c9;
  --gold: #f4b41a;
  --whatsapp: #25d366;
  --cutoff: #e65100;
  --locked: #fff1e7;
  --skipped: #eceeeb;
  --disabled: #a7ada7;
}
```

### 2.2 Typography, Radii, Shadows & Focus

- **Display / Headings:** `'Plus Jakarta Sans', sans-serif` (weights 700, 800).
- **Body / UI:** `'Inter', Arial, sans-serif` (weights 400, 500, 600, 700, 800); `-webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;`.
- **Border Radii:** `12px` (product photo, quick menu items), `16px` (cards, buttons, search bar, calendar days, badges, quick menu), `18px` (header cart pill, menu toggle, `>=600px` storefront frame), `19px` (CTA/stepper pills), `50%` (yolk accents, cart badge count).
- **Shadows:**
  - Header: `0 4px 16px rgba(10, 54, 34, 0.05)`
  - Quick Menu / Popover: `0 8px 20px rgba(10, 54, 34, 0.14)`
  - Desktop Storefront Frame: `0 16px 44px rgba(10, 54, 34, 0.12)`
  - Input / Search Focus Ring: `0 0 0 3px rgba(10, 54, 34, 0.08)`
- **Focus Visible:** `outline: 2px solid var(--gold); outline-offset: 2px;` on interactive controls.
- **Layout Framing:**
  - Customer Storefront (`(storefront)`): Mobile-first centered shell `width: min(390px, 100%)`, `min-width: 320px`, `min-height: 100vh`, `background: var(--cream)` over outer `background: #e9eee8`; `16px` horizontal section padding, `12px–24px` vertical gaps. At `@media (min-width: 600px)`, add `24px 0` outer vertical padding, `border-radius: 18px`, and desktop frame shadow. At `@media (max-width: 360px)`, tighten hero headline (`31px`), pack photo (`76px`), product name (`14px`), and promise text (`9px`).
  - Admin (`/admin`): Full-width responsive operations layout using the same `:root` tokens (`--cream`, `--forest`, `--line`, `--white`, `--pale-green`, `--gold`).
  - Delivery (`/delivery`): Mobile-first field layout using the same `:root` tokens.
- **Reusable Local Assets (`public/assets/`):** `5-2377.webp`, `5-2397.webp`, `5-2410.webp`, `5-2427.webp`, `5-2636.svg`, `5-2639.svg`, `5-2642.svg`, `5-2645.svg`, `5-2648.svg`, `5-2651.svg`, `5-2654.svg`, `5-2660.svg`, `5-2663.svg`, `5-2666.svg`.

---

## 3. Repository Structure & Server/Client Boundaries

```text
eggscellent-web/
├── wrangler.jsonc                   # Web Worker (nodejs_compat, keep_vars: true, R2 + Cron RPC bindings)
├── open-next.config.ts              # @opennextjs/cloudflare adapter config
├── next.config.ts                   # images: { unoptimized: true }, security & CSP headers
├── supabase/migrations/             # Ordered SQL migrations + repeatable lockdown.sql + seed.sql
├── scripts/bootstrap-super-admin.ts # One-time CLI bootstrap for initial SUPER_ADMIN + encrypted PIN
├── src/
│   ├── middleware.ts                # Edge runtime: cookie-presence Stealth 404 + dynamic 3-state MAINTENANCE_MODE
│   ├── app/
│   │   ├── (storefront)/            # Session-independent SSR storefront, cart, checkout, subs, wallet, /orders/[id]/bill, /policies/[slug]
│   │   ├── admin/                   # Isolated Admin Control Room
│   │   ├── delivery/                # Isolated mobile-first Delivery Partner portal
│   │   ├── api/                     # Route Handlers (Auth, Storefront, Delivery, Admin, Webhooks)
│   │   └── not-found.tsx            # Shared stealth 404 view
│   ├── server/                      # Strictly guarded by `import 'server-only'`
│   │   ├── supabase/                # adminClient.ts (service_role HTTPS only)
│   │   ├── auth/                    # sessions.ts, otp.service.ts, pinCrypto.ts, guards.ts (React cache() requireRole), csrf.ts
│   │   ├── domain/                  # geo.service.ts, checkout.service.ts, subscription.service.ts, delivery.service.ts, export.service.ts, audit.service.ts
│   │   └── integrations/            # payment.adapter.ts (IPaymentGateway + stub), messaging.adapter.ts (IMessagingProvider + stub)
│   ├── shared/                      # Safe for Client + Server: schemas/ (Zod .strict()), types/ (database.types.ts), utils/ (money.ts, istTime.ts, csv.ts)
│   └── components/                  # ui/ (shadcn), storefront/, map/ (MapLibre ssr: false), admin/, delivery/
└── cron-worker/                     # Standalone Cron Worker
```

- Every module inside `src/server/` MUST start with `import 'server-only';`.
- Browser bundles MUST NEVER import `src/server/*`, `@supabase/supabase-js`, `NEXT_PUBLIC_SUPABASE_URL`, or `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

---

## 4. Database & SQL Invariants (PostgreSQL 15+ / Supabase)

- **30 Physical Tables in `public`:** Integer `BIGINT` paise for all money (`CHECK (>= 0)`, `CHECK (> 0)` on prices, top-ups, and ledger `amount_paise`); sum checks on `orders` (`total_amount_paise = subtotal_paise + delivery_fee_paise` AND `total_amount_paise = exempt_total_paise + taxable_total_paise + cgst_total_paise + sgst_total_paise`).
- **31 `public.rpc_*` Functions:** Strictly `SECURITY INVOKER` + `SET search_path = ''`, executed exclusively via `service_role`. Never use `SECURITY DEFINER` or `private_rpc`.
- **Repeatable `lockdown.sql`:** `ENABLE ROW LEVEL SECURITY` on 100% of `public` tables with zero policies for `anon`/`authenticated`; `REVOKE ALL` on tables/sequences/functions from `PUBLIC, anon, authenticated`; global `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;` (no `IN SCHEMA public`); explicit `GRANT ALL ... TO service_role` + matching default privileges; `ALTER ROLE service_role SET statement_timeout = '15s';`.
- **Explicit Schema Exclusions:**
  1. No `address_id` column on `subscriptions` or `subscription_ledger_overrides` (Single Canonical Subscription Address lives on `users.subscription_address_id`).
  2. No `DISPUTE_HOLD` value in `wallet_txn_enum`.
  3. No `UNIQUE (partner_id, shift_date, slot_id)` and no `settled_order_ids UUID[]` on `shift_cod_settlements` (multi-wave links via `orders.cod_settlement_id`).
  4. No PG fee / MDR columns on `orders` or `wallet_topups`.
  5. No PostGIS extension or SQL geometry columns.
- **Locked DDL & SQL Gotchas:**
  - Create `users` before `addresses`, then attach composite FK `(id, subscription_address_id) REFERENCES addresses(user_id, id)` via `ALTER TABLE users`.
  - Create `shift_cod_settlements` before `orders` so `orders.cod_settlement_id` resolves cleanly.
  - Create `grievance_ref_seq` (covered by `lockdown.sql`); enforce `weekdays_mask <@ ARRAY[0,1,2,3,4,5,6]::smallint[]` on `subscriptions`; enforce `users.phone` regex `^(\+91[6-9][0-9]{9}|DEL_[0-9a-f]{16})$`. - Order numbers: `^EG-[0-9]{2}[A-L][2-9A-HJ-KM-NP-Z]{4}$` with 5-attempt `23505` retry strictly on `orders_order_number_key`.
  - Invoice numbers: `EG/{FY}/{NNNNN}` stamped atomically via `invoice_counters` strictly inside `rpc_complete_order_delivery` alongside `store_legal_profile_id` and `delivered_at`.
  - Place of supply: Always `36-Telangana` across Bills of Supply and 14-column GSTR-1 CSV exports.
  - DPDP erasure (`rpc_approve_account_deletion`): Set `users.subscription_address_id = NULL` before `DELETE FROM addresses WHERE user_id = p_user_id`; anonymize phone to `'DEL_' || left(encode(sha256(id::text::bytea), 'hex'), 16)`; scrub `notification_outbox` (`phone = 'REDACTED'`, `template_vars = '{}'::jsonb`) and resolved `grievances` (`customer_note = 'REDACTED'`, `recorded_copy_snapshot = '{}'::jsonb`); preserve `{city, pincode, state: "Telangana", state_code: "36"}` on `orders.address_snapshot`; persist salted HMAC in `phone_restriction_hashes` if `cod_blocked = true`.

---

## 5. Auth, Security, Privacy & Web Hygiene

- **Sessions & Cookies:** 32 random bytes (`crypto.getRandomValues`), base64url cookie, `SHA-256(token)` in `user_sessions.token_hash`.
  - Staging/Prod: `__Host-eg_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`) and `__Host-eg_pin_gate` (`HttpOnly; Secure; SameSite=Strict; Path=/`).
  - Dev (`APP_ENV === 'development'`): `eg_session` / `eg_pin_gate` without `Secure` for local LAN smartphone camera testing.
  - TTLs: `CUSTOMER` 7d idle / 30d max (touch `last_seen_at` `<= 1/hr`); Staff/Admin/Rider 4h idle / 12h max (touch `<= 1/15m`). Entering PIN gate clears prior session cookie; invalid/revoked sessions emit `Max-Age=0`.
- **Stealth 404 & Parallel-Safe RBAC:** `src/middleware.ts` returns true HTTP `404` on `/admin/*` and `/delivery/*` when session cookie is absent (zero redirect, zero DB call). Both portal `layout.tsx` and every child `page.tsx` call `React.cache()`-memoized `requireRole(allowedRoles)` -> `notFound()`. Every `/api/admin/*` and `/api/delivery/*` handler calls `requireRole()` on line 1 (`401`/`403`).
- **3-State `MAINTENANCE_MODE`:** Evaluated dynamically in Edge `src/middleware.ts` via `getCloudflareContext().env.MAINTENANCE_MODE` (`OFF` | `STOREFRONT` | `FULL`).
- **OTP & Staff PINs:** Canonicalize phone to `+91[6-9]\d{9}`. Synchronous OTPs only (never queued in `notification_outbox`), Turnstile-verified, identical `200 OK` anti-enumeration envelope, hard-throw if `ENABLE_MOCK_OTP === 'true'` when `APP_ENV !== 'development'`. Staff/Rider 6-digit PINs use versioned AAD-bound AES-256-GCM (`v1:<iv>:<ciphertext>`) + portable constant-time compare; 5 failed attempts -> 15-min `423 PIN_LOCKED`; bulk staff list omits PINs; individual `/reveal-pin` logs `STAFF_PIN_REVEALED`; PIN/role/deactivation edits revoke all sessions + PIN challenges in 0s. Block self-deactivation/demotion and last active `SUPER_ADMIN` removal (`409`).
- **CSRF, Byte Caps & Error Envelope:** Mutating non-webhook routes verify `Origin` (or `Referer` origin) === `APP_ORIGIN` (`403 ORIGIN_MISMATCH`). Stream-bound bodies via `readBoundedBytes` (`413 PAYLOAD_TOO_LARGE`: 32 KB JSON max; 64 KB PG webhook; 1 MB POD/product photo/WhatsApp max). Standard error JSON: `{ "error": { "code": "<MACHINE_CODE>", "message": "<safe message>", "details?": {} } }`.
- **Caching, CSP & Headers:**
  - Public SSR (`/`, `/products/[slug]`, `/policies/[slug]`): 100% session-independent HTML; user state loads client-side via `GET /api/me` (`Cache-Control: private, no-store`).
  - `GET /api/catalog`: strips `batch_number` & `compliance_notes`, `s-maxage=60, stale-while-revalidate=300`, zero `Set-Cookie`.
  - Authenticated pages & `/api/*`: `Cache-Control: private, no-store`.
  - Non-nonce CSP in `next.config.ts` including `connect-src` (`'self'`, Turnstile, OpenFreeMap/OSM/CARTO, PG, Sentry), `worker-src 'self' blob:`, `frame-ancestors 'none'`, plus HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Uploads, CSV, CMS & Logging:** Proxy POD (`<= 300 KB` client-compressed, extensionless `{date}/{order_id}`) and product photos through Worker with binary magic-byte validation (JPEG/PNG/WebP), forcing `Content-Type` from magic bytes. Prefix CSV cells starting with `=`, `+`, `-`, `@` (incl. leading whitespace) with `'`. Render CMS Markdown with raw HTML disabled (`rehype-raw` off) and links restricted to `https:`, `mailto:`, `tel:`. Central log redactor strips secrets/OTPs/PINs/cookies/addresses and masks phones as `+91******1234`.

---

## 6. Core Domain & UX Invariants

- **Never Trust Client Calculations:** Prices, subtotals, delivery fees, MOV waivers, cutoff checks, stock, polygons, POD paths, and roles are computed strictly server-side (`rpc_calculate_order_quote`, `@turf/*`, DB `pod_storage_path`).
- **Storefront Compliance:** Display statutory MRP + everyday Selling Price (zero "Sale"/"Discount"/"% Off" badges). Every PDP renders the 9-item Legal Metrology & FSSAI accordion. Checkout renders the upfront doorstep-rejection deduction notice above Place Order / Start Subscription. Terms/Privacy consent and optional unchecked-by-default WhatsApp promo opt-in are separate unbundled checkboxes.
- **Subscriptions & Cutoff:** Max 1 `ACTIVE`/`PAUSED` sub per `(user_id, parent_product_id)` (`409 DUPLICATE_SUBSCRIPTION`); Single Canonical Subscription Address (`users.subscription_address_id`). Calendar hides already-scheduled variants from Add-On picker and locks `D+1` post-cutoff (`423 CUTOFF_PASSED`). Pausing/cancelling the last active sub with unmaterialized add-ons requires `orphan_addon_action` (`CANCEL` | `KEEP_ONE_TIME` at One-Time item price + Subscription delivery fee). Morning cutoff uses All-or-Nothing skip (`consecutive_skips` idempotent via `last_skip_date`, auto-pause at 3; 0-penalty skip for all-OOS, all-`SKIP`, or unserviceable flats).
- **Wallet, Orders & Ops:** Top-Up-Only cap (`global_max_wallet_balance` default `500000` paise) checked only on `POST /api/wallet/topup`; refunds/admin credits/late PG webhooks bypass cap. 4-mode refund/OOS/cancel/dispute branching (`WALLET`, `ONLINE_PG`, `PAID_OFFLINE`, `COD`); OOS never restores `one_time_stock_count`; partial OOS hitting 0 net qty auto-promotes to Total OOS (`CANCELLED`). Multi-wave shift COD blocks (`409 OPEN_SHIFT_ORDERS`) while any order in `(partner, date, slot)` is `ASSIGNED`/`OUT_FOR_DELIVERY`. Keyset pagination `<= 500` rows on exports and zone address re-evaluations; 25/100 on UI tables.

---

## 7. Explicit Prohibitions (`PRD-111` – `PRD-132`)

Must NOT implement: non-egg V1 groceries; uncertified Organic/Antibiotic-Free/Hormone-Free/Omega-3 claims; scraped/hotlinked product images; native apps or live moving rider map; 3PL integrations; coupons/promo codes/reviews; 30-day strike counter or live chat desk; WhatsApp subscriptions or SMS/TRAI DLT; wallet cash-outs/P2P transfers/negative balances; automated PG Refund APIs or personal UPI refunds; self-serve staff PIN reset; GA4/Meta Pixel/tracking cookies/cookie banners; Vercel hosting; `pg_cron`/`pg_net`; Puppeteer/server PDFs (use `@media print` HTML); Git-committed backups; Redis/Upstash/Kubernetes/PostGIS.

---

## 8. Durable Gotchas & Rejected Approaches

- *(Appended by CLIs only on verified Session Closure when a non-obvious framework quirk or rejected approach is discovered.)*
- **TypeScript pin:** TS 6.x fails Next 15 builds on plain side-effect CSS imports (`import "./globals.css"` -> TS2882); keep `typescript` pinned to `^5.8.3` (resolves 5.9.x).
- **Vitest 5 JSX:** Vitest 5 uses oxc, not esbuild (`esbuild.jsx` is ignored). With `jsx: "preserve"` in tsconfig, set `oxc: { jsx: { runtime: "automatic" } }` in `vitest.config.mts` (`.mts` avoids the ESM-as-CJS warning); no `@vitejs/plugin-react` needed.
- **Local Supabase:** Runs via `npx supabase` CLI v3 (3.x) with no `[inbucket]` block in `supabase/config.toml` (deprecated). `supabase db reset` logs "Skipping migration seed.sql/lockdown.sql" (non-timestamped names) but still applies them via `[db.seed] sql_paths` (seed first, lockdown last) — this is expected, not a failure. `supabase gen types typescript > file` via Git Bash yields UTF-8 without BOM.
- **Role GUCs vs `SET ROLE`:** `ALTER ROLE service_role SET statement_timeout` applies only at login; `SET LOCAL ROLE service_role` still shows `0`. Tests assert `pg_roles.rolconfig` contains `statement_timeout=15s` instead.
- **tsconfig strictness in tests:** `tests/**` is type-checked by `next build`; `noUncheckedIndexedAccess` requires `rows[0]?.x` and guarded regex-group indexing.

- **Cutoff batch is global:** DB tests that call `rpc_run_morning_cutoff_batch` give test users `ffffffff-ffff-4fff-bfff-*` ids and pass `p_cursor_user_id = ffffffff-ffff-4fff-bfff-000000000000`, so other local customers are never materialized.
- **DB test hook timeout:** `npx supabase status` (run by `createPgPool`) takes ~5s; a cold run with parallel suites once exceeded Vitest's 10s hook timeout (passed on rerun).
- **Parallel DB suites:** Assert gap-free invoice numbers only inside one transaction (the `invoice_counters` row lock blocks other suites). Keep subscribed test users below Suite 2's cutoff cursor (`dddddddd-*`).
- **Testing `NOW()`-bound RPCs:** `search_path = ''` prevents shadowing `NOW()`; patch `pg_get_functiondef` output inside a rolled-back transaction (see Suite 4 FY rollover).
- **Wrangler `keep_vars`:** It only preserves Dashboard variables not declared in the config; any `vars` entry still overwrites the Dashboard value on deploy. Keep runtime vars (`APP_ENV`, `MAINTENANCE_MODE`) out of both `wrangler.jsonc` files; set them in the Dashboard, or in `.dev.vars` locally.
- **`server-only` in Vitest:** The package throws outside the `react-server` condition; `vitest.config.mts` aliases it to `node_modules/server-only/empty.js`.

- **`overrides.postcss`:** Next 15.5.x bundles a nested `postcss <=8.5.22` (npm audit high); `"overrides": { "postcss": "$postcss" }` forces the direct ^8.5.35. A literal range like `^8.5.23` fails with `EOVERRIDE` because it conflicts with the direct dependency spec. Do not "fix" via `npm audit fix --force` (installs Next 16).

- **Cron Worker Wrangler cwd:** `npm --prefix cron-worker exec wrangler` runs in the root `cwd` (picks the Web Worker config); always use `working-directory: cron-worker` / `cd cron-worker && npx wrangler ...`.
- **Bulk serviceability re-evaluation:** Use pure-UPDATE `rpc_bulk_update_address_serviceability` (#31), never `.upsert()`, which resurrects DPDP-deleted addresses and clobbers concurrent edits.
- **Legal profile timestamps:** Append-only `store_legal_profiles` always stamps server `NOW()` (never client `effective_from`) so `rpc_complete_order_delivery` and Admin UI never diverge.
- **Staging E2E mode:** `deploy-staging.yml` runs Playwright strictly with `E2E_MODE=staging-smoke` so Staging auth/Turnstile stay fail-closed; full authenticated Suite 5 runs locally against `APP_ENV=development`.
