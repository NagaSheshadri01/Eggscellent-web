# eggscellent-web — Master Roadmap & Active Phase Milestones

## 6-Phase Roadmap Summary
- [x] **Phase 1: Infra & Verified SQL Spine** — Replace Vite prototype with Next.js 15 + Cloudflare/OpenNext + `cron-worker/` + Ubuntu CI (preserving visual theme & `public/assets/*`), apply 30 tables + 25 `public.rpc_*` + `lockdown.sql` + `seed.sql`, generate `database.types.ts`, pass Vitest DB Suites 1, 2 & 4. *(Archived in `.context/ARCHIVE.md`)*
- [x] **Phase 2: Security Perimeter, Auth/2FA & Public Storefront** — `adminClient`, opaque sessions, `__Host-`/dev cookies, OTP + Turnstile dev, 2FA PIN (AES-GCM AAD), Edge `middleware.ts` Stealth 404 + `MAINTENANCE_MODE`, `requireRole`, CSRF, `GET /api/catalog`, `GET/PATCH /api/me`, public SSR storefront + Legal Metrology accordion + 6 CMS policy pages. Pass Suite 3. *(Archived in `.context/ARCHIVE.md`)*
- [x] **Phase 3: Customer Commerce, Wallet & Subscriptions** — Saved addresses + MapLibre + server `@turf/*` geo-fence, `/api/cart/quote`, `/api/checkout/one-time` (fail-closed stub PG), Wallet + atomic top-ups (`0006`), Direct Subscribe + atomic create (`0006`) + Calendar Ledger + Orphaned Add-On modal, Order History + `@media print` Bill of Supply, In-App Notifications, DPDP deletion request/cancel, Suite 3 (196/196) & Playbook D audit. *(Archived in `.context/ARCHIVE.md`)*
- [ ] **Phase 4: Delivery Portal, Daily Dispatch & GST/ITR-4** — Mobile `/delivery` shift/POD/complete/fail portal, `/admin/orders` 7 Tabs + All Orders Search + SQL Packing Summary + Assign/Force Reassign + Manual Orders + 4-mode OOS/Cancel/Disputes + Manual Wallet + Multi-Wave Shift COD + 4-line GST/ITR-4 card + 14-col GSTR-1 CSV + Shift Sheet.
- [ ] **Phase 5: Admin Config, Standalone Cron & Staging** — Catalog CRUD + WebP upload + archive/migrate, Service Zones re-eval, Slots/Fees/CMS/Append-only Legal Profiles, Staff CRUD + audited `/reveal-pin`, Deletion queue, Campaigns, 7-job Automation Panel, decoupled `cron-worker/`, Sentry + daily `pg_dump`/age backup, Staging deploy & Playwright E2E (Suites 1–5).
- [ ] **Phase 6 (PRD Phase 5): Live Cutover** — Live PG + HMAC webhook, live Meta Cloud API + WhatsApp One-Time bot, `GRV-` grievance modal, Workers Paid + 3 R2 buckets, Turnstile prod + WAF + `/api/catalog` Cache Rule, CSP Enforce, k6 load (Suite 6) & Staging R2 restore drill (Suite 7).

---

## Active Phase: Phase 4 — Delivery Portal, Daily Dispatch & GST/ITR-4

- [x] **M4.1 — Phase 4 Ops/Delivery Zod Schemas, Magic-Byte Media Guard, CSV Escaper & Nearest-Neighbor Route Helper**
  - Create `src/shared/schemas/ops.ts` (strict `.strict()` Zod schemas for delivery shift queries, dispatch, completion, doorstep failure, admin order filters, bulk assign, force reassign with `force_reassign: true` + `expected_version`, manual orders, partial/total OOS, pre-dispatch cancel, dispute resolution, manual wallet adjust, shift COD settlement, filing date ranges `<= 92d` / FY, and shift sheet export).
  - Create `src/shared/utils/csv.ts` (RFC-4180 CSV serializer neutralizing formula cells starting with `=`, `+`, `-`, `@` including leading-whitespace variants by prefixing `'`, PRD-162).
  - Create `src/server/domain/media.service.ts` (`import 'server-only'`, binary magic-byte validator for JPEG/PNG/WebP rejecting disguised SVG/HTML/executables with `400`, forcing Storage `Content-Type` from magic bytes, PRD-108/PRD-162) and `src/server/domain/route.service.ts` (nearest-neighbor `route_sequence` ordering from zone Hub Pin + Google Maps per-stop and `<= 9`-waypoint chunked multi-stop URL builders, PRD-051/PRD-136).
  - Add unit tests in `tests/unit/ops-foundation.test.ts`.

