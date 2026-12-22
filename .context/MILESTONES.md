# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [x] **Phase 1: Infra & Verified SQL Spine** — Replaced Vite prototype with Next.js 15 + Cloudflare/OpenNext + `cron-worker/` + Ubuntu CI (preserving visual theme & `public/assets/*`), verified 30 tables + 25 `public.rpc_*` + `lockdown.sql` + `seed.sql`, generated `database.types.ts`, implemented `adminClient.ts`, and passed Vitest DB Suites 1, 2 & 4 + Playbook D Audit (65/65 tests).
- [ ] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — Shared utils/strict Zod/CSRF/byte caps/error envelope, opaque sessions (`__Host-`/dev cookies), OTP + Turnstile dev, 2FA PIN (AES-256-GCM AAD) + `bootstrap-super-admin.ts`, Edge `middleware.ts` Stealth 404 + 3-state `MAINTENANCE_MODE`, `React.cache()` `requireRole`, `GET /api/catalog`, `GET/PATCH /api/me`, public SSR storefront + 9-item Legal Metrology accordion + 6 sanitized CMS policy pages + Login/PIN UI. Pass Suite 3 & Audit.
- [ ] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Saved addresses + MapLibre + server `@turf/*` geo-fence, `/api/cart/quote`, `/api/checkout/one-time` (stub PG), Wallet + top-ups, Direct Subscribe + Calendar Ledger + Orphaned Add-On modal, Order History + `@media print` Bill of Supply, In-App Notifications, DPDP deletion request/cancel.
- [ ] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Mobile `/delivery` shift/POD/complete/fail portal, `/admin/orders` 7 Tabs + All Orders Search + SQL Packing Summary + Assign/Force Reassign + Manual Orders + 4-mode OOS/Cancel/Disputes + Manual Wallet + Multi-Wave Shift COD + 4-line GST/ITR-4 card + 14-col GSTR-1 CSV + Shift Sheet.
- [ ] **Phase 5: Admin Config, Standalone Cron & Staging** — Catalog CRUD + WebP upload + archive/migrate, Service Zones re-eval, Slots/Fees/CMS/Append-only Legal Profiles, Staff CRUD + audited `/reveal-pin`, Deletion queue, Campaigns, 7-job Automation Panel, decoupled `cron-worker/`, Sentry + daily `pg_dump`/age backup, Staging deploy & Playwright E2E (Suites 1–5).
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF + `/api/catalog` Cache Rule, CSP Enforce, k6 load (Suite 6) & Staging R2 restore drill (Suite 7).

---

## Active Phase: Phase 2 — Security Perimeter, Auth/2FA & Public Storefront

- [x] **M2.1 — Shared Primitives, Strict HTTP Guards & Centralized Log Redactor**
  - Create `src/shared/utils/money.ts` (integer paise formatting), `src/shared/utils/istTime.ts` (IST `YYYY-MM-DD`, FY helpers), `src/shared/utils/phone.ts` (canonical `+91[6-9]\d{9}` validator/normalizer), `src/shared/schemas/auth.ts` (strict `.strict()` Zod schemas for OTP, PIN, profile patch).
  - Create `src/server/http/errors.ts` (canonical `{ error: { code, message, details? } }` JSON helper + `Cache-Control: private, no-store`), `src/server/http/request.ts` (`readBoundedBytes` streaming cap -> `413 PAYLOAD_TOO_LARGE`, Origin/Referer CSRF guard -> `403 ORIGIN_MISMATCH`), and `src/server/http/redact.ts` (strips OTPs/PINs/cookies/secrets/addresses, masks phones `+91******1234`).
  - Add unit tests covering money, IST time, phone normalization, `readBoundedBytes`, CSRF origin validation, and log redaction.

- [x] **M2.2 — Opaque Sessions, AAD-Bound PIN Crypto, `requireRole` & Super Admin Bootstrap**
  - Create `src/server/auth/pinCrypto.ts` (WebCrypto AES-256-GCM `v1:<iv>:<ciphertext>` with `user_id` AAD + portable constant-time comparison helper).
  - Create `src/server/auth/sessions.ts` (32-byte CSPRNG opaque token, SHA-256 `token_hash`, `__Host-eg_session`/`__Host-eg_pin_gate` vs dev `eg_session`/`eg_pin_gate` cookies, Customer 7d/30d & Staff 4h/12h TTLs, throttled `last_seen_at`, `Max-Age=0` cookie clearing on invalid/revoked sessions).
  - Create `src/server/auth/guards.ts` (`React.cache()`-memoized `requireRole(allowedRoles)` for RSC layouts/pages calling `notFound()` + API Route Handler variant returning `401`/`403`), `src/server/integrations/messaging.adapter.ts` (`IMessagingProvider` + typed dev stub), and `scripts/bootstrap-super-admin.ts` (one-time CLI to seed initial `SUPER_ADMIN` with encrypted PIN).
  - Add unit tests for AES-256-GCM round-trip + cross-user AAD tamper rejection + constant-time comparison.

- [x] **M2.3 — Auth API Route Handlers (OTP Request/Verify, 2FA PIN Verify & Logout)**
  - Create `src/server/auth/otp.service.ts` (synchronous OTP only, Turnstile verify with dev bypass, hard-throw if `ENABLE_MOCK_OTP === 'true'` outside `APP_ENV === 'development'`, `OTP_PEPPER` HMAC hashing, `PHONE_RESTRICTION_HMAC_KEY` derivation).
  - Create `POST /api/auth/otp/request` (2 KB cap, identical 200 OK anti-enumeration envelope, `dev_otp` strictly in `development`), `POST /api/auth/otp/verify` (2 KB cap, clears prior cookie, mints Customer session OR 5-min single-use PIN gate challenge for Staff/Admin/Rider), `POST /api/auth/pin/verify` (1 KB cap, claim-first `rpc_claim_pin_attempt` -> AAD decrypt + constant-time verify -> `rpc_complete_pin_login`), and `POST /api/auth/logout` (single/all devices + `Max-Age=0`).

