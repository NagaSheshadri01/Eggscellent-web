# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [x] **Phase 1: Infra & Verified SQL Spine** — Replace Vite prototype with Next.js 15 + Cloudflare/OpenNext + `cron-worker/` + Ubuntu CI (preserving visual theme & `public/assets/*`), apply 30 tables + 25 `public.rpc_*` + `lockdown.sql` + `seed.sql`, generate `database.types.ts`, pass Vitest DB Suites 1, 2 & 4. *(Archived in `.context/ARCHIVE.md`)*
- [x] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — `adminClient`, opaque sessions, `__Host-`/dev cookies, OTP + Turnstile dev, 2FA PIN (AES-GCM AAD), Edge `middleware.ts` Stealth 404 + `MAINTENANCE_MODE`, `requireRole`, CSRF, `GET /api/catalog`, `GET/PATCH /api/me`, public SSR storefront + Legal Metrology accordion + 6 CMS policy pages. Pass Suite 3. *(Archived in `.context/ARCHIVE.md`)*
- [ ] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Saved addresses + MapLibre + server `@turf/*` geo-fence, `/api/cart/quote`, `/api/checkout/one-time` (stub PG), Wallet + top-ups, Direct Subscribe + Calendar Ledger + Orphaned Add-On modal, Order History + `@media print` Bill of Supply, In-App Notifications, DPDP deletion request/cancel.
- [ ] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Mobile `/delivery` shift/POD/complete/fail portal, `/admin/orders` 7 Tabs + All Orders Search + SQL Packing Summary + Assign/Force Reassign + Manual Orders + 4-mode OOS/Cancel/Disputes + Manual Wallet + Multi-Wave Shift COD + 4-line GST/ITR-4 card + 14-col GSTR-1 CSV + Shift Sheet.
- [ ] **Phase 5: Admin Config, Standalone Cron & Staging** — Catalog CRUD + WebP upload + archive/migrate, Service Zones re-eval, Slots/Fees/CMS/Append-only Legal Profiles, Staff CRUD + audited `/reveal-pin`, Deletion queue, Campaigns, 7-job Automation Panel, decoupled `cron-worker/`, Sentry + daily `pg_dump`/age backup, Staging deploy & Playwright E2E (Suites 1–5).
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF + `/api/catalog` Cache Rule, CSP Enforce, k6 load (Suite 6) & Staging R2 restore drill (Suite 7).

---

## Active Phase: Phase 3 — Customer Commerce, Wallet & Subscriptions

- [ ] **M3.1 — Commerce Zod Schemas, Server `@turf/*` Geo-Fence Service & `StubPaymentGateway` Adapter**
  - Install modular `@turf/boolean-point-in-polygon`, `@turf/distance`, and `maplibre-gl` cleanly in `package.json`.
  - Create `src/shared/schemas/commerce.ts` (strict `.strict()` Zod schemas for addresses, cart quote, one-time checkout, wallet top-up, subscriptions CRUD/address, ledger overrides, notifications, and account deletion request).
  - Create `src/server/domain/geo.service.ts` (`import 'server-only'`, validates point-in-polygon against active `service_zones` and computes hub `distance_km` via `@turf/*`, zero PostGIS) and `src/server/integrations/payment.adapter.ts` (`IPaymentGateway` + `StubPaymentGateway` for Phases 1–4).
  - Add unit tests covering `@turf/*` geo-fencing, `StubPaymentGateway`, and strict commerce schemas.

- [ ] **M3.2 — Customer Address Book APIs (`/api/addresses*`) & Client MapLibre Pin Picker UI (`/addresses`)**
  - Create `GET/POST /api/addresses` and `PATCH/DELETE /api/addresses/[id]` (CUSTOMER only, CSRF, 4 KB cap, max 5 active addresses, server `@turf/*` validation -> `422 OUT_OF_SERVICE_ZONE`, single default toggle, soft-delete blocked with `409 ADDRESS_IN_USE_BY_SUBSCRIPTION` when used as active subscription flat, strict `user_id` ownership -> 404).
  - Create client-only `src/components/map/AddressPinPicker.tsx` (`ssr: false`, MapLibre GL JS with OpenFreeMap primary tiles, 4s automatic failover to OSM/CARTO raster tiles, and prominent "Use My Current GPS Location" button), `src/components/storefront/AddressBookClient.tsx`, and `src/app/(storefront)/addresses/page.tsx`.
  - Add unit tests covering address CRUD, 5-address cap, 422 out-of-zone, 409 subscription flat block, and IDOR 404.