- [x] **M4.2 — Delivery Partner Portal APIs (`/api/delivery/*`)**
  - Create `src/server/domain/delivery.service.ts` (`import 'server-only'`) enforcing PRD-012 time-bounded PII stripping (customer phone & flat/street returned strictly on `ASSIGNED` / `OUT_FOR_DELIVERY`; stripped once `DELIVERED`, `FAILED_UNDELIVERED`, or `DISPUTED_HOLD`), live `assigned_partner_id` checks (`403 ASSIGNMENT_REVOKED`), and `gps_distance_m` calculation (`(0,0)` Null Island / missing GPS -> `NULL`, `> 250m` flag, PRD-108).
  - Create `GET /api/delivery/shifts`, `POST /api/delivery/orders/dispatch`, `POST /api/delivery/orders/[id]/pod` (streaming 1 MB cap via `readBoundedBytes`, magic-byte check, extensionless `pod-photos/{date}/{order_id}` upload to Supabase Storage, DB path save), `POST /api/delivery/orders/[id]/complete` (`rpc_complete_order_delivery` reading `pod_storage_path` strictly from DB), and `POST /api/delivery/orders/[id]/fail` (`rpc_fail_order_delivery`).
  - Add unit tests in `tests/unit/delivery-api.test.ts` covering PRD-012 PII stripping, `403 ASSIGNMENT_REVOKED`, 1 MB cap / spoofed SVG rejection, Null Island GPS, and Company vs. Customer fault branching.

- [x] **M4.3 — Mobile-First Delivery Partner Portal UI (`/delivery`)**
  - Update `src/app/delivery/page.tsx` (preserving `requireRole(['DELIVERY_PARTNER'])` stealth guard) and create `src/components/delivery/DeliveryShiftClient.tsx` + `src/components/delivery/PodCaptureSheet.tsx` (camera default `capture="environment"`, gallery fallback, client-side `browser-image-compression` to `<= 300 KB` WebP/JPEG, optional GPS read, individual per-order completion only).
  - Render (Today + Slot) selector, nearest-neighbor stop cards, phone call link, handover badge, COD collectible / PREPAID badge, per-stop Google Maps **Navigate** button, optional multi-stop route buttons chunked `<= 9` waypoints, bulk/single Dispatch (`OUT_FOR_DELIVERY`), Company/Customer fault failure sheet (mandatory note on Customer Fault), and hub COD summary.
  - Add component unit tests in `tests/unit/delivery-ui.test.tsx`.

- [ ] **M4.4 — Admin Order Pipeline, SQL Packing Summary, Bulk Assign & Force Reassign APIs**
  - Create `src/server/domain/admin-orders.service.ts` (`import 'server-only'`) covering the 7 Operational Tabs (`CONFIRMED`, `ASSIGNED`, `OUT_FOR_DELIVERY`, `DISPUTED_HOLD`, `DELIVERED`, `PENDING_PAYMENT`, `CANCELLED`/`FAILED_UNDELIVERED`/`EXPIRED`) + All Orders search (default 25 / max 100 rows), SQL Packing Summary aggregation by `variant_id` & `batch_number` for `(delivery_date, slot_id)`, and active `DELIVERY_PARTNER` lookup (omitting PINs).
  - Create `GET /api/admin/orders`, `GET /api/admin/orders/packing-summary`, `POST /api/admin/orders/assign`, and `POST /api/admin/orders/force-reassign` (invoking `rpc_assign_or_reassign_orders`, `force_reassign: true` + `expected_version` -> `409 STALE_ORDER_VERSION` / `409 ALREADY_DELIVERED`, 0s revocation, audit log).
  - Add unit tests in `tests/unit/admin-orders-api.test.ts`.

- [ ] **M4.5 — Admin Manual Orders, 4-Mode OOS / Cancel, Dispute Resolution & Manual Wallet APIs**
  - Create `POST /api/admin/orders/manual` (`OPERATIONS_STAFF`: COD + standard fee only; `SUPER_ADMIN`: COD / `PAID_OFFLINE` / ₹0 fee override; never debits customer wallet; auto-upserts unregistered callers + duplicate Date+Slot detection via `rpc_admin_create_manual_order`).
  - Create `SUPER_ADMIN`-only `POST /api/admin/orders/[id]/oos` (`rpc_admin_mark_order_oos`, never restores stock, auto-promotes 0 net qty to Total OOS), `POST /api/admin/orders/[id]/cancel` (`rpc_admin_cancel_order`, optional stock restore), `POST /api/admin/disputes/[id]/resolve` (`rpc_resolve_dispute`), and `POST /api/admin/wallet/adjust` (`rpc_admin_adjust_wallet`, enforcing available-balance floor).
  - Add unit tests in `tests/unit/admin-financial-ops-api.test.ts` verifying role gating (`OPERATIONS_STAFF` 403 on `SUPER_ADMIN`-only routes and `PAID_OFFLINE`/₹0 fee).