- [x] **M2.4 — Edge `src/middleware.ts` (Stealth 404 + 3-State `MAINTENANCE_MODE`) & Portal Skeletons**
  - Create Edge-runtime `src/middleware.ts` enforcing: (1) 0 ms cookie-presence Stealth HTTP 404 on `/admin/*` and `/delivery/*` (zero DB calls, zero redirect hints), and (2) dynamic `getCloudflareContext().env.MAINTENANCE_MODE` (`OFF` | `STOREFRONT` | `FULL`) matrix across storefront, portals, and `/api/webhooks/*` returning `503 MAINTENANCE_MODE`.
  - Create isolated skeleton layouts and landing pages (`src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `src/app/delivery/layout.tsx`, `src/app/delivery/page.tsx`) invoking `requireRole()` on line 1 of both layout and page, plus branded maintenance view.

- [ ] **M2.5 — Public Edge-Cached Catalog API (`GET /api/catalog`) & Session Profile API (`GET/PATCH /api/me`)**
  - Create `src/server/domain/catalog.service.ts` and `GET /api/catalog` (`?category=` filter, strictly strips `batch_number` & `compliance_notes`, sets `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and zero `Set-Cookie`).
  - Create `GET /api/me` (public/optional session returning `{ authenticated, user?, wallet_summary?, unread_notifications? }` with `Cache-Control: private, no-store`) and `PATCH /api/me` (`CUSTOMER` only, 2 KB cap, strict Zod `.strict()` allowing only `full_name`, `accept_terms`, `marketing_whatsapp_opt_in`; logs every opt-in toggle to `security_audit_logs`; rejects mass-assignment fields like `role`).

- [ ] **M2.6 — Public SSR Storefront Layout, Header/Footer & Home Catalog (`/`)**
  - Create `src/app/(storefront)/layout.tsx` and `src/components/storefront/{StorefrontHeader,StorefrontFooter,ProductCard}.tsx` using the locked cream/forest/gold mobile-first frame: client-side `/api/me` hydration in header, active `store_legal_profiles` 14-digit FSSAI + Sahasra Group details + 6 policy links in footer (zero cookie banner), factual egg-only cards with statutory MRP + everyday Selling Price (zero "Sale"/"% Off" badges) and local `/assets/*` images.
  - Upgrade `src/app/(storefront)/page.tsx` (removing root `src/app/page.tsx` conflict) to render 100% session-independent SSR catalog + CMS banners.

- [ ] **M2.7 — Product Detail Page (`/products/[slug]`) & 9-Item Legal Metrology / FSSAI Accordion**
  - Create `src/app/(storefront)/products/[slug]/page.tsx` (100% session-independent SSR, `notFound()` on unknown/inactive slug), `src/components/storefront/VariantSelector.tsx`, and `src/components/storefront/LegalMetrologyAccordion.tsx` displaying all 9 mandatory PRD-015 statutory declarations (standard Indian Non-Veg brown-dot-in-square symbol, MRP incl. taxes, Net Quantity, Shelf Life, Storage Instructions, Packer Name & Address, Country of Origin, Consumer Care + Grievance Officer link, and 14-digit FSSAI No.).

- [ ] **M2.8 — Sanitized 6 CMS Legal Policy Pages (`/policies/[slug]`) & Login / 2FA PIN UI**
  - Create `src/components/storefront/SafeMarkdown.tsx` (strict Markdown rendering with raw HTML disabled / `rehype-raw` off and links strictly limited to `https:`, `mailto:`, `tel:`) and `src/app/(storefront)/policies/[slug]/page.tsx` (100% session-independent SSR for all 6 seeded policy slugs).
  - Create `src/app/(storefront)/login/page.tsx` and `src/components/auth/{OtpLoginForm,PinGateForm}.tsx` with separate unbundled Terms/Privacy checkbox, unchecked-by-default WhatsApp Promo opt-in, dev OTP display strictly in development, and 6-digit PIN gate with lockout countdown handling.

- [ ] **M2.9 — Vitest Security Suite 3 (PRD-182) & Prototype Leftover Cleanup**
  - Delete leftover `public/manus-routes.json`.
  - Create `tests/security/suite3-app-security.test.ts` covering Phase 2 PRD-182 security gates: Stealth 404 on `/admin` & `/delivery` (unauthenticated & `CUSTOMER`), pre-PIN staff blocked from protected APIs, missing/forged `Origin` -> `403 ORIGIN_MISMATCH`, chunked 2 MB body -> `413 PAYLOAD_TOO_LARGE`, mass-assignment `{ role: "SUPER_ADMIN" }` rejected on `PATCH /api/me`, deactivated staff cookie rejected + `Max-Age=0`, `<script>`/raw HTML stripped in `SafeMarkdown`, `ENABLE_MOCK_OTP=true` hard-throw outside `development`, 3-state `MAINTENANCE_MODE` matrix, and zero `NEXT_PUBLIC_SUPABASE_*` in `src/`.
  - Wire `test:security` into `package.json` and `.github/workflows/ci.yml` so CI runs unit + security + DB suites cleanly.

- [ ] **M2.10 — Phase 2 Read-Only No-Code Audit (Playbook D) & P0/P1 Remediation**
  - Run mandatory Playbook D read-only audit across all Phase 2 auth, middleware, API, SSR storefront, Markdown, and Suite 3 files; remediate any P0/P1 findings and verify full suite green before Playbook G Phase 2 archival.