- [ ] **M3.3 — Delivery Slots, Authoritative Cart Quote & One-Time Checkout APIs (`/api/slots`, `/api/cart/quote`, `/api/checkout/one-time`)**
  - Create `GET /api/slots` (active `ONE_TIME` and `MORNING_SUB` delivery slots + cutoff metadata), `POST /api/cart/quote` (CUSTOMER, invokes `rpc_calculate_order_quote` — zero duplicated fee/tax formulas in TypeScript), and `POST /api/checkout/one-time` (CUSTOMER, CSRF, 16 KB cap, checks deletion freeze, invokes `rpc_checkout_one_time` + `StubPaymentGateway` for `ONLINE_PG`, with dev/staging stub payment confirmation).
  - Add unit tests covering quote passthrough and checkout error mappings (`409 PRICE_CHANGED`, `409 OUT_OF_STOCK`, `403 COD_BLOCKED`, `409 COD_LIMIT_REACHED`, `422 COD_MAX_EXCEEDED`, `409 PENDING_PG_LIMIT`, `402 INSUFFICIENT_WALLET_BALANCE`).

- [ ] **M3.4 — Client Cart Store, PDP CTAs & One-Time Checkout UI (`/checkout`)**
  - Create `src/components/storefront/CartProvider.tsx` (`localStorage`-persisted `{ variant_id, quantity }` cart, wired into `(storefront)/layout.tsx` and `StorefrontHeader.tsx` cart badge) and wire "Add to Cart" / "Subscribe" CTAs into `VariantSelector.tsx`.
  - Create `src/app/(storefront)/checkout/page.tsx` and `src/components/storefront/CheckoutClient.tsx`: saved address picker, IST date picker (`today..today+7`), One-Time slot picker (Standard + Express), handover mode, live `/api/cart/quote` breakdown, payment mode (`WALLET`/`COD`/`ONLINE_PG`), upfront Doorstep Rejection Disclosure banner from `cms_banners`, first-time DPDP unbundled consent gate if `terms_accepted_at IS NULL`, and idempotent checkout submission.
  - Add unit tests for cart persistence and checkout disclosure/quote rendering.

- [ ] **M3.5 — Closed-Loop Wallet API (`/api/wallet`, `/api/wallet/topup`) & Wallet Dashboard UI (`/wallet`)**
  - Create `GET /api/wallet` (CUSTOMER, `available_balance_paise` + `locked_balance_paise`, paginated `wallet_transactions` default 25 / max 100, `Cache-Control: private, no-store`) and `POST /api/wallet/topup` (CUSTOMER, CSRF, checks deletion freeze and `global_max_wallet_balance` including pending top-ups -> `422 CAP_EXCEEDED`, inserts `PENDING` `wallet_topups`, invokes `StubPaymentGateway` and settles via `rpc_confirm_pg_order` in dev/staging stub mode).
  - Create `src/app/(storefront)/wallet/page.tsx` and `src/components/storefront/WalletClient.tsx` displaying spendable vs. locked escrow balances, top-up flow, non-withdrawable notice, and IST double-entry ledger.
  - Add unit tests for pagination bounds, `422 CAP_EXCEEDED`, deletion freeze, and stub top-up confirmation.

- [ ] **M3.6 — Direct Subscriptions, Canonical Address & Calendar Ledger APIs (`/api/subscriptions*`)**
  - Create `GET/POST /api/subscriptions` (lists active/paused plans + canonical address + next-day wallet sufficiency; creates subscription enforcing 1-per-parent `409 DUPLICATE_SUBSCRIPTION`, `allow_subscription`, `subscription_in_stock`, serviceable flat, deletion freeze), `PATCH /api/subscriptions/[id]` (invokes `rpc_pause_or_cancel_subscription` with `orphan_addon_action: 'CANCEL' | 'KEEP_ONE_TIME'`, IDOR 404), and `PUT /api/subscriptions/address` (invokes `rpc_update_subscription_address`).
  - Create `GET/PUT /api/subscriptions/ledger` (projects upcoming morning deliveries + `automation_schedules.run_time_ist` cutoff + wallet sufficiency; mutates via `rpc_upsert_ledger_override` enforcing `423 CUTOFF_PASSED` on D+1 post-cutoff and rejecting same-variant `ONE_TIME_ADDON`).
  - Add unit tests for subscription lifecycle, orphaned add-on branching, ledger cutoff lock, and IDOR isolation.