- [ ] **M4.6 — Multi-Wave Shift COD Settlement, GST/ITR-4 Filing Summary, 14-Col GSTR-1 CSV & Shift Sheet APIs**
  - Create `src/server/domain/export.service.ts` (`import 'server-only'`) enforcing keyset pagination `<= 500` rows, `36-Telangana` Place of Supply, `csv.ts` formula neutralization, and audit logging.
  - Create `GET/POST /api/admin/cod-shifts` (`OPERATIONS_STAFF`/`SUPER_ADMIN`, invoking `rpc_settle_shift_cod` blocking `409 OPEN_SHIFT_ORDERS`, `RECONCILED` / `SHORTFALL` multi-wave), `GET /api/admin/orders/filing-summary` (`SUPER_ADMIN` only, 4-line SQL summary: GSTR-1 Table 8 / 3B 3.1(c), Table 12 HSN 0407, Table 13 Documents Issued, ITR-4 Digital vs. Cash split up to 92d GST / full FY), `GET /api/admin/orders/gstr1-export` (`SUPER_ADMIN` only, exact 14 columns PRD-104, max 92d, audited), and `GET /api/admin/orders/shift-sheet` (`OPERATIONS_STAFF`/`SUPER_ADMIN`, Phase 1–4 on-demand SQL CSV).
  - Add unit tests in `tests/unit/admin-cod-and-exports-api.test.ts` verifying exact 14 CSV headers, formula escaping, `<= 500` keyset pagination, `409 OPEN_SHIFT_ORDERS`, and RBAC.

- [ ] **M4.7 — Admin Control Room Shell & `/admin/orders` 7-Tab Pipeline, Packing Summary & Force Reassign UI**
  - Update `src/app/admin/layout.tsx` (preserving `requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN'])`) with responsive Control Room navigation (`/admin/orders`, `/admin/disputes` for `SUPER_ADMIN`, `/admin/cod-shifts`).
  - Create `src/app/admin/orders/page.tsx`, `src/components/admin/AdminOrdersClient.tsx` (7 Operational Tabs + All Orders Search + multi-filters + pagination 25/100 + Bill of Supply link), `src/components/admin/PackingSummaryPanel.tsx`, and `src/components/admin/ForceReassignModal.tsx` (explicit confirmation passing `force_reassign: true` + `expected_version`).
  - Add component unit tests in `tests/unit/admin-orders-ui.test.tsx`.

- [ ] **M4.8 — Admin Manual Order, OOS / Cancel Modals, Dispute Queue & Manual Wallet Controls UI**
  - Create `src/components/admin/ManualOrderModal.tsx` (role-gated modes, duplicate Date+Slot warning banner) and `src/components/admin/OrderOosCancelModals.tsx` (`SUPER_ADMIN` only, Partial/Total OOS & Cancel with mandatory reason).
  - Create `src/app/admin/disputes/page.tsx` (`requireRole(['SUPER_ADMIN'])` stealth guard), `src/components/admin/DisputesClient.tsx` (rider fault notes, GPS `> 250m` review flag, 5-min signed POD preview, `₹0..post-OOS total` deduction input), and `src/components/admin/ManualWalletModal.tsx` (persistent red Debit-First Manual PG Dashboard Refund SOP warning banner per PRD-043/PRD-137).
  - Add component unit tests in `tests/unit/admin-disputes-wallet-ui.test.tsx`.

- [ ] **M4.9 — Multi-Wave Shift COD Settlement (`/admin/cod-shifts`) & GST/ITR-4 Export Panel UI**
  - Create `src/app/admin/cod-shifts/page.tsx` and `src/components/admin/CodShiftsClient.tsx` (`Partner + Date + Slot` selector, open-orders blocker banner on `409 OPEN_SHIFT_ORDERS`, unsettled DELIVERED COD sum, `RECONCILED` / `SHORTFALL` form with mandatory shortfall note, wave history).
  - Create `src/components/admin/FilingExportPanel.tsx` (wired into `/admin/orders`: `SUPER_ADMIN`-only 4-line GST/ITR-4 Summary Card + 14-col GSTR-1 CSV download; Morning Shift Sheet CSV download for `OPERATIONS_STAFF`/`SUPER_ADMIN`).
  - Add component unit tests in `tests/unit/admin-cod-exports-ui.test.tsx`.

- [ ] **M4.10 — Expand Vitest Security Suite 3 with Phase 4 RBAC, Revocation, Upload Magic-Byte & CSV Gates**
  - Expand `tests/security/suite3-app-security.test.ts` (PRD-182): Stealth 404 on `/admin/orders`, `/admin/disputes`, `/admin/cod-shifts`, `/delivery`; pre-PIN / deactivated rider `401`/`403`; Force Reassign `403 ASSIGNMENT_REVOKED`; `OPERATIONS_STAFF` `403` on all `SUPER_ADMIN`-only routes (`oos`, `cancel`, `disputes`, `wallet/adjust`, `filing-summary`, `gstr1-export`, manual `PAID_OFFLINE`/₹0 fee); 1.5 MB & `.svg`-renamed-to-`.jpg` POD upload rejections; `=CMD|...` CSV formula escaping; CSRF `403` & byte caps across all Phase 4 mutating routes.

- [ ] **M4.11 — Phase 4 Read-Only No-Code Audit (Playbook D) & P0/P1 Remediation**
  - Run mandatory Playbook D read-only audit across all Phase 4 delivery/admin APIs, PII bounds, magic-byte POD uploads, Force Reassign revocation, 4-mode OOS/cancel/disputes, multi-wave COD settlement, GST/ITR-4 exports, CSV escaping, UI RBAC, and Suite 3; remediate any P0/P1 findings and verify full suite green before Playbook G Phase 4 archival.