- [ ] **M3.7 — Direct Subscribe, Subscription Manager, Orphaned Add-On Modal & Calendar Ledger UI (`/subscriptions`, `/subscriptions/calendar`)**
  - Create `src/components/storefront/DirectSubscribeDrawer.tsx` (wired from PDP `VariantSelector`), `src/app/(storefront)/subscriptions/page.tsx`, and `src/components/storefront/SubscriptionsClient.tsx` (active/paused plans, Type 1 low-balance warning banner, canonical flat switcher, pause/resume/cancel with Orphaned Add-On modal disclosing One-Time item price + Subscription delivery fee).
  - Create `src/app/(storefront)/subscriptions/calendar/page.tsx` and `src/components/storefront/CalendarLedgerClient.tsx` (scrolling D+1+ calendar, live IST cutoff countdown from `run_time_ist`, SKIP / QTY_CHANGE / ONE_TIME_ADDON picker hiding already-scheduled variants on that date).
  - Add component unit tests for Orphaned Add-On modal, Type 1 low-balance banner, and Add-On picker duplicate-variant filtering.

- [ ] **M3.8 — Customer Order History, 5-Min Signed POD URL & `@media print` HTML Bill of Supply (`/api/orders/*`, `/orders`, `/orders/[id]/bill`)**
  - Create `GET /api/orders` (CUSTOMER, paginated 25/100, strict `user_id` scoping), `GET /api/orders/[id]/bill` (strict ownership 404, `409 BILL_NOT_AVAILABLE` pre-DELIVERED or null `invoice_number`, joins frozen `store_legal_profile_id` + `order_items` omitting 0-net-qty lines), and `GET /api/orders/[id]/pod` (strict ownership 404, 5-min signed URL from Supabase Storage when `pod_storage_path` is present and not purged).
  - Create `src/app/(storefront)/orders/page.tsx`, `src/components/storefront/OrdersClient.tsx`, and `src/app/(storefront)/orders/[id]/bill/page.tsx` (A4/thermal `@media print` HTML Bill of Supply with 0 server PDF bytes, frozen legal header, GSTIN, 14-digit FSSAI, Place of Supply `36-Telangana`, HSN `0407`, net delivered quantities, and Print/Save button).
  - Add unit tests for IDOR 404, `409 BILL_NOT_AVAILABLE`, post-OOS net-qty filtering, and Bill of Supply markup.

- [ ] **M3.9 — In-App Notifications, Profile DPDP Consents & Account Deletion Request/Cancel (`/api/notifications`, `/api/account/delete-request`, `/profile`)**
  - Create `GET/POST /api/notifications` (CUSTOMER, newest-first list + unread count, mark single/all read, `private, no-store`) and `POST/DELETE /api/account/delete-request` (CUSTOMER, CSRF; POST checks all PRD-036/PRD-110 blockers — open orders, pending top-ups, open grievances, wallet > ₹0 -> `409` with exact blocker reasons, sets `deletion_requested_at = NOW()`; DELETE cancels pending request and lifts freeze).
  - Wire Notification Drawer into `StorefrontHeader.tsx` and create `src/app/(storefront)/profile/page.tsx` + `src/components/storefront/ProfileClient.tsx` (name edit, standalone DPDP plain-language notice per PRD-032, audited WhatsApp marketing opt-in toggle, DPDP deletion request/cancel workflow).
  - Add unit tests for notifications and deletion blockers + reversal.

- [ ] **M3.10 — Expand Vitest Security Suite 3 with Phase 3 IDOR, Freeze & CSRF Gates**
  - Expand `tests/security/suite3-app-security.test.ts` (PRD-182): Customer A requesting Customer B's `/api/orders/{B}/bill`, `/api/orders/{B}/pod`, `/api/addresses/{B}`, and `/api/subscriptions/{B}` -> `404`; pending-deletion account freeze blocking checkout, subscription creation, and wallet top-up; CSRF `403 ORIGIN_MISMATCH` and streaming byte caps across all Phase 3 mutating routes.

- [ ] **M3.11 — Phase 3 Read-Only No-Code Audit (Playbook D) & P0/P1 Remediation**
  - Run mandatory Playbook D read-only audit across all Phase 3 APIs, `@turf/*` geo-fencing, MapLibre fallback, checkout/wallet/subscription services, Bill of Supply, notifications, DPDP deletion flows, and Suite 3; remediate any P0/P1 findings and verify full suite green before Playbook G Phase 3 archival.