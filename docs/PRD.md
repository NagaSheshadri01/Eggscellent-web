# EGGSCELLENT (`eggscellent-web`) — V1 PRODUCT REQUIREMENTS DOCUMENT (`docs/PRD.md`)

**Part 1 of 2 (Sections 1–7)**

**Document Version:** 1.1 (Implementation-Ready Baseline)

**Brand & Legal Entity:** `Eggscellent (A unit of Sahasra Group)` — Sole Proprietorship, Telangana (State Code `36`)

**Phase Tag Legend:**

* **`[V1-CORE: Phases 1–4]`** — Mandatory for core application build and verification (using typed stubbed Payment Gateway and WhatsApp adapters).
* **`[V1-LAUNCH: Phase 5]`** — Mandatory before accepting live public customer orders and real money.
* **`[POST-LAUNCH]`** — Deferred future enhancements outside V1 launch scope.

---

## 1. Executive Summary, Product Objectives & Phased Delivery Model

### `PRD-001` — Legal & Brand Identity `[V1-CORE: Phases 1–4]`

`eggscellent-web` is a hyperlocal direct-to-consumer (D2C) egg e-commerce and daily morning subscription web application operating under the trade name **`Eggscellent (A unit of Sahasra Group)`**. The business is a GST-registered Sole Proprietorship operating under Sahasra Group's single GSTIN in **Telangana (State Code `36`)**, serving **Old Alwal, Alwal, Kompally**, and surrounding Secunderabad / Medchal-Malkajgiri apartment communities within Administrator-configured geo-fenced polygons.

### `PRD-002` — Own-Inventory Retail Model & Catalog Horizon `[V1-CORE: Phases 1–4]`

The platform operates strictly as an **own-inventory retail seller**: Sahasra Group sources loose eggs, repacks them into legally labeled cartons at its local hub, and delivers directly to apartment doorsteps using its own delivery fleet (starting with 1 delivery partner and scaling to multiple partners).

* **V1 Catalog Scope:** Strictly **eggs-only** (standard and specialty egg categories, sold across multiple pack sizes).
* **V2 Readiness:** The relational schema persists per-variant HSN codes (default `0407`) and GST rates in basis points (default `0` for 0% exempt fresh eggs), plus per-item exempt/taxable/CGST/SGST snapshot columns so taxable groceries can be added in `[POST-LAUNCH]` V2 without database schema rewrites.

### `PRD-003` — Core Product & Operational Objectives `[V1-CORE: Phases 1–4]`

1. **Reliable Morning Subscriptions:** Automate daily `6:00–8:00 AM` morning egg deliveries via an interactive Calendar Ledger, configurable IST nightly cutoff consolidation, and prepaid closed-loop wallet auto-debit.
2. **Flexible One-Time Ordering:** Support multi-item One-Time cart orders across Standard and Express delivery slots paid via Wallet, Cash on Delivery (COD), or Online Payment Gateway.
3. **Zero-Drift Financial & Tax Integrity:** Enforce integer `BIGINT` paise arithmetic, double-entry wallet escrow accounting, multi-wave per-shift hub COD reconciliation, gap-free sequential GST Bills of Supply stamped strictly on delivery, and 1-click GSTR-1 / ITR-4 reporting.
4. **Indian Statutory Compliance:** Build technical controls for FSSAI labeling, Legal Metrology packaged-commodity disclosures, Consumer Protection E-Commerce rules, Digital Personal Data Protection (DPDP) unbundled consent and Admin-approved erasure, and in-India audit log retention.
5. **Lean Operating Footprint:** Operate at **$0/month during development** (Local Docker Supabase + Cloudflare Workers Free + GitHub Actions Free + Sentry Free + Cloudflare Turnstile Free + MapLibre/OpenFreeMap) and **approximately $5/month at public launch** (Cloudflare Workers Paid + Cloudflare R2 free tiers + Supabase Free Mumbai), avoiding unnecessary enterprise infrastructure.

### `PRD-004` — Phased Delivery Model `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]` `[POST-LAUNCH]`

| Phase Tag | Scope & Exit Criteria |
| --- | --- |
| **`[V1-CORE: Phases 1–4]`** | Full customer storefront, address geo-fencing, One-Time checkout, Direct Subscribe, Calendar Ledger, Closed-Loop Wallet, on-demand HTML Bills of Supply, 6 CMS policy pages, Admin-approved account deletion, complete `/admin` Control Room (7-tab unified order pipeline, manual orders, OOS refunds, dispute queue, 7-job automation panel, campaign builder, GSTR-1/ITR-4 export panel), mobile `/delivery` shift & Photo POD portal, multi-wave hub COD settlement, standalone Cron Worker, local Docker dev environment, and typed stubbed Payment Gateway and WhatsApp adapters. |
| **`[V1-LAUNCH: Phase 5]`** | Wire live Payment Gateway (HMAC webhooks, embedded/GET checkout, Debit-First Manual PG Dashboard Refund SOP) and live WhatsApp Business API (synchronous Login OTPs, transactional outbox alerts, template campaigns, multi-turn WhatsApp One-Time Ordering bot); enable Customer Callback & Grievance Tracking modal (`GRV-{YY}{M}{NNN}`); upgrade to Cloudflare Workers Paid ($5/month) and 3 Cloudflare R2 buckets; enable Cloudflare Turnstile Free and WAF burst rule; pass full staging encrypted backup restore drill and all automated security/concurrency/load/E2E suites; complete offline statutory filings. |
| **`[POST-LAUNCH]`** | Upgrade to Supabase Pro ($25/month) at 70% DB (350 MB) or POD Storage (700 MB) usage; automated daily PG-payout vs. ledger mismatch email once volume exceeds 100 orders/day; V2 taxable groceries after CA confirmation on mixed-rate GST composite supply; multi-hub routing. |

### `PRD-005` — Explicitly Accepted V1 Operational Trade-Offs `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

1. **WhatsApp Native GPS Pin-Only Ordering (Gate Call for Flat Number) `[V1-LAUNCH: Phase 5]`:** Customers ordering via the WhatsApp One-Time bot share a native WhatsApp GPS location pin without typing flat/door text; the delivery partner calls the customer at the apartment gate for flat handover details.
2. **No Automated WhatsApp Alerts on COD Status Changes `[V1-CORE: Phases 1–4]`:** The system does not dispatch automated customer WhatsApp notifications when COD payment/delivery statuses change; cash accountability is governed by Photo Proof of Delivery (POD), hub per-shift COD settlement, and callback resolution.
3. **30-Day Automatic POD Photo Purge `[V1-CORE: Phases 1–4]`:** Private POD photos are automatically deleted from storage 30 days after delivery or dispute resolution (skipping open disputed orders) to minimize long-term storage growth and retain personal doorstep imagery no longer than operationally needed.
4. **Reversible AES-256-GCM Encrypted Staff/Rider PINs `[V1-CORE: Phases 1–4]`:** Staff and delivery partner 6-digit login PINs are stored with versioned, AAD-bound AES-256-GCM reversible encryption (instead of one-way hashes) so the `SUPER_ADMIN` can individually reveal (with mandatory audit logging) and edit PINs anytime for a small non-technical delivery team.

### `PRD-006` — Statutory Deadlines & Offline Pre-Launch Operational Gates `[V1-LAUNCH: Phase 5]`

The system is architected to comply with official statutory deadlines including **1 January 2027** (Consumer Protection E-Commerce Amendment Rules, 2026) and **13 May 2027** (DPDP Rules, 2025 Phase III). Before opening public orders in Phase 5, the business owner must complete the following offline operational gates:

1. Upgrade the existing FSSAI Basic Retailer registration on **FoSCoS** to include **E-Commerce** and **Repacker** Kinds of Business (KoBs) and enter the 14-digit FSSAI number in Admin Store Legal Settings.
2. Obtain **Telangana Legal Metrology Packer Registration** (Rule 27) and print compliant Rule 6 statutory declarations and Non-Veg symbols on all physical egg cartons.
3. Obtain or renew the **GHMC Trade License** for the Old Alwal / Kompally repacking and storage hub.
4. Capture authentic daylight smartphone photographs of actual Sahasra Group egg packs (zero stock or scraped imagery).
5. Register on **National Consumer Helpline (NCH)** convergence and complete the annual Dark Patterns Self-Audit declaration for display on the Grievance Redressal policy page.
6. Confirm Sole Proprietorship Rule 4(1)(a) disclosures with Indian legal counsel and confirm CGST Composite Supply treatment of bundled delivery fees inside exempt totals with a Chartered Accountant prior to the first GSTR-1 filing.

---

## 2. Scope, Target Users & Complete RBAC Permission Matrix

### `PRD-007` — Unified Four-Role User Model `[V1-CORE: Phases 1–4]`

All human accounts reside in the unified `users` table with an immutable-to-self `role` enum (`CUSTOMER`, `DELIVERY_PARTNER`, `OPERATIONS_STAFF`, `SUPER_ADMIN`):

* **`CUSTOMER`:** Apartment residents browsing the storefront, managing addresses, placing One-Time orders, running morning subscriptions, managing their closed-loop wallet, printing Bills of Supply, submitting callbacks/grievances, and requesting account deletion.
* **`DELIVERY_PARTNER`:** Field riders executing assigned delivery shifts via mobile `/delivery`, capturing Photo PODs, recording doorstep failures/disputes, and reconciling collected COD cash at the hub.
* **`OPERATIONS_STAFF`:** Hub operations assistants managing day-to-day order dispatch, rider assignments, COD-only phone orders, stock availability toggles, shift COD reconciliation, and Morning Shift Sheet exports—strictly barred from financial refunds, wallet mutations, staff PINs, and system configuration.
* **`SUPER_ADMIN`:** Sole Proprietor / System Owner holding exclusive authority over all financial overrides, refunds, disputes, staff credentials, automation schedules, pricing/catalog/zone/legal settings, GSTR-1 exports, and DPDP account deletion approvals.

### `PRD-008` — Complete Role-vs-Action RBAC Permission Matrix `[V1-CORE: Phases 1–4]`

| Functional Area / Action | `CUSTOMER` | `DELIVERY_PARTNER` | `OPERATIONS_STAFF` | `SUPER_ADMIN` |
| --- | --- | --- | --- | --- |
| Browse catalog, legal product accordion & 6 CMS policy pages | Allow (Public) | Allow (Public) | Allow (Public) | Allow (Public) |
| Manage own addresses, One-Time cart, checkout, subscriptions, ledger & wallet top-up | Allow (Own) | Deny | Deny | Deny (use Customer account) |
| Print Bill of Supply (`DELIVERED` orders only) | Allow (Own) | Deny | Allow (Any) | Allow (Any) |
| Submit Callback / Grievance (`[V1-LAUNCH: Phase 5]`) & Request/Cancel Account Deletion | Allow (Own) | Deny | Deny | Deny |
| View `/delivery` shift orders, mark `OUT_FOR_DELIVERY`, upload POD, mark `DELIVERED` / `FAILED` / `DISPUTED_HOLD` | Deny (Stealth 404) | Allow (Assigned today/active only) | Deny | Deny (use Admin tools) |
| View `/admin` 7-Tab Unified Order Pipeline, All Orders Search & SQL Packing Summary | Deny (Stealth 404) | Deny (Stealth 404) | Allow | Allow |
| Bulk assign riders & execute `OUT_FOR_DELIVERY` Force Reassign modal | Deny | Deny | Allow | Allow |
| Create `ADMIN_MANUAL` order with `COD` payment mode (standard delivery fee) | Deny | Deny | Allow | Allow |
| Create `ADMIN_MANUAL` order with `PAID_OFFLINE` mode OR `₹0` delivery fee override | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Toggle product variant stock availability flags (`one_time_in_stock`, `subscription_in_stock`) | Deny | Deny | Allow | Allow |
| Full Catalog CRUD (Parent/Variant create, prices, `batch_number`, photo upload, soft-archive + migrate) | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Execute Partial/Total Out-of-Stock (OOS) refunds & pre-dispatch order cancellations | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Resolve Customer-Fault `DISPUTED_HOLD` orders (`₹0` to `100%` deduction) | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Execute Admin Manual Wallet Credit / Debit & view full wallet audit trail | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Settle Hub Per-Shift COD cash (`RECONCILED` / `SHORTFALL`) | Deny | View own summary only | Allow | Allow |
| Download Morning Shift Sheet CSV (`eggscellent-ops-private` / Phase 1–4 on-demand CSV) | Deny | Deny | Allow | Allow |
| View 4-Line GST/ITR-4 Summary Card & download 14-column GSTR-1 CSV | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Edit Service Zones, Hub Pin, Delivery Slots, Fee Configs, CMS Policies & Store Legal Profiles | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Staff/Rider CRUD, customer `cod_blocked` toggle, dedicated audited PIN reveal & PIN edit | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| View/Toggle/Reschedule 7 Automation Jobs & trigger manual "Run Now" | Deny | Deny | **DENY** | **Allow (Exclusive)** |
| Create/Send Targeted Notification Campaigns & Approve DPDP Account Deletions | Deny | Deny | **DENY** | **Allow (Exclusive)** |

### `PRD-009` — Stealth Portal Isolation & Parallel-Render Guard `[V1-CORE: Phases 1–4]`

1. Requests to `/admin/*` or `/delivery/*` lacking a session cookie must return a true **HTTP `404` Not Found** directly from `middleware.ts` with zero redirect hints and zero database calls.
2. When a session cookie is present, both the portal layout (`layout.tsx`) **and** every child Server Component page (`page.tsx`) must call a request-memoized (`React.cache()`) `requireRole(allowedRoles)` helper at the top of execution, calling `notFound()` (HTTP `404`) if the role is unauthorized—preventing App Router parallel page queries from executing before the layout rejects an unauthorized user.
3. Every `/api/admin/*` and `/api/delivery/*` Route Handler must independently invoke `requireRole(allowedRoles)` on line 1, returning `401` if unauthenticated or `403` if authenticated with an insufficient role.

### `PRD-010` — Sole Super Admin Self-Lockout Protection & Bootstrap `[V1-CORE: Phases 1–4]`

The staff management API must reject (`409`) any request where `actor_user_id` equals `target_user_id` for deactivation or role demotion, and must reject any mutation that would leave zero active `SUPER_ADMIN` accounts in `users`. The repository must include a one-time CLI bootstrap script to seed the initial `SUPER_ADMIN` account (with encrypted 6-digit PIN) on fresh environments.

### `PRD-011` — Immediate 0-Second Session Revocation Authority `[V1-CORE: Phases 1–4]`

Whenever `SUPER_ADMIN` edits a staff/rider PIN, changes a user's `role`, sets `is_active = false`, or approves a customer's account deletion, the backend must atomically revoke all active `user_sessions` and all unconsumed `pin_gate_challenges` for that `user_id` within the same database transaction, terminating access in 0 seconds.

### `PRD-012` — Time-Bounded Delivery Partner PII Access `[V1-CORE: Phases 1–4]`

`DELIVERY_PARTNER` API endpoints must restrict order visibility strictly to shifts where `assigned_partner_id = session.userId` AND (`delivery_date = today_ist` OR `status IN ('ASSIGNED', 'OUT_FOR_DELIVERY')`). Customer phone numbers and flat/street address fields must be returned **only** for active (`ASSIGNED` or `OUT_FOR_DELIVERY`) orders. Once an order on today's shift transitions to `DELIVERED`, `FAILED_UNDELIVERED`, or `DISPUTED_HOLD`, the API must strip customer phone and flat address fields while retaining `order_number`, `status`, `payment_mode`, and `total_amount_paise` so the rider can verify their hub COD tally.

---

## 3. Complete Functional Requirements by Module

### 3.1 Public Storefront, Catalog & Mandatory Legal Metrology / FSSAI Accordion

#### `PRD-013` — Public Storefront & Edge-Cached Catalog `[V1-CORE: Phases 1–4]`

* Public pages (`/`, `/products/{slug}`, `/policies/{slug}`) must render 100% session-independent HTML (no user PII, wallet balance, or personalized state embedded in SSR HTML). Logged-in customer context (name, cart badge sync, unread notification count) loads client-side via `GET /api/me` (`Cache-Control: private, no-store`).
* `GET /api/catalog` returns active, non-archived `parent_products` and their active, non-archived `product_variants`, sorted by `sort_order`, optionally filtered by `category`. Output DTOs must strictly strip Admin-only fields (`batch_number`, `compliance_notes`).
* Product images must load from verified uploaded WebP media (Supabase Storage in Dev; Cloudflare R2 custom domain `media.eggscellent.in` at Launch).

#### `PRD-014` — Product Variants, Dual Pricing & Independent Availability Toggles `[V1-CORE: Phases 1–4]`

* Each `parent_product` owns one or more `product_variants` (e.g., `6 Pack`, `12 Pack`, `30 Tray`) displaying: `label`, `net_quantity`, `mrp_paise`, `one_time_price_paise`, and `subscription_price_paise` (formatted in INR).
* Each variant independently controls purchase modes (`allow_one_time`, `allow_subscription`) and availability (`one_time_in_stock`, `subscription_in_stock`, plus optional integer `one_time_stock_count`).
* A variant marked out of stock for One-Time (`one_time_in_stock = false` OR `one_time_stock_count = 0`) disables the "Add to Cart" button while still allowing "Subscribe" if `allow_subscription = true` and `subscription_in_stock = true` (and vice versa).
* **Everyday Pricing Display (No Promotional Badges):** Product cards and detail pages display the statutory **MRP** alongside the everyday **Selling Price** (`one_time_price_paise` / `subscription_price_paise`) **without** "Sale", "Discount", or "% Off" promotional badges in V1—avoiding the 1 January 2027 30-day prior-price history disclosure requirement.

#### `PRD-015` — Mandatory Legal Metrology & FSSAI Product Accordion `[V1-CORE: Phases 1–4]`

Every Product Detail Page (`/products/{slug}`) must render an accessible, expandable **"Product Specifications & Statutory Declarations"** accordion displaying live data from `parent_products`, the selected `product_variant`, and the active `store_legal_profiles` / `cms_and_settings`:

1. **Food Type Symbol:** Standard Indian brown-dot-in-brown-square **Non-Veg symbol** (`food_type_symbol = 'NON_VEG'`, or Veg symbol for future V2 items).
2. **Maximum Retail Price (MRP):** Inclusive of all taxes (`mrp_paise` formatted in INR).
3. **Net Quantity:** Exact pack count (`product_variants.net_quantity`, e.g., `12 Units`).
4. **Shelf Life / Best Before:** `parent_products.shelf_life_text`.
5. **Storage Instructions:** `parent_products.storage_instructions`.
6. **Packed & Marketed By (Packer Name & Address):** `parent_products.packer_details` + active store address.
7. **Country of Origin:** `parent_products.country_of_origin` (default `India`).
8. **Consumer Care Details:** Store customer care phone, email, and Grievance Officer link from `cms_and_settings`.
9. **FSSAI License Number:** 14-digit FSSAI number from the active `store_legal_profiles` row (also rendered in the site footer and every printed Bill of Supply).

#### `PRD-016` — Factual Catalog Copy Only `[V1-CORE: Phases 1–4]`

Storefront copy and product descriptions must contain strictly factual attributes (pack count, egg type, grading/handling notes). The catalog UI and seed data must exclude uncertified health or regulatory claims (`Organic`, `Antibiotic-Free`, `Hormone-Free`, `Omega-3 Enriched`) unless backed by verified certification tracked in Admin `compliance_notes`. Storefront pricing UI must likewise avoid "Sale" or "% Off" discount badges, presenting MRP and everyday selling prices neutrally (`PRD-014`).

---

### 3.2 Customer Address Book & Client-Side MapLibre Geo-Fence Picker

#### `PRD-017` — Customer Address Book CRUD `[V1-CORE: Phases 1–4]`

* Authenticated `CUSTOMER` users can create, view, edit, set default, and soft-delete (`is_deleted = true`) up to **5 active addresses** (`POST /api/addresses`, `PATCH /api/addresses/{id}`, `DELETE /api/addresses/{id}`).
* Required fields: `tag` (e.g., `Home`, `Parents`, `Office`), `recipient_name`, `flat_floor`, `building_street`, `pincode` (6-digit Indian pincode), `lat`, `lng`. Optional: `landmark`.
* Exactly one active address per customer may have `is_default = true` (enforced via partial unique index).
* Soft-deleting an address never deletes or mutates historical `orders.address_snapshot` records.

#### `PRD-018` — Client-Side MapLibre GL JS Pin Picker & Tile Resilience `[V1-CORE: Phases 1–4]`

* The address form loads **MapLibre GL JS** strictly on the client (`ssr: false`) using **OpenFreeMap** vector tiles as primary source.
* If OpenFreeMap tiles fail to load within 4 seconds or error out, the map must automatically fail over to **OSM / CARTO raster tiles**.
* A prominent **"Use My Current GPS Location"** button reads browser geolocation and centers the pin so map tile outages never block address creation or checkout.

#### `PRD-019` — Server-Side Geo-Fence Validation & Hub Distance Calculation `[V1-CORE: Phases 1–4]`

* On every address create/update, the Cloudflare Worker runs modular `@turf/boolean-point-in-polygon` against all active `service_zones` polygons and computes `distance_km` from the matching zone's `(hub_lat, hub_lng)` using `@turf/distance`.
* If `(lat, lng)` falls outside all active `service_zones`, the API rejects the save with **`422 OUT_OF_SERVICE_AREA`** and displays a clear service-area notice (Alwal / Kompally coverage).
* On valid save, the server persists `is_serviceable = true`, `service_zone_id`, and `distance_km`.

---

### 3.3 One-Time Cart, Authoritative Server Quote & Checkout

#### `PRD-020` — Client Cart & Authoritative Server Quote (`POST /api/cart/quote`) `[V1-CORE: Phases 1–4]`

* Browser `localStorage` persists selected `{ variant_id, quantity }` line items for fast storefront UX.
* Before rendering checkout totals (and whenever address, date, slot, or quantities change), the client calls `POST /api/cart/quote` with `{ items, address_id, slot_id, delivery_date }`.
* The server invokes the single Postgres pricing RPC (`rpc_calculate_order_quote`) and returns authoritative `items[]` (with live `one_time_price_paise`), `subtotal_paise`, `delivery_fee_paise`, MOV waiver indicator, Express modifier breakdown, tax/exempt breakdown, and `total_amount_paise`.

#### `PRD-021` — One-Time Checkout (`POST /api/checkout/one-time`) `[V1-CORE: Phases 1–4]`

* Customer selects a serviceable saved address, a delivery date (`today_ist` through `today_ist + 7`), an active `ONE_TIME` slot (Standard or Express), and a payment mode (`WALLET`, `COD`, or `ONLINE_PG`).
* Checkout submits `{ items, address_id, slot_id, delivery_date, handover_mode, payment_mode, expected_total_paise, idempotency_key }`.
* If `expected_total_paise` differs from live server-computed `total_amount_paise`, checkout aborts with **`409 PRICE_CHANGED`** returning the refreshed quote so the customer explicitly re-confirms.
* For `ONLINE_PG`, checkout returns the gateway checkout payload (stubbed modal in Phases 1–4; live embedded JS / `GET` status page in Phase 5).

#### `PRD-022` — Upfront Doorstep-Rejection Deduction Disclosure `[V1-CORE: Phases 1–4]`

Directly above the final "Place Order" / "Start Subscription" action, checkout must display a clear, plain-language notice explaining the perishable doorstep rejection rule: company-fault failures receive a 100% refund, whereas customer-fault doorstep rejections (wrong address, unreachable after dispatch, or unjustified refusal) are placed in Disputed Hold and may incur up to a 100% deduction reviewed by Admin.

---

### 3.4 Direct Subscriptions, Interactive Calendar Ledger, Pause/Resume/Cancel & Orphaned Add-On Modal

#### `PRD-023` — Direct Subscribe (`POST /api/subscriptions`) `[V1-CORE: Phases 1–4]`

* Customers initiate a subscription directly from a product page for any variant with `allow_subscription = true` and `subscription_in_stock = true`.
* Required selections: `variant_id`, `frequency` (`DAILY`, `ALTERNATE_DAYS`, or `CUSTOM_WEEKDAYS` with a non-empty `weekdays_mask` array `0..6` where `0 = Sun`), `quantity` (integer `1` to `50`), `handover_mode` (`DOORSTEP_DROP` or `HAND_TO_HAND`), `start_date`, and a serviceable delivery address (setting or matching `users.subscription_address_id`).
* Maximum 1 active or paused subscription per `(user_id, parent_product_id)`; duplicate attempts return **`409 DUPLICATE_SUBSCRIPTION`** with a prompt to edit the existing plan.

#### `PRD-024` — Interactive Subscription Calendar Ledger (`PUT /api/subscriptions/ledger`) `[V1-CORE: Phases 1–4]`

* Displays a scrolling date-by-date calendar (`D+1` onward) projecting all active subscriptions and any per-date overrides alongside estimated morning totals and current wallet balance.
* Displays the live cutoff countdown/label read directly from `automation_schedules.run_time_ist` (default `10:00 PM IST`).
* For any unlocked date (`D+2` and later, or `D+1` prior to cutoff), the customer can:
1. **`SKIP`** a scheduled subscription item for that date (`quantity = 0`).
2. **`QTY_CHANGE`** an existing scheduled subscription item for that date (`+` / `-`, `quantity` from `1` to `50`).
3. **`ONE_TIME_ADDON`** to add an extra pack of another variant to that date's consolidated `6:00–8:00 AM` morning batch.


* **Same-Variant Add-On UI & Backend Guard:** The Calendar UI **"Add-On"** picker must hide any `variant_id` already scheduled on that `delivery_date` (whether active or skipped) so the customer uses `+` / `-` (`QTY_CHANGE`) on the existing day-card item. The backend RPC must reject any `ONE_TIME_ADDON` request whose `variant_id` is already scheduled via an active subscription on that `delivery_date`.

#### `PRD-025` — Pause, Resume, Cancel & Mandatory Orphaned Add-On Modal (`PATCH /api/subscriptions/{id}`) `[V1-CORE: Phases 1–4]`

* Customers can `PAUSE`, `RESUME`, or `CANCEL` any subscription (`CANCELLED` is terminal).
* On `PAUSE` or `CANCEL`, unmaterialized `SKIP` and `QTY_CHANGE` overrides belonging to that subscription are automatically deleted.
* **Orphaned Add-On Modal Trigger:** If pausing or cancelling a subscription reduces the customer's remaining `ACTIVE` subscriptions to **zero** AND unmaterialized future `ONE_TIME_ADDON` overrides exist, the UI must present a mandatory confirmation modal requiring an explicit `orphan_addon_action`:
* **`CANCEL`:** Cancel/delete all unmaterialized future morning add-ons.
* **`KEEP_ONE_TIME`:** Keep those future morning add-ons with their item `pricing_tier` updated to `ONE_TIME` (re-priced to `one_time_price_paise`), while explicitly informing the customer that delivery fees remain governed by **Subscription Delivery Fee** rules.



#### `PRD-026` — Canonical Subscription Address Update (`PUT /api/subscriptions/address`) `[V1-CORE: Phases 1–4]`

* Customers with active/paused subscriptions can switch their single morning delivery flat (`users.subscription_address_id`) to any other serviceable saved address via an atomic RPC.
* The updated address applies immediately to all future unmaterialized morning deliveries without altering already-materialized orders.

#### `PRD-027` — Subscriber Wallet Sufficiency Preview `[V1-CORE: Phases 1–4]`

The Subscriptions and Calendar pages display a live summary comparing `wallets.available_balance_paise` against the next scheduled morning delivery total, surfacing an inline Type 1 low-balance warning banner whenever available balance falls at or below the configurable soft threshold (default `₹150`) or below tomorrow's projected batch total.

---

### 3.5 Closed-Loop Prepaid Wallet & Top-Ups

#### `PRD-028` — Closed-Loop Wallet Dashboard & Double-Entry Ledger `[V1-CORE: Phases 1–4]`

* Displays `available_balance_paise` (spendable funds) and `locked_balance_paise` (funds held in escrow for confirmed/dispatched/disputed wallet orders).
* Displays a paginated chronological list of `wallet_transactions` showing date/time (IST), transaction type (`TOPUP`, `LOCK`, `RELEASE`, `SETTLE_DEBIT`, `REFUND_CREDIT`, `DISPUTE_DEDUCT`, `ADMIN_CREDIT`, `ADMIN_DEBIT`), amount, post-transaction available/locked balances, reason, and linked `order_number` (if applicable).

#### `PRD-029` — Wallet Top-Up Initiation (`POST /api/wallet/topup`) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* Accepts `{ amount_paise, idempotency_key }`, validates `amount_paise` is positive and within `available_balance_paise + locked_balance_paise + SUM(PENDING wallet_topups) + amount_paise <= global_max_wallet_balance` (returning `422 CAP_EXCEEDED` if exceeded).
* Inserts a `PENDING` record in `wallet_topups` (15-minute `expires_at`), creates a gateway payment order with metadata `purpose = 'WALLET_TOPUP'` and `ref_id = wallet_topups.id`, and returns the checkout payload (stubbed instant confirm in Phases 1–4; live PG webhook in Phase 5).

#### `PRD-030` — Closed-Loop Prepaid Wallet Restrictions `[V1-CORE: Phases 1–4]`

Wallet funds are strictly restricted to purchasing Sahasra Group's own egg inventory on `eggscellent-web`. No UI or API endpoint may permit peer-to-peer wallet transfers, third-party merchant spending, or self-serve cash withdrawals. Any approved customer exit/relocation balance settlement or PG failure source refund is executed strictly by `SUPER_ADMIN` via Admin Manual Wallet Debit + external refund/settlement.

---

### 3.6 Customer Auth, Consents, Bills of Supply, Notifications, CMS Policies, Account Deletion & Grievances

#### `PRD-031` — Unified Customer Mobile OTP Authentication `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* Single entry point for login and first-time registration via canonicalized 10-digit Indian mobile number (`+91[6-9]\d{9}`).
* `POST /api/auth/otp/request` requires a verified Cloudflare Turnstile token, sends a 6-digit OTP synchronously via WhatsApp Business API (or returns `dev_otp` in a dev-only banner strictly when `APP_ENV === 'development'`), and returns an identical `200 OK { challenge_id }` regardless of whether the phone is new, existing, staff, or deactivated.
* `POST /api/auth/otp/verify` atomically validates the OTP (max 3 attempts, 5-minute TTL), upserts `users` + `wallets` for new customers, checks `phone_restriction_hashes` to auto-apply `cod_blocked = true` if previously blocked, creates a `user_sessions` row, and sets the session cookie.

#### `PRD-032` — Unbundled Onboarding & Profile Consents `[V1-CORE: Phases 1–4]`
* Directly above the onboarding consent checkboxes (independent of the full Privacy Policy link), the UI renders a short standalone plain-language notice itemizing: (a) the exact personal data collected (mobile number, name, delivery address and GPS pin, order and wallet records), (b) the specified purposes and services enabled (egg order fulfillment, morning subscriptions, billing), and (c) direct links/means to withdraw marketing consent, submit grievances or account deletion requests, and file a complaint with the Data Protection Board of India.
* On first-time onboarding/checkout (whenever `users.terms_accepted_at IS NULL`), the UI renders two strictly separate, unbundled checkboxes:
  1. **Mandatory Checkbox:** `I agree to the Terms & Conditions and Privacy Policy` (must be checked to complete first order or subscription; persists `terms_accepted_at` and `policy_version_accepted`).
  2. **Optional Checkbox (Placed Directly Below):** `Receive promotional offers & updates on WhatsApp` — starts **unchecked by default (`false`)** and never blocks ordering.
* Customers can toggle `marketing_whatsapp_opt_in` ON or OFF anytime inside Profile; every state change writes an immutable audit row to `security_audit_logs`.

#### `PRD-033` — Order History & On-Demand Printable HTML Bill of Supply `[V1-CORE: Phases 1–4]`

* Customers view paginated order history with live status badges, itemized line totals, delivery slot, handover mode, and (for delivered orders) a 5-minute signed URL preview of their Photo POD.
* For orders in `DELIVERED` status with a non-null `invoice_number`, a **"Print / Save Bill of Supply"** button opens `/orders/{id}/bill` (backed by `GET /api/orders/{id}/bill`), rendering an A4/thermal `@media print` HTML Bill of Supply (0 bytes stored on server) displaying:
* Frozen legal header from `orders.store_legal_profile_id` (`Eggscellent (A unit of Sahasra Group)`, GSTIN, 14-digit FSSAI No., Hub Address, State `Telangana`, State Code `36`).
* `invoice_number` (`EG/{FY}/{NNNNN}`), `order_number` (`EG-{YY}{M}{XXXX}`), delivery date (IST), Place of Supply (`36-Telangana`), customer name & address snapshot, payment mode.
* Item table showing `product_name_snapshot`, `variant_label_snapshot`, `hsn_code_snapshot` (`0407`), `mrp_paise_snapshot`, `unit_price_paise`, net delivered quantity (`quantity - oos_refunded_qty`, omitting lines where net quantity is `0`), exempt/taxable amounts, `delivery_fee_paise`, and `total_amount_paise`.


* Calling `GET /api/orders/{id}/bill` before `DELIVERED` or when `invoice_number IS NULL` must return **`409 BILL_NOT_AVAILABLE`**.

#### `PRD-034` — In-App Notification Center `[V1-CORE: Phases 1–4]`

Nav-bar bell icon displaying unread count badge and dropdown/drawer reading `user_notifications` (sorted newest-first, mark single/all read) for Type 2 low-balance alerts, morning cutoff skips, 3-skip auto-pauses, OOS refunds, zone unserviceability alerts, late PG payment wallet credits, and targeted Admin broadcasts.

#### `PRD-035` — Six CMS-Editable Legal Policy Pages `[V1-CORE: Phases 1–4]`

Public, footer-linked routes under `/policies/{slug}` backed by `cms_and_settings` and rendered as sanitized Markdown (no raw HTML):

1. **`/policies/privacy`** — Privacy Policy (Data Fiduciary identity, exact PII collected, Mumbai `ap-south-1` hosting, essential-only auth cookies, 30-day POD deletion, 6-year GST retention, Admin-approved account deletion workflow, Grievance contact).
2. **`/policies/terms`** — Terms & Conditions (18+ eligibility, Sahasra Group own-inventory terms, Alwal/Kompally geo-fenced delivery area, live market price updates for future deliveries, intellectual property).
3. **`/policies/shipping`** — Shipping & Delivery Policy (`6:00–8:00 AM` morning slot, One-Time Standard/Express slots, dynamic IST cutoff lock, `DOORSTEP_DROP` vs. `HAND_TO_HAND`, mandatory Photo POD).
4. **`/policies/refund-policy`** — Cancellation, Refund & Doorstep Rejection Policy (cutoff lock, partial vs. total OOS refund rules, instant wallet refund vs. 5–7 working day PG source refund option, upfront customer-fault doorstep rejection deduction terms).
5. **`/policies/wallet-subscriptions`** — Subscription & Closed-Loop Wallet Policy (auto-debit at cutoff, All-or-Nothing skip, 3-consecutive-skip auto-pause, non-withdrawable closed-loop store credit rules, relocation/closure settlement).
6. **`/policies/grievance`** — Grievance Redressal & Statutory Disclosures (Sahasra Group legal name, physical address, GSTIN, 14-digit FSSAI No., Customer Care phone/email, Grievance Officer name/contact, `GRV-` 48-hour acknowledgment & 30-day resolution SLA, NCH convergence note, Annual Dark Patterns Self-Audit Certificate).

#### `PRD-036` — Self-Serve DPDP Account Deletion Request & Reversal `[V1-CORE: Phases 1–4]`

* Inside Customer Profile, `CUSTOMER` accounts can invoke `POST /api/account/delete-request` (`{ confirm: true }`).
* Blocked (`409`) if the customer has any order in `PENDING_PAYMENT`, `CONFIRMED`, `ASSIGNED`, `OUT_FOR_DELIVERY`, or `DISPUTED_HOLD`, any `PENDING` `wallet_topups` row, any `OPEN` grievance, or `wallets.available_balance_paise + locked_balance_paise` greater than `0`.
* On acceptance, sets `users.deletion_requested_at = NOW()`, freezes new checkouts, subscription creations, and wallet top-ups, and notifies the customer that the request is pending Super Admin review.
* While pending (`deletion_requested_at IS NOT NULL AND anonymized_at IS NULL`), the customer can cancel their request via `DELETE /api/account/delete-request`, clearing `deletion_requested_at` and lifting the account freeze.

#### `PRD-037` — Customer Callback & Grievance Tracking Modal `[V1-LAUNCH: Phase 5]`

* Accessible from Help/Footer and Order Detail pages (`POST /api/grievances`, protected by Cloudflare Turnstile Free, capped at max 3 `OPEN` grievances per user and 5 submissions/hour).
* Captures optional `order_id`, `issue_category`, and `customer_note`.
* Automatically assigns a unique reference ID GRV-{YY}{M}{NNN} (IST 2-digit year, A–L month letter, and a zero-padded numeric suffix drawn from a dedicated PostgreSQL sequence grievance_ref_seq to prevent concurrent insert collisions), stores an immutable recorded_copy_snapshot JSONB record of the submitted complaint, sets acknowledged_at = NOW() (48-hour SLA met immediately), and displays a customer-facing list showing OPEN / RESOLVED status and Admin resolution_note (30-day resolution SLA).

#### `PRD-038` — Essential-Only Cookies (Zero Cookie Banner) `[V1-CORE: Phases 1–4]`

The storefront sets strictly essential `HttpOnly` authentication cookies only—zero analytics cookies, advertising pixels, or third-party trackers—eliminating the requirement for an intrusive cookie consent banner.

---

### 3.7 Admin Control Room (`/admin`)

#### `PRD-039` — Unified Order Pipeline: 7 Operational Tabs & All Orders Search `[V1-CORE: Phases 1–4]`

All order sources (`WEB`, `SUBSCRIPTION_CRON`, `WHATSAPP`, `ADMIN_MANUAL`) flow through the single `orders` table and unified 9-status pipeline. `/admin/orders` renders **7 Operational Tabs** plus an **All Orders** search view, with multi-filters (`source`, `order_type`, `delivery_date`, `slot_id`, `payment_mode`, `assigned_partner_id`, phone/order_number search) and cursor/limit pagination (default 25, max 100 rows/page):

1. **Unassigned** (`status = 'CONFIRMED'`)
2. **Assigned** (`status = 'ASSIGNED'`)
3. **Out for Delivery** (`status = 'OUT_FOR_DELIVERY'`)
4. **Disputed Hold** (`status = 'DISPUTED_HOLD'`)
5. **Delivered** (`status = 'DELIVERED'`)
6. **Pending Payment** (`status = 'PENDING_PAYMENT'`)
7. **Cancelled & Failed** (`status IN ('CANCELLED', 'FAILED_UNDELIVERED', 'EXPIRED')`)

* **All Orders Search View:** Cross-status search by `order_number`, `invoice_number`, customer phone, or date range.

#### `PRD-040` — SQL Packing Summary, Bulk Assignment & Force Reassign Modal `[V1-CORE: Phases 1–4]`

* **SQL Packing Summary:** Aggregates total packs required per `variant_id` (and parent product `batch_number`) for any selected `(delivery_date, slot_id)` directly in SQL (zero client-side row truncation).
* **Bulk Assign / Reassign:** Staff or Super Admin selects multiple orders and assigns an active `DELIVERY_PARTNER` (`role = 'DELIVERY_PARTNER' AND is_active = true`), automatically computing nearest-neighbor `route_sequence` from the zone's Hub Pin.
* **Force Reassign Modal (`OUT_FOR_DELIVERY`):** Reassigning an order already `OUT_FOR_DELIVERY` triggers an explicit confirmation modal passing `force_reassign: true` and `expected_version`. Conflict returns `409 STALE_ORDER_VERSION`; success increments `orders.version`, revokes the previous rider's access in 0 seconds, and writes to `security_audit_logs`.

#### `PRD-041` — Admin Manual Order Creation (`ADMIN_MANUAL`) `[V1-CORE: Phases 1–4]`

* Allows logging phone/walk-in orders directly into the unified `orders` pipeline (`rpc_admin_create_manual_order`).
* **Auto-Upsert Unregistered Callers:** If the canonical `+91` phone number does not yet exist in `users`, the RPC atomically creates `users` + `wallets` rows before creating the order.
* **Duplicate Date+Slot Alert:** Warns the operator in the UI if the customer already has an active order for the same `(delivery_date, slot_id)` to prevent accidental double-entry.
* **Role-Gated Modes:** `OPERATIONS_STAFF` may create `COD` orders with calculated delivery fees only. `SUPER_ADMIN` may create `COD` or `PAID_OFFLINE` orders and optionally apply a `₹0` delivery fee override. Direct customer wallet debit is strictly forbidden in manual orders.

#### `PRD-042` — Pre-Dispatch Cancellation & Partial/Total OOS Refund Tooling `[V1-CORE: Phases 1–4]`

* **Pre-Dispatch Cancellation (`rpc_admin_cancel_order`, `SUPER_ADMIN` only):** Cancels orders in `CONFIRMED` or `ASSIGNED` status with a mandatory `reason`, an optional `restore_stock` boolean (for One-Time stock), 4-mode payment branching, and audit logging.
* **Partial / Total Out-of-Stock Refunds (`rpc_admin_mark_order_oos`, `SUPER_ADMIN` only):** Allows marking specific item quantities as OOS prior to `DELIVERED`, executing 4-mode payment branching, auto-promoting to Total OOS (`CANCELLED`) when remaining net quantity hits `0`, recalculating order/tax totals, and never restoring `one_time_stock_count`.

#### `PRD-043` — Disputed Hold Resolution Queue & Manual Wallet Controls `[V1-CORE: Phases 1–4]`

* **Dispute Queue (`SUPER_ADMIN` only):** Lists all `DISPUTED_HOLD` orders with rider fault notes, GPS flag indicator, 5-minute signed POD photo link (if uploaded), and a deduction input (`₹0` up to post-OOS `orders.total_amount_paise`). Submitting executes `rpc_resolve_dispute` atomically.
* **Manual Wallet Adjustment (`SUPER_ADMIN` only):** Credits or debits a customer's `available_balance_paise` (`rpc_admin_adjust_wallet`) with mandatory `reason`, optional `external_ref` (PG/UPI ID), and `idempotency_key`. Displays a persistent red SOP warning banner for PG bank refunds: **"Execute Admin Manual Wallet Debit FIRST before triggering a Normal Refund in the Payment Gateway Dashboard."**

#### `PRD-044` — GST / ITR-4 Export Panel & Morning Shift Sheet Download `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

Inside `/admin/orders` Export Panel:

1. **4-Line On-Screen SQL Filing Summary Card (`SUPER_ADMIN` only):** Accepts a date range (up to 92 days for GST; supports a full Financial Year read-only query for ITR-4) and renders:
* **GSTR-1 Table 8 & GSTR-3B 3.1(c) (B2C Exempt):** Sum of `orders.exempt_total_paise` across delivered orders.
* **GSTR-1 Table 12 (B2C HSN `0407`):** Total delivered packs (`SUM(quantity - oos_refunded_qty)`) and total value.
* **GSTR-1 Table 13 (Documents Issued):** First `invoice_number` to last `invoice_number`, total issued count, and `0` cancelled.
* **ITR-4 Turnover Split (Digital vs. Cash):** Gross delivered total split by Digital (`WALLET` + `ONLINE_PG`) vs. Cash (`COD` + `PAID_OFFLINE`) with calculated cash percentage.


2. **14-Column GSTR-1 CSV Export (`GET /api/admin/orders/gstr1-export`, `SUPER_ADMIN` only):** Keyset-paginated (`<= 500` rows/page), CSV-formula-escaped download (max 92-day range) logged to `security_audit_logs`.
3. **Morning Shift Sheet Download (`GET /api/admin/orders/shift-sheet`, `SUPER_ADMIN` / `OPERATIONS_STAFF`):** Downloads the auto-exported `shift-sheets/{date}.csv` from private R2 bucket `eggscellent-ops-private` at Launch (with R2 Dashboard fallback if Supabase is down), and provides an on-demand SQL CSV/print export during Phases 1–4.

#### `PRD-045` — Admin Catalog, Pricing, Variant Migration & Photo Upload `[V1-CORE: Phases 1–4]`

* `SUPER_ADMIN` creates/edits `parent_products` (including Admin-only `batch_number` and `compliance_notes`) and `product_variants` (MRP, dual pricing, HSN, GST bps, `one_time_stock_count`, mode/stock toggles).
* Editing `subscription_price_paise` displays the count of active subscribers affected and offers a 1-click shortcut to open the Notification Campaign Builder pre-filtered to that SKU.
* Soft-archiving a variant (`is_archived = true`) with active/paused subscribers is blocked unless `SUPER_ADMIN` selects an active `migrate_to_variant_id` to atomically migrate all affected subscriptions.
* Product photo uploads proxy through the Worker (magic-byte verified, WebP `<= 150 KB` client-compressed, stored in Supabase Storage in Dev and R2 `eggscellent-products-public` via native R2 Binding at Launch).

#### `PRD-046` — Admin Geo-Fence Zones, Slots, Fees, CMS & Append-Only Legal Profiles `[V1-CORE: Phases 1–4]`

* **Service Zones:** MapLibre polygon drawing/GeoJSON editor + Hub Pin coordinates. Saving validates closed GeoJSON rings (`at least 4` vertices) and valid hub coordinates, synchronously re-evaluates all active customer addresses in keyset batches (`<= 500`) via `@turf/*`, updates `addresses.is_serviceable`, `service_zone_id`, and `distance_km`, and displays the count of active subscribers whose flat became unserviceable.
* **Delivery Slots & Fee Configs:** Manage the single active `MORNING_SUB` slot (`cutoff_time = NULL`) and One-Time Standard/Express slots, plus separate `SUBSCRIPTION` and `ONE_TIME` fee matrices (validating contiguous `slabs_json` from `0` ending with `max_km: null`).
* **CMS & Store Legal Profiles:** Edit homepage banners, wallet/COD settings (`cms_and_settings`), and the 6 Legal Policy Markdown documents. Updating store legal details (GSTIN, FSSAI No., trade name, address) inserts a **new append-only row** into `store_legal_profiles` so historical Bills of Supply remain immutable.

#### `PRD-047` — Admin Staff Management, Customer COD Block & Dedicated Audited PIN Reveal `[V1-CORE: Phases 1–4]`

* `SUPER_ADMIN` creates/edits `OPERATIONS_STAFF`, `DELIVERY_PARTNER`, and `SUPER_ADMIN` accounts, sets/updates 6-digit PINs (clearing any active 15-minute lockout and revoking existing sessions), toggles `is_active`, and toggles `users.cod_blocked` on customer accounts.
* `GET /api/admin/staff` strictly omits `pin_encrypted` and plaintext PINs. Viewing a staff member's PIN requires clicking **"Reveal PIN"**, which invokes `POST /api/admin/staff/{id}/reveal-pin` (`Cache-Control: no-store`) and writes a mandatory `STAFF_PIN_REVEALED` entry to `security_audit_logs`.

#### `PRD-048` — Super Admin 7-Job Automation Control Panel `[V1-CORE: Phases 1–4]`

`/admin -> Settings -> Automation & Schedules` renders live control cards for all **7 seeded jobs** in `automation_schedules`:

1. **`MORNING_CUTOFF`** (default `10:00 PM IST`) — Active toggle, IST time picker, manual **"Run Cutoff Now"** button with `target_delivery_date` selector (defaults to `D+1`; permits `Today` before `6:00 AM IST`).
2. **`PG_EXPIRY`** (default every `5 min`, `15 min` timeout) — Active toggle, expiry timeout minutes, manual "Run Now".
3. **`POD_CLEANUP`** (default `3:00 AM IST`, `30 days` retention) — Active toggle, IST run time, retention days, manual "Run Now".
4. **`WHATSAPP_OUTBOX`** (default every `2 min`) — Global pause/resume toggle (pausing retains messages safely in queue), manual "Run Now", dead-letter `FAILED` count badge.
5. **`SHIFT_SHEET_EXPORT`** (post-10 PM cutoff & `5:30 AM IST`) — Active toggle, morning overwrite IST time, manual "Run Now".
6. **`DB_HYGIENE_CLEANUP`** (default `3:30 AM IST`) — Active toggle, IST run time, current DB size badge, manual "Run Now".
7. **`CAMPAIGN_DISPATCHER`** (polls scheduled campaigns) — Active toggle, manual "Run Now".

* Every card displays `last_run_at`, `last_status` (`SUCCEEDED`, `FAILED`, `RUNNING`), `last_error`, and logs every configuration change or manual trigger to `security_audit_logs`. Manual "Run Now" invokes the Standalone Cron Worker strictly through a private Workers RPC Service Binding.

#### `PRD-049` — Targeted Notification Campaign Builder `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* `SUPER_ADMIN` creates campaigns targeting `IN_APP`, `WHATSAPP`, or `BOTH` channels; scheduled as `INSTANT`, `ONCE` (requiring `scheduled_date` + `run_time_ist`), or `RECURRING_DAILY` (`run_time_ist`, toggleable ON/OFF per campaign).
* Supports audience filters (all active customers, subscribers of a specific SKU/variant, low-balance subscribers, zone filters).
* WhatsApp campaigns select pre-approved Meta templates, automatically filter strictly to `marketing_whatsapp_opt_in = true` (for marketing category), display an **estimated INR cost preview** before confirmation, and fan out messages via a 100% SQL RPC into `user_notifications` and `notification_outbox`.

#### `PRD-050` — Admin Account Deletion Approval Queue & Grievance Desk `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Deletion Queue (`SUPER_ADMIN` only):** Lists customers with `deletion_requested_at IS NOT NULL AND anonymized_at IS NULL`, re-checks all blockers, and displays a mandatory **14-day PG refund / wallet debit warning banner** (*"Confirm no PG bank refund or manual debit occurred within the last 14 days before approving"*) prior to running `rpc_approve_account_deletion`.
* **Grievance Desk (`[V1-LAUNCH: Phase 5]`):** Lists `OPEN` and `RESOLVED` `GRV-` tickets with SLA age indicators and lets `SUPER_ADMIN` record `resolution_note` and mark `RESOLVED`.

---

### 3.8 Delivery Partner Portal (`/delivery`) & Multi-Wave Hub Shift COD Settlement

#### `PRD-051` — Mobile Shift View & Nearest-Neighbor Navigation `[V1-CORE: Phases 1–4]`

* Authenticated `DELIVERY_PARTNER` selects `(Today + Slot)` to view their assigned shift orders ordered by `route_sequence` (nearest-neighbor from Hub Pin).
* Each active order card renders customer name, flat/address, landmark, phone call button, handover badge (`DOORSTEP_DROP` / `HAND_TO_HAND`), itemized pack counts, COD collectible amount (or `PREPAID`), and a per-stop **"Navigate"** button opening direct Google Maps navigation to `address_snapshot (lat, lng)`.
* Optional multi-stop Google Maps route buttons chunk stops strictly into groups of **at most 9 waypoints** in `route_sequence` order so mobile Google Maps never drops stops past #9.

#### `PRD-052` — Shift Dispatch & Individual Photo POD Delivery Completion `[V1-CORE: Phases 1–4]`

* Riders may mark orders `ASSIGNED -> OUT_FOR_DELIVERY` in bulk (for the shift) or individually.
* Completing an order (`OUT_FOR_DELIVERY -> DELIVERED`) is strictly **individual per order** and requires:
1. Capturing a Photo POD (camera default via `capture="environment"`, gallery fallback), compressed client-side to `<= 300 KB` WebP/JPEG alongside a browser GPS read.
2. Uploading via Worker-proxied `POST /api/delivery/orders/{id}/pod` (verifies session, live `assigned_partner_id`, `OUT_FOR_DELIVERY` status, streaming 1 MB cap, and binary magic bytes; uploads to Private Supabase Storage `pod-photos/{date}/{order_id}` with magic-byte `Content-Type`; saves `pod_storage_path`, `pod_uploaded_at`, `pod_source`, and `pod_gps_distance_m` server-side).
3. Calling `POST /api/delivery/orders/{id}/complete` (`rpc_complete_order_delivery`), which reads `pod_storage_path` strictly from DB, verifies live `assigned_partner_id`, settles wallet escrow (or marks `PAID_COD`), upserts `invoice_counters` (`EG/{FY}/{NNNNN}`), and stamps `store_legal_profile_id` and `delivered_at`.



#### `PRD-053` — Doorstep Failure & Customer-Fault Dispute Logging `[V1-CORE: Phases 1–4]`

* If delivery fails at the doorstep, the rider selects either:
* **Company Fault** (e.g., damaged cartons, hub error) -> transitions immediately to `FAILED_UNDELIVERED` with automatic refund processing.
* **Customer Fault** (e.g., unreachable, refused handover, wrong flat) -> requires a mandatory `failure_reason` note (optional POD photo) -> transitions to `DISPUTED_HOLD` (for prepaid modes) or `FAILED_UNDELIVERED` with customer-fault note (for unpaid `COD`).



#### `PRD-054` — Multi-Wave Per-Shift Hub COD Settlement `[V1-CORE: Phases 1–4]`

* In `/admin/cod-shifts`, `OPERATIONS_STAFF` or `SUPER_ADMIN` selects `(Partner + Date + Slot)`.
* `rpc_settle_shift_cod` hard-blocks with **`409 OPEN_SHIFT_ORDERS`** if **any** order assigned to that `(partner, date, slot)` is still in `ASSIGNED` or `OUT_FOR_DELIVERY`.
* Once all shift orders are terminal, the UI displays the exact `SUM(total_amount_paise)` of unsettled `DELIVERED` `COD` orders (`cod_settlement_id IS NULL`).
* Operator enters cash collected, confirms **"Cash Collected / Done"** (`RECONCILED`) or logs **`SHORTFALL`** (mandatory `shortfall_note`), inserting a `shift_cod_settlements` record and stamping `orders.cod_settlement_id` on every settled order. If the rider takes a second wave of Express/Manual orders later in the same shift, a second settlement wave is permitted cleanly once the new wave closes.

---

### 3.9 Live Payment Gateway & WhatsApp One-Time Ordering `[V1-LAUNCH: Phase 5]`

#### `PRD-055` — Live Payment Gateway Integration (`IPaymentGateway`) `[V1-LAUNCH: Phase 5]`

* Replaces `StubPaymentGateway` with the selected Indian PG provider (Razorpay, Cashfree, or PhonePe PG) supporting One-Time `ONLINE_PG` orders, `wallet_topups`, and WhatsApp payment links.
* Uses embedded JS checkout or a `GET` return status page (preventing `SameSite=Lax` cookie drops on cross-site `POST` redirects).
* `POST /api/webhooks/pg` verifies raw-body HMAC-SHA256 signature, responds in under 5 seconds with zero synchronous external API calls, returns `200 OK` for valid non-captured events (`payment.failed`, `refund.processed`), validates `captured` status + `INR` currency + exact `amount_paise`, routes strictly via `purpose` (`ORDER` vs `WALLET_TOPUP`) and `ref_id`, and auto-credits late or duplicate captured payments to `wallets.available_balance_paise`.

#### `PRD-056` — Live WhatsApp Business API Messaging (`IMessagingProvider`) `[V1-LAUNCH: Phase 5]`

* Replaces `StubMessagingProvider` with Meta Cloud API Direct (recommended) or an approved BSP.
* Powers synchronous Login OTPs (never queued in outbox), queued transactional alerts (low-balance Type 2, cutoff skip, 3-skip auto-pause, OOS refunds, late PG credits, unserviceable zone notices), and opted-in Admin marketing template campaigns.

#### `PRD-057` — Multi-Turn WhatsApp One-Time Ordering Bot (`POST /api/webhooks/whatsapp`) `[V1-LAUNCH: Phase 5]`

* Handles inbound Meta webhooks (HMAC-SHA256 verified, 1 MB payload cap, 14-day `wamid` deduplication in `whatsapp_webhook_events`).
* Persists multi-turn chat state (`browse -> select packs -> share GPS pin -> confirm`) in `whatsapp_sessions` with a 30-minute expiry and nullable `whatsapp_bsuid` support (if a WhatsApp username webhook omits the phone number, the bot prompts the customer for their 10-digit mobile number before checkout).
* Validates the shared native GPS pin via @turf/* (WhatsApp Native GPS Pin-Only Ordering; rider calls customer at gate for flat number) and creates the order strictly through the same unified rpc_checkout_one_time RPC used by web checkout (enforcing cod_blocked, COD caps, PENDING_PAYMENT caps, stock locks, and pricing identically).

---

## 4. Core User Journeys & Explicit State Machines

### 4.1 Twelve End-to-End User Journeys

#### `PRD-058` — Journey 1: Customer Login, Registration & Unbundled Consent `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Customer enters mobile number -> completes Cloudflare Turnstile check -> `POST /api/auth/otp/request` canonicalizes to `+91[6-9]\d{9}`, invalidates prior unconsumed OTPs, sends synchronous 6-digit OTP -> customer submits OTP -> `POST /api/auth/otp/verify` (`rpc_verify_otp_challenge`) verifies hash, atomically upserts `users + wallets`, applies `cod_blocked` if matched in `phone_restriction_hashes`, mints `user_sessions` cookie -> first-time checkout/onboarding prompts separate mandatory Terms/Privacy checkbox and optional unchecked WhatsApp Promo checkbox directly below it.
* **Alternative / Failure Branches:** Wrong OTP increments `attempts` (burns challenge at 3); rate limits return `429`; deactivated account fails generically post-OTP (`"Unable to sign in. Contact support."`); WhatsApp OTP outage returns `503` without burning the user's 3-per-15-min quota (capped at hard 6-per-15-min Meta-5xx ceiling).

#### `PRD-059` — Journey 2: Browse, Address Geo-Fence & One-Time Checkout `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Browse edge-cached `/api/catalog` -> inspect Legal Metrology accordion -> add variants -> pin flat on MapLibre (`OpenFreeMap`, OSM fallback, GPS button) -> server validates zone & `distance_km` -> select delivery date (`today..today+7`) and One-Time slot -> `/api/cart/quote` displays authoritative total -> place order with `idempotency_key` -> `rpc_checkout_one_time` locks sorted variants + wallet, checks COD/PG caps, decrements `one_time_stock_count`, inserts order -> `WALLET`/`COD` confirms immediately; `ONLINE_PG` launches embedded JS checkout -> webhook confirms `CONFIRMED` + `PAID`.
* **Alternative / Failure Branches:** Out-of-zone pin rejected (`422`); price drift aborts (`409 PRICE_CHANGED`) with fresh quote; stock race aborts (`409 OUT_OF_STOCK`); PG `createOrder()` timeout leaves `pg_order_id = NULL`, cleanly re-initiated on idempotent retry; late PG webhook after 15-min expiry auto-credits Wallet.

#### `PRD-060` — Journey 3: Direct Subscribe & Interactive Calendar Ledger `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Tap Subscribe on product page -> pick pack, frequency, qty, handover, `start_date` -> `POST /api/subscriptions` enforces 1-per-parent and Single Canonical Subscription Address -> customer opens Calendar Ledger -> taps unlocked date to `SKIP`, `QTY_CHANGE`, or add `ONE_TIME_ADDON` (hiding already-scheduled variants from Add-On picker).
* **Alternative / Failure Branches:** Duplicate parent product returns `409 DUPLICATE_SUBSCRIPTION`; conflicting flat returns `409 SUBSCRIPTION_ADDRESS_MISMATCH`; post-cutoff `D+1` edit returns `423 CUTOFF_PASSED`; same-variant `ONE_TIME_ADDON` rejected by RPC.

#### `PRD-061` — Journey 4: Pause / Cancel Last Subscription With Orphaned Add-Ons `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Customer clicks Pause/Cancel -> backend detects remaining active subscriptions will drop to `0` while unmaterialized `ONE_TIME_ADDON` rows exist -> mandatory modal forces choice -> `CANCEL` deletes add-ons OR `KEEP_ONE_TIME` sets `pricing_tier = 'ONE_TIME'` (One-Time item price + Subscription delivery fee) -> atomic RPC updates status, deletes unmaterialized `SKIP`/`QTY_CHANGE` rows, and updates/removes add-ons.
* **Alternative / Failure Branches:** Pausing when another active subscription still exists skips the modal and preserves add-ons under `SUBSCRIPTION` pricing; resuming resets `start_date = effective_resume_date` (`>= D+2` post-cutoff) and `consecutive_skips = 0`.

#### `PRD-062` — Journey 5: Wallet Top-Up & Debit-First Manual PG Refund SOP `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Primary Flow:** Customer submits top-up -> `POST /api/wallet/topup` verifies balance + pending top-ups within `global_max_wallet_balance` -> inserts `wallet_topups` (`PENDING`) -> PG checkout -> webhook asserts `captured`, `INR`, exact paise -> credits `available_balance_paise` and marks top-up `COMPLETED`.
* **Bank Source Refund Branch:** Customer requests bank/UPI refund of an `ONLINE_PG` failure credit -> `SUPER_ADMIN` executes **Admin Manual Wallet Debit FIRST** -> then triggers zero-fee **Normal Refund** inside the PG Merchant Dashboard (5–7 working days).

#### `PRD-063` — Journey 6: Customer DPDP Account Deletion & Admin Approval `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Customer taps Request Account Deletion -> system validates zero blockers (no active/`PENDING_PAYMENT`/`DISPUTED_HOLD` orders, no `PENDING` top-ups, no `OPEN` grievances, ₹0 balance) -> sets `deletion_requested_at` & freezes new orders/top-ups -> `SUPER_ADMIN` reviews 14-day PG refund warning banner -> clicks Approve -> `rpc_approve_account_deletion` cancels all subscriptions, revokes sessions, scrubs PII across all tables while keeping GST `{city, pincode, state: "Telangana", state_code: "36"}` on orders, and saves `phone_restriction_hashes` if `cod_blocked`.
* **Alternative / Failure Branches:** Any open blocker returns `409` with exact reason; customer can cancel pending request via `DELETE /api/account/delete-request` before approval; late PG webhook after approval logs `ORPHANED_PAYMENT_DELETED_USER` + Critical Sentry alert.

#### `PRD-064` — Journey 7: Staff / Admin / Rider Unified Login + 2FA PIN Gate `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Staff enters phone -> OTP verifies -> system clears any prior cookie, creates 5-min single-use `pin_gate_challenges` (`__Host-eg_pin_gate`, `Path=/`), does NOT mint session yet -> staff enters 6-digit PIN -> `rpc_claim_pin_attempt` checks `is_active` and lockout, increments counter (locks 15m on attempt #5 while still returning ciphertext) -> Worker decrypts `v1:` AES-256-GCM (with `user_id` AAD) and constant-time compares -> `rpc_complete_pin_login` resets attempts/lock, stamps `consumed_at`, mints 4h/12h `__Host-eg_session` -> redirects to `/admin` or `/delivery`.
* **Alternative / Failure Branches:** 5 wrong PINs return `423` for 15 minutes (`SUPER_ADMIN` PIN edit clears lock immediately); inactive account fails inside `rpc_claim_pin_attempt`.

#### `PRD-065` — Journey 8: Nightly Morning Cutoff & Auto-Exported Shift Sheet `[V1-CORE: Phases 1–4]`

* **Primary Flow:** At `run_time_ist` (default `10:00 PM IST`), Standalone Cron Worker acquires 5-min lease on `automation_schedules` -> keyset-batches eligible users (`user_id > cursor`, 10 Free / 25 Paid per RPC) -> per-user advisory lock -> evaluates active subs + overrides, computes quote via `rpc_calculate_order_quote` -> if `available_balance_paise` covers batch, locks wallet and creates `CONFIRMED` order (`EG-{YY}{M}{XXXX}` with 5-try collision retry), marks overrides materialized, resets `consecutive_skips = 0`, checks Type 2 low-balance alert -> once all users finish, updates `last_completed_delivery_date` -> writes CSV-escaped `shift-sheets/{date}.csv` to `eggscellent-ops-private` (overwritten again at `5:30 AM IST`).
* **Alternative / Failure Branches:** Insufficient balance triggers All-or-Nothing Morning Batch Skip (`₹0` charged, `consecutive_skips += 1` idempotent per `last_skip_date`, auto-pauses at 3); all-OOS, all-`SKIP`, or unserviceable flat skips with `0` skip increment; overlapping Admin "Run Now" exits cleanly on active lease; partial crash resumes on next 2-minute tick.

#### `PRD-066` — Journey 9: Delivery Partner Shift Execution, Photo POD & Doorstep Failure `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Rider opens `/delivery` -> selects `(Today + Slot)` -> taps bulk/single `OUT_FOR_DELIVERY` -> uses per-stop `Navigate` -> captures Photo POD (camera default, gallery fallback, `<= 300 KB`) -> Worker verifies and uploads to `pod-photos/{date}/{order_id}` -> rider taps `DELIVERED` -> `rpc_complete_order_delivery` checks live assignment, settles wallet/COD, upserts `invoice_counters` (`EG/{FY}/{NNNNN}`), stamps `store_legal_profile_id` and `delivered_at`.
* **Alternative / Failure Branches:** Force-reassigned rider gets `403 ASSIGNMENT_REVOKED`; GPS `(0,0)` stores `NULL`; GPS greater than 250m sets review flag; Company Fault marks `FAILED_UNDELIVERED` with auto-refund; Customer Fault logs mandatory note -> `DISPUTED_HOLD` (prepaid) or `FAILED_UNDELIVERED` (unpaid COD).

#### `PRD-067` — Journey 10: Admin Order Ops, OOS, Force Reassign, Disputes & Shift COD `[V1-CORE: Phases 1–4]`

* **Primary Flow:** Staff/Admin filters 7 tabs -> checks SQL Packing Summary -> bulk assigns active riders -> if `OUT_FOR_DELIVERY`, confirms Force Reassign modal (`expected_version`) -> `SUPER_ADMIN` processes Partial/Total OOS, pre-dispatch cancel, or `DISPUTED_HOLD` resolution -> after all shift orders close, Staff/Admin reconciles exact COD sum in Shift COD panel (`RECONCILED` / `SHORTFALL`).
* **Alternative / Failure Branches:** Stale Admin tab returns `409 STALE_ORDER_VERSION`; attempting COD close with open shift orders returns `409 OPEN_SHIFT_ORDERS`; second wave of Express/Manual orders settles cleanly in a subsequent wave.

#### `PRD-068` — Journey 11: Super Admin Zone Edit, Automation Control & Campaigns `[V1-CORE: Phases 1–4]`

* **Primary Flow:** `SUPER_ADMIN` edits polygon/Hub Pin -> server validates GeoJSON rings -> synchronously re-evaluates all active addresses (keyset `<= 500`) -> reports newly unserviceable subscriber count. Toggles/reschedules any of 7 automation jobs or runs manually via private Service Binding. Builds targeted campaign -> reviews WhatsApp cost preview -> SQL fan-out into `user_notifications` / `notification_outbox` -> Cron Worker drains outbox honoring live opt-out status.
* **Alternative / Failure Branches:** Malformed GeoJSON polygon rejected (`400`); opted-out/anonymized users marked `SKIPPED_OPT_OUT`; stale `MARKETING` outbox rows over 10 min marked `FAILED` + Sentry alert.

#### `PRD-069` — Journey 12: Multi-Turn WhatsApp One-Time Ordering `[V1-LAUNCH: Phase 5]`

* **Primary Flow:** Customer texts WhatsApp number -> webhook verifies HMAC & `wamid` dedup -> 30-min `whatsapp_sessions` guides pack selection -> customer shares native GPS pin (or provides 10-digit phone if BSUID omits it) -> Worker validates pin via `@turf/*` -> calls unified `rpc_checkout_one_time` -> sends PG payment link or confirms COD.
* **Alternative / Failure Branches:** Duplicate Meta webhook retries ignored via 14-day `wamid`; out-of-zone pin returns polite service-area message; `cod_blocked` or COD cap exceeded offers PG payment link instead.

---

### 4.2 Explicit State-Transition Tables

#### `PRD-070` — Order Lifecycle State Machine (9 Statuses) `[V1-CORE: Phases 1–4]`

*(Terminal financially immutable states: **`DELIVERED`**, **`CANCELLED`**, **`FAILED_UNDELIVERED`**, and **`EXPIRED`** — except late-captured PG webhook wallet auto-credit on `EXPIRED`/`CANCELLED` which credits the wallet without reopening the order.)*

| From State | Trigger / Actor | Guard Conditions | To State | Atomic Side Effects |
| --- | --- | --- | --- | --- |
| `(New)` | `rpc_checkout_one_time` (`ONLINE_PG`) | Active items, stock OK, `is_serviceable = true`, open PG count at most 2 | `PENDING_PAYMENT` | Decrement `one_time_stock_count`, set `stock_deducted_at`, `expires_at = NOW() + 15m` |
| `(New)` | `rpc_checkout_one_time` (`WALLET` / `COD`), `MORNING_CUTOFF`, `ADMIN_MANUAL` | Stock/balance/COD caps valid; `ADMIN_MANUAL` mode permitted for actor role | `CONFIRMED` | Lock `locked_amount_paise` (if `WALLET`), decrement stock (if One-Time), assign `EG-{YY}{M}{XXXX}` |
| `PENDING_PAYMENT` | `rpc_confirm_pg_order` (PG Webhook) | Row locked `FOR UPDATE`, valid HMAC, `captured` + `INR` + exact paise | `CONFIRMED` | Set `payment_status = 'PAID'`, save `pg_payment_id` |
| `PENDING_PAYMENT` | `rpc_expire_pending_pg_orders` (`PG_EXPIRY`) | Row locked `FOR UPDATE`, `expires_at <= NOW()` | `EXPIRED` | Restore stock once (`stock_restored_at = NOW()`), set `payment_status = 'FAILED'` |
| `CONFIRMED` | Admin/Staff Assign (`rpc_assign_or_reassign_orders`) | Target is active `DELIVERY_PARTNER`, `version` matches | `ASSIGNED` | Set `assigned_partner_id`, `route_sequence`, increment `version` |
| `CONFIRMED` / `ASSIGNED` | `SUPER_ADMIN` Cancel (`rpc_admin_cancel_order`) OR Total OOS (`rpc_admin_mark_order_oos`) | Mandatory reason; not yet `OUT_FOR_DELIVERY` (for cancel) or `DELIVERED` (for OOS) | `CANCELLED` | 4-mode refund (100% + delivery fee), optional stock restore on cancel only (never on OOS), audit log |
| `ASSIGNED` | Rider Start Shift / Dispatch | Live `assigned_partner_id = caller` | `OUT_FOR_DELIVERY` | Increment `version` |
| `OUT_FOR_DELIVERY` | Admin/Staff Force Reassign | `force_reassign = true`, `expected_version` matches, active target partner | `ASSIGNED` | Swap `assigned_partner_id` (0s revocation), increment `version`, audit log |
| `OUT_FOR_DELIVERY` | Rider Complete (`rpc_complete_order_delivery`) | Live `assigned_partner_id = caller`, DB `pod_storage_path IS NOT NULL` | `DELIVERED` | Settle `locked_amount_paise` OR set `PAID_COD`, upsert `invoice_counters` (`EG/{FY}/{NNNNN}`), stamp `store_legal_profile_id` + `delivered_at` |
| `OUT_FOR_DELIVERY` | Rider Company Fault OR Unpaid `COD` Customer Fault | Live `assigned_partner_id = caller`, mandatory note for customer fault | `FAILED_UNDELIVERED` | Company fault: 4-mode auto-refund; unpaid `COD` customer fault: ₹0 financial change + fault note |
| `OUT_FOR_DELIVERY` | Rider Customer Fault (Prepaid: `WALLET` / `ONLINE_PG` / `PAID_OFFLINE`) | Live `assigned_partner_id = caller`, mandatory `failure_reason` note | `DISPUTED_HOLD` | Freeze prepaid funds (`payment_status = 'DISPUTED_HOLD'`); skip 30d POD purge while open |
| `DISPUTED_HOLD` | `SUPER_ADMIN` Resolve (`rpc_resolve_dispute`) | Row locked `FOR UPDATE`, deduction between `0` and post-OOS `total_amount_paise` | `FAILED_UNDELIVERED` | Execute 4-mode deduction/refund (`DISPUTE_RESOLVE_{order_id}`), stamp `dispute_resolved_at` + explicit `payment_status`, audit log |

#### `PRD-071` — Subscription Lifecycle State Machine `[V1-CORE: Phases 1–4]`

| From State | Trigger / Actor | Guard Conditions | To State | Atomic Side Effects |
| --- | --- | --- | --- | --- |
| `(New)` | Customer Direct Subscribe | No active/paused sub for same `parent_product_id`; valid `start_date` (`>= D+2` post-cutoff); matches `users.subscription_address_id` when active/paused subscriptions or unmaterialized morning add-ons exist | `ACTIVE` | Set or overwrite `users.subscription_address_id` when 0 active/paused subscriptions and 0 unmaterialized morning add-ons exist; `consecutive_skips = 0` |
| `ACTIVE` | Customer Pause OR 3rd Consecutive Insufficient-Balance Cutoff Skip | If last active sub with unmaterialized add-ons, require `orphan_addon_action` | `PAUSED` | Delete unmaterialized `SKIP`/`QTY_CHANGE` rows; apply add-on choice; queue auto-pause alert (if system-paused) |
| `PAUSED` | Customer Resume | Variant active & `subscription_in_stock = true`; `effective_resume_date >= D+2` post-cutoff | `ACTIVE` | Reset `start_date = effective_resume_date`, `consecutive_skips = 0` |
| `ACTIVE` / `PAUSED` | Customer Cancel OR Account Deletion Approval | If last active sub with unmaterialized add-ons (customer cancel), require `orphan_addon_action` | `CANCELLED` | Terminal state; delete unmaterialized `SKIP`/`QTY_CHANGE` rows; apply add-on choice; frees `(user_id, parent_product_id)` unique slot |

#### `PRD-072` — Wallet Top-Up State Machine (`wallet_topups`) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| From State | Trigger / Actor | Guard Conditions | To State | Atomic Side Effects |
| --- | --- | --- | --- | --- |
| `(New)` | Customer `POST /api/wallet/topup` | `amount_paise > 0`; `available + locked + pending_topups + amount <= global_max` | `PENDING` | Set `expires_at = NOW() + 15m`, unique `idempotency_key` |
| `PENDING` / `EXPIRED` | PG Webhook (`purpose = 'WALLET_TOPUP'`) | Valid HMAC, `captured`, `INR`, exact `amount_paise`, unique `pg_payment_id` | `COMPLETED` | Credit `wallets.available_balance_paise` + insert `TOPUP` `wallet_transactions` row (even if late after `EXPIRED`, unless user anonymized) |
| `PENDING` | `PG_EXPIRY` Cron | `expires_at <= NOW()` | `EXPIRED` | Frees reserved cap headroom for future top-up initiations |
| `PENDING` | PG Webhook (`payment.failed`) | Valid HMAC | `FAILED` | No balance change; return `200 OK` |

#### `PRD-073` — Notification Outbox State Machine (`notification_outbox`) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| From State | Trigger / Actor | Guard Conditions | To State | Atomic Side Effects |
| --- | --- | --- | --- | --- |
| `(New)` | Business RPC / Campaign SQL Fan-Out | Unique `idempotency_key`; Login OTPs never inserted here | `PENDING` | `attempts = 0`, `next_retry_at = NOW()` |
| `PENDING` | Standalone Cron Worker Claim | `next_retry_at <= NOW()`; claimed via `FOR UPDATE SKIP LOCKED` (`LIMIT 10` Free / `25` Paid) | `PROCESSING` | Stamp `processing_started_at = NOW()` |
| `PROCESSING` | Live Opt-Out / Anonymized Check (`MARKETING`) | `users.marketing_whatsapp_opt_in = false` OR `users.anonymized_at IS NOT NULL` | `SKIPPED_OPT_OUT` | Zero Meta API call; row exits queue permanently |
| `PROCESSING` | WhatsApp Provider `200 OK` | Provider message ID returned | `SENT` | Save `provider_msg_id` |
| `PROCESSING` | Provider Error OR Stale `TRANSACTIONAL` (`> 10 min`) | `attempts < 3` | `PENDING` | Increment `attempts`, set exponential backoff `next_retry_at` (`2m`, `10m`, `30m`), save `last_error` |
| `PROCESSING` | Provider Error (`attempts >= 3`) OR Stale `MARKETING` (`> 10 min`) | Retry cap exhausted OR stale marketing crash recovery | `FAILED` | Save `last_error`; fire Sentry alert (and Admin badge if `FAILED > 10`) |
| `PENDING` / `PROCESSING` | Post-Backup DR Restore Script | Executed during DB restore before resuming Cron Worker | `SKIPPED_RESTORE` | Prevents replaying pre-incident WhatsApp messages |

---

## 5. Authoritative Business Rules & Validation Specifications

### 5.1 Monetary Precision & Single-Source Pricing

#### `PRD-074` — Integer Paise Monetary Standard `[V1-CORE: Phases 1–4]`

All monetary columns, RPC parameters, and JSON API payloads use integer **`BIGINT` paise** (`₹1.00 = 100` paise). Every monetary column enforces `CHECK (>= 0)` (with `CHECK (> 0)` on prices and ledger amounts). `orders` enforces database-level sum consistency constraints: `total_amount_paise = subtotal_paise + delivery_fee_paise` AND `total_amount_paise = exempt_total_paise + taxable_total_paise + cgst_total_paise + sgst_total_paise`.

#### `PRD-075` — Single Authoritative Quote Engine (`rpc_calculate_order_quote`) `[V1-CORE: Phases 1–4]`

All item totals, delivery fees, MOV waivers, Express modifiers, and tax splits must be calculated exclusively inside a single PostgreSQL function (`rpc_calculate_order_quote`) invoked by `/api/cart/quote`, `rpc_checkout_one_time`, and `MORNING_CUTOFF`. TypeScript code must never duplicate fee or tax formulas. Every variant enforces `0 < one_time_price_paise <= mrp_paise` and `0 < subscription_price_paise <= mrp_paise`. Client-submitted `expected_total_paise` mismatching live calculation aborts with `409 PRICE_CHANGED`.

#### `PRD-076` — Live Market Price Updates for Subscriptions `[V1-CORE: Phases 1–4]`

Updating `product_variants.subscription_price_paise` immediately applies to all future unmaterialized subscription deliveries (`D+2`+, and `D+1` prior to cutoff) while leaving all already-materialized orders and `order_items.*_snapshot` values permanently frozen.

---

### 5.2 Delivery Fee Calculation Order

#### `PRD-077` — Separate Fee Configs & Slab Validation `[V1-CORE: Phases 1–4]`

`delivery_fee_configs` maintains two distinct configuration rows: `applies_to = 'SUBSCRIPTION'` and `applies_to = 'ONE_TIME'`. Whenever `pricing_mode = 'SLABS'`, Admin save validation must enforce that `slabs_json` is strictly contiguous starting at `min_km = 0` with zero gaps/overlaps and terminates in an open-ended final slab with `max_km: null`.

#### `PRD-078` — Exact Four-Step Delivery Fee Calculation Order `[V1-CORE: Phases 1–4]`

1. **Grace Buffer:** Compute `effective_km = GREATEST(0, distance_km - grace_buffer_km)`.
2. **Base Fee:** Compute base fee from `SLABS` (matching `effective_km`) OR `BASE_PLUS_KM` (`base_fee_paise + CEIL(effective_km) * per_km_fee_paise`).
3. **MOV Free-Delivery Waiver:** If `subtotal_paise >= mov_free_above_paise`, set base fee to `0`.
4. **Express Slot Modifier (Applied AFTER MOV Waiver):** If the selected slot has `express_modifier_type = 'SURCHARGE'`, add `express_modifier_paise` to the post-MOV fee; if `'MIN_FLOOR'`, set fee to `GREATEST(post_mov_fee, express_modifier_paise)`; if `'NONE'`, apply no change.

---

### 5.3 Dual Inventory & Archive Enforcement

#### `PRD-079` — Independent One-Time vs. Subscription Inventory `[V1-CORE: Phases 1–4]`

* `product_variants.one_time_stock_count` (`INT NULL CHECK (>= 0)`) caps **One-Time orders only** (Web, WhatsApp, and Admin Manual). Decremented atomically under deterministic sorted `FOR UPDATE` row locking at checkout (`stock_deducted_at = NOW()`).
* Recurring morning subscriptions and morning Calendar `ONE_TIME_ADDON`s evaluate `product_variants.subscription_in_stock` (never intraday `one_time_stock_count`).

#### `PRD-080` — Active Parent, Variant & Mode Guards `[V1-CORE: Phases 1–4]`

Every checkout, subscription create/resume, and morning add-on RPC must verify `parent_products.is_archived = false`, `product_variants.is_archived = false`, and the matching mode toggle (`allow_one_time = true` or `allow_subscription = true`). Soft-archiving a `product_variant` with any `ACTIVE` or `PAUSED` subscription is blocked unless an active `migrate_to_variant_id` is supplied to migrate all subscribers atomically.

---

### 5.4 Subscriptions, Calendar Ledger & Cutoff Consolidation

#### `PRD-081` — One Subscription Per Parent Product `[V1-CORE: Phases 1–4]`

Enforced by partial unique index on `subscriptions(user_id, parent_product_id) WHERE status IN ('ACTIVE', 'PAUSED')` and composite foreign key `(variant_id, parent_product_id) REFERENCES product_variants(id, parent_product_id)`.

#### PRD-082 — Single Canonical Subscription Address [V1-CORE: Phases 1–4]
All ACTIVE/PAUSED subscriptions and unmaterialized morning add-ons for a customer share one canonical flat stored in users.subscription_address_id (enforced via composite FK (id, subscription_address_id) REFERENCES addresses(user_id, id)). subscriptions and subscription_ledger_overrides must NOT duplicate an address_id column.

Creating a subscription with a flat differing from users.subscription_address_id rejects with 409 SUBSCRIPTION_ADDRESS_MISMATCH ONLY while at least 1 ACTIVE or PAUSED subscription OR at least 1 unmaterialized morning add-on exists for that customer; if none exist (for example, after cancelling all prior subscriptions), creating a new subscription cleanly overwrites users.subscription_address_id to the newly selected serviceable address.

Soft-deleting an address referenced by users.subscription_address_id is blocked (409 ADDRESS_IN_USE_BY_SUBSCRIPTION) while any ACTIVE/PAUSED subscription or unmaterialized morning add-on exists; soft-deleting an unused flat clears users.subscription_address_id = NULL.

#### `PRD-083` — All-or-Nothing Morning Batch Skip & Auto-Pause `[V1-CORE: Phases 1–4]`

At morning cutoff, all scheduled items for a `(user_id, delivery_date)` consolidate into a single morning order. If `wallets.available_balance_paise` is less than the consolidated batch total, the entire batch is skipped (`₹0` charged), one low-balance shortfall alert is queued, and `consecutive_skips` increments by `1` on affected active subscriptions (strictly idempotent per date via `subscriptions.last_skip_date`). Reaching `consecutive_skips >= 3` automatically transitions the subscription to `PAUSED` and queues an Auto-Pause alert.

#### `PRD-084` — Same-Variant Calendar Add-On Prohibition `[V1-CORE: Phases 1–4]`

* **UI:** The Calendar "Add-On" picker hides any `variant_id` already scheduled on that `delivery_date` (active or skipped) so the customer adjusts quantity via `+` / `-` (`QTY_CHANGE`) on the day card.
* **Backend RPC:** Rejects any `ONE_TIME_ADDON` request whose `variant_id` is already scheduled via an active subscription on that `delivery_date`, preventing `UNIQUE (order_id, variant_id)` collisions on `order_items`.

#### `PRD-085` — Orphaned Morning Add-On Pricing & Override Cleanup `[V1-CORE: Phases 1–4]`

* Pausing or cancelling a subscription deletes its unmaterialized `SKIP` and `QTY_CHANGE` overrides.
* When remaining active subscriptions drop to `0` and the customer chooses `KEEP_ONE_TIME`, unmaterialized `ONE_TIME_ADDON` rows switch `pricing_tier = 'ONE_TIME'` (charged at `one_time_price_paise`), while the **delivery fee remains governed by `SUBSCRIPTION` delivery fee rules**.
* If an orphaned add-on batch is skipped at cutoff due to insufficient wallet balance, the override is marked `is_materialized = true` so it does not loop on subsequent runs.

#### `PRD-086` — Single Cutoff Source of Truth & Start/Resume Date Locks `[V1-CORE: Phases 1–4]`

Morning cutoff time is read strictly from `automation_schedules.run_time_ist` where `job_key = 'MORNING_CUTOFF'` (`delivery_slots.cutoff_time` is strictly `NULL` for `MORNING_SUB`). Calendar edits for `D+1` after cutoff reject with `423 CUTOFF_PASSED`. Creating or resuming a subscription after cutoff requires `start_date >= D+2` (IST). Resuming resets `start_date = effective_resume_date` and `consecutive_skips = 0`. `CUSTOM_WEEKDAYS` enforces a non-empty `weekdays_mask` array (`CHECK`).

#### `PRD-087` — Handover Merge Priority & Zero-Penalty Skips `[V1-CORE: Phases 1–4]`

When consolidating multiple items into one morning order, `HAND_TO_HAND` overrides `DOORSTEP_DROP`. Morning batches where every item is voluntarily `SKIP`ped, every item is `subscription_in_stock = false` (all-OOS), or the customer's canonical flat has `is_serviceable = false` must NOT create an empty/fee-only order and must NOT increment `consecutive_skips` (all-OOS and unserviceable flats queue customer + Admin alerts; processed `SKIP` overrides are marked `is_materialized = true`).

#### `PRD-088` — Calendar Override Uniqueness & Type Invariants `[V1-CORE: Phases 1–4]`

`subscription_ledger_overrides` enforces split partial unique indexes for unmaterialized rows: `(subscription_id, delivery_date) WHERE subscription_id IS NOT NULL AND is_materialized = false` and `(user_id, delivery_date, variant_id) WHERE subscription_id IS NULL AND is_materialized = false`, paired with database `CHECK` rules (`SKIP` requires `quantity = 0`; `QTY_CHANGE` requires `subscription_id IS NOT NULL` and `quantity` between `1` and `50`; `ONE_TIME_ADDON` requires `subscription_id IS NULL` and `quantity` between `1` and `50`).

#### `PRD-089` — Cutoff vs. Calendar Edit Serialization `[V1-CORE: Phases 1–4]`

Both `rpc_upsert_ledger_override` and the morning cutoff batch RPC acquire the same per-user PostgreSQL transaction advisory lock using `pg_advisory_xact_lock(hashtext(CONCAT('user_sub:', user_id::text)))` prior to reading/writing subscription state, strictly serializing 9:59:59 PM edits against 10:00:00 PM cutoff materialization.

---

### 5.5 One-Time Checkout & Abuse Guardrails

#### `PRD-090` — One-Time Delivery Date & Slot Cutoff Rules `[V1-CORE: Phases 1–4]`

rpc_checkout_one_time enforces delivery_date BETWEEN today_ist AND today_ist + 7 and enforces current_ist_time < slot.cutoff_time strictly when delivery_date = today_ist (allowing evening customers to book tomorrow's slots freely).
#### `PRD-091` — Cart Payload & Line-Item Uniqueness Guards `[V1-CORE: Phases 1–4]`

Zod and `rpc_checkout_one_time` reject duplicate `variant_id` entries in a single checkout payload, cap carts at max **20 distinct line items** and **quantity 1–50 per line**, and enforce `UNIQUE (order_id, variant_id)` on `order_items`.

#### `PRD-092` — COD & Unpaid PG Inventory Hoarding Caps `[V1-CORE: Phases 1–4]`

Enforced inside `rpc_checkout_one_time` for both Web and WhatsApp checkouts:

1. Reject COD (`403 COD_BLOCKED`) if `users.cod_blocked = true`.
2. Reject COD (`409 COD_LIMIT_REACHED`) if the user already has **2 open COD orders** (`CONFIRMED`, `ASSIGNED`, or `OUT_FOR_DELIVERY`).
3. Reject COD (`422 COD_MAX_EXCEEDED`) if `total_amount_paise` exceeds configurable `max_cod_order_paise` (default `₹2,000` / `200000` paise in `cms_and_settings`).
4. Reject COD (`429 COD_COOLDOWN`) if the user placed a COD order within the last **60 seconds**.
5. Reject `ONLINE_PG` (`409 PENDING_PG_LIMIT`) if the user already has **2 open `PENDING_PAYMENT` orders**.

---

### 5.6 Closed-Loop Wallet & Low-Balance Rules

#### `PRD-093` — Top-Up-Only Wallet Cap Rule `[V1-CORE: Phases 1–4]`

`global_max_wallet_balance` (default `₹5,000` / `500000` paise) is enforced strictly at top-up initiation (`POST /api/wallet/topup`) summing `available_balance_paise + locked_balance_paise + SUM(PENDING wallet_topups) + requested_amount_paise`. System refunds, Admin manual credits, and already-captured concurrent PG top-up webhooks bypass the cap so genuinely paid funds are never rejected or lost.

#### `PRD-094` — Admin Manual Wallet Debit Floor `[V1-CORE: Phases 1–4]`

`rpc_admin_adjust_wallet` enforces that manual debits cannot exceed `wallets.available_balance_paise` and must never alter `wallets.locked_balance_paise`. Every adjustment requires a unique `idempotency_key`, a non-empty `reason`, and logs to `security_audit_logs`.

#### `PRD-095` — Dual-Threshold Low-Balance Alerts `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Type 1 (Soft UI Warning):** Displayed inline on Wallet, Subscriptions, and Calendar screens when `available_balance_paise` is at or below the Admin-configurable soft threshold (default `₹150`) or below tomorrow's batch total.
* **Type 2 (Urgent Action Alert):** Triggered post-cutoff / nightly check when remaining `available_balance_paise` cannot cover the next scheduled morning delivery; creates an In-App notification and queues a `TRANSACTIONAL` WhatsApp alert deduplicated once per day via idempotency key `LOW_BAL_T2_{user_id}_{ist_date}`.

---

### 5.7 Complete 4-Mode OOS, Cancellation, Doorstep Failure & Refund Matrices

#### `PRD-096` — Four-Mode Out-of-Stock (OOS) & Pre-Dispatch Cancellation Matrix `[V1-CORE: Phases 1–4]`

* General OOS Rules (rpc_admin_mark_order_oos, SUPER_ADMIN only): Never restores one_time_stock_count. On Partial OOS, updates order_items.oos_refunded_qty (bounded by quantity), recalculates every affected order_items row's line_total_paise and exempt/taxable/CGST/SGST columns strictly from (quantity - oos_refunded_qty) * unit_price_paise, preserves any MOV free-delivery waiver (never retroactively adds a delivery fee), and updates orders.subtotal_paise, orders.total_amount_paise, and order-level tax/exempt totals to match the net remaining items. On Total OOS (invoked directly or auto-promoted when sequential Partial OOS reduces net remaining quantity across all items to 0), sets status = 'CANCELLED', zeroes affected order_items line/tax totals, and sets orders.subtotal_paise = 0, orders.delivery_fee_paise = 0, orders.exempt_total_paise = 0, orders.taxable_total_paise = 0, orders.cgst_total_paise = 0, orders.sgst_total_paise = 0, and orders.total_amount_paise = 0 so both orders sum CHECK constraints remain valid while refunding 100% of remaining subtotal plus delivery fee (recorded in wallet_transactions and security_audit_logs). Zero-paise wallet ledger inserts are skipped.
* **General Pre-Dispatch Cancel Rules (`rpc_admin_cancel_order`, `SUPER_ADMIN` only):** Permitted strictly in `CONFIRMED` or `ASSIGNED` status with a mandatory `reason` and optional `restore_stock` boolean (guarded by `stock_deducted_at IS NOT NULL AND stock_restored_at IS NULL`).

| Payment Mode | Partial OOS Action | Total OOS / Pre-Dispatch Cancel Action | `orders.locked_amount_paise` & `payment_status` |
| --- | --- | --- | --- |
| **`WALLET`** | Release item refund delta (`locked -> available` via `RELEASE` txn); decrement `orders.locked_amount_paise` & totals | Release entire remaining `orders.locked_amount_paise` (`locked -> available` via `RELEASE` txn); set `locked_amount_paise = 0` | Partial: `LOCKED` (reduced amount); Total/Cancel: `REFUNDED` |
| **`ONLINE_PG`** | Credit item refund delta directly to `wallets.available_balance_paise` (`REFUND_CREDIT`); decrement order totals | Credit entire remaining `orders.total_amount_paise` (incl. delivery fee) to `wallets.available_balance_paise` (`REFUND_CREDIT`) | `locked_amount_paise` stays `0`; Partial: `PARTIALLY_REFUNDED`; Total/Cancel: `REFUNDED` |
| **`PAID_OFFLINE`** | Credit item refund delta directly to `wallets.available_balance_paise` (`REFUND_CREDIT`); decrement order totals | Credit entire remaining `orders.total_amount_paise` (incl. delivery fee) to `wallets.available_balance_paise` (`REFUND_CREDIT`) | `locked_amount_paise` stays `0`; Partial: `PARTIALLY_REFUNDED`; Total/Cancel: `REFUNDED` |
| **`COD`** | Reduce payable `orders.total_amount_paise` & tax totals only (**₹0 wallet credit**) | Set `status = 'CANCELLED'` (**₹0 wallet credit**) | `locked_amount_paise` stays `0`; Partial: `PENDING_COD`; Total/Cancel: `FAILED` |

#### `PRD-097` — Four-Mode Doorstep Failure & Customer-Fault Dispute Resolution Matrix `[V1-CORE: Phases 1–4]`

* **Company-Fault Failure:** Transitions directly from `OUT_FOR_DELIVERY` to `FAILED_UNDELIVERED` and executes a 100% automatic refund of remaining post-OOS `orders.total_amount_paise` (`WALLET`: release `locked_amount_paise`; `ONLINE_PG` / `PAID_OFFLINE`: credit `available_balance_paise`; `COD`: ₹0 change).
* **Customer-Fault Doorstep Rejection & Dispute Resolution (`rpc_resolve_dispute`, `SUPER_ADMIN` only):** Locks `orders FOR UPDATE`, asserts `status = 'DISPUTED_HOLD'`, validates `deduction_paise` between `0` and post-OOS `orders.total_amount_paise`, transitions `status = 'FAILED_UNDELIVERED'`, stamps `dispute_resolved_at = NOW()` and `dispute_deducted_paise`, skips 0-paise ledger rows, and enforces unique wallet idempotency key `DISPUTE_RESOLVE_{order_id}` (for deduction/refund sub-keys):

| Payment Mode | On Rider Customer-Fault Log | On `SUPER_ADMIN` Dispute Resolution (`deduction_paise` of post-OOS `total`) | Final `payment_status` |
| --- | --- | --- | --- |
| **`WALLET`** | `status = 'DISPUTED_HOLD'`; funds stay in `locked_amount_paise` | Settle `deduction_paise` from `locked` (`DISPUTE_DEDUCT`, if greater than 0); release `(locked_amount_paise - deduction_paise)` to `available` (`RELEASE`, if greater than 0); set `locked_amount_paise = 0` | `REFUNDED` (0% deducted), `PARTIALLY_REFUNDED` (partial), or `PAID` (100% deducted) |
| **`ONLINE_PG`** | `status = 'DISPUTED_HOLD'`; `locked_amount_paise` stays `0` | Credit `(total_amount_paise - deduction_paise)` directly to `wallets.available_balance_paise` (`REFUND_CREDIT`, if greater than 0); never touch `locked_balance_paise` | `REFUNDED` (0% deducted), `PARTIALLY_REFUNDED` (partial), or `PAID` (100% deducted) |
| **`PAID_OFFLINE`** | `status = 'DISPUTED_HOLD'`; `locked_amount_paise` stays `0` | Credit `(total_amount_paise - deduction_paise)` directly to `wallets.available_balance_paise` (`REFUND_CREDIT`, if greater than 0) | `REFUNDED` (0% deducted), `PARTIALLY_REFUNDED` (partial), or `PAID` (100% deducted) |
| **`COD`** | Direct to `FAILED_UNDELIVERED` with customer-fault note (no `DISPUTED_HOLD`) | Not applicable (**₹0 wallet credit or deduction**; Admin may set `users.cod_blocked = true` on repeat refusal) | `FAILED` |

#### `PRD-098` — Debit-First Manual PG Dashboard Refund SOP `[V1-LAUNCH: Phase 5]`

Whenever a customer requests an original bank/UPI source refund for a wallet credit originating from an `ONLINE_PG` failure, OOS, or dispute:

1. `SUPER_ADMIN` **MUST first** execute `rpc_admin_adjust_wallet` (Manual Wallet Debit) for the exact refund amount so the customer cannot spend the wallet credit during processing.
2. Only after the debit commits, `SUPER_ADMIN` initiates a zero-extra-fee **Normal Refund** inside the PG Merchant Dashboard (settled to customer bank/UPI in 5–7 working days) and logs the PG Refund Reference ID.
3. Personal UPI refunds for PG orders are strictly prohibited (prevents double-refund chargeback fraud).

#### `PRD-099` — Late & Duplicate PG Payment Auto-Credit to Wallet `[V1-LAUNCH: Phase 5]`

If a valid HMAC-verified `captured` PG webhook arrives for an order already `EXPIRED` or `CANCELLED`, OR a second distinct `pg_payment_id` arrives for an already-`PAID` order, the backend automatically credits the exact captured paise to `wallets.available_balance_paise` (using unique `idempotency_key` on `pg_payment_id`), queues a transactional notification, and logs a Sentry alert. If the user is already anonymized (`anonymized_at IS NOT NULL`), the webhook logs `ORPHANED_PAYMENT_DELETED_USER` and fires a Critical Sentry alert for manual PG Dashboard refund without crediting the dead wallet.

#### `PRD-100` — Terminal Order Immutability `[V1-CORE: Phases 1–4]`

Orders in `DELIVERED`, `CANCELLED`, or `FAILED_UNDELIVERED` status are financially immutable: no RPC may modify line items, totals, payment mode, `invoice_number`, or `store_legal_profile_id`.

---

### 5.8 Numbering, GST Bills of Supply, GSTR-1 CSV & ITR-4 Reporting Rules

#### `PRD-101` — Order Number Format & Collision Retry `[V1-CORE: Phases 1–4]`

* Format: **`EG-{YY}{M}{XXXX}`** computed in `Asia/Kolkata` (IST):
* `EG-` = fixed prefix.
* `{YY}` = 2-digit IST calendar year (e.g., `26` for 2026).
* `{M}` = 1-letter uppercase IST month code: `A`=Jan, `B`=Feb, `C`=Mar, `D`=Apr, `E`=May, `F`=Jun, `G`=Jul, `H`=Aug, `I`=Sep, `J`=Oct, `K`=Nov, `L`=Dec.
* `{XXXX}` = 4 random characters from the unambiguous safe alphabet `2-9A-HJ-KM-NP-Z` (excluding `0, O, 1, I, L`).
* Database `CHECK` constraint: `^EG-[0-9]{2}[A-L][2-9A-HJ-KM-NP-Z]{4}$`.


* **5-Attempt Collision Retry:** Every order-creation RPC (`rpc_checkout_one_time`, `MORNING_CUTOFF`, `rpc_admin_create_manual_order`) wraps `INSERT INTO orders` in a 5-attempt retry loop catching PostgreSQL unique violation (`23505`) **strictly on the `orders.order_number` constraint** (never swallowing `idempotency_key` duplicates), regenerating `{XXXX}` on each retry.

#### `PRD-102` — Gap-Free Sequential GST Bill of Supply Numbering `[V1-CORE: Phases 1–4]`

* Format: **`EG/{FY}/{NNNNN}`** where `{FY}` is the 4-digit IST Financial Year running April 1 to March 31 (e.g., `2627` for 1 Apr 2026 – 31 Mar 2027) and `{NNNNN}` is a zero-padded 5-digit (or wider) consecutive integer.
* Assigned strictly on transition to DELIVERED inside rpc_complete_order_delivery via atomic upsert (INSERT INTO invoice_counters (fy_code, last_number) VALUES (v_fy, 1) ON CONFLICT (fy_code) DO UPDATE SET last_number = invoice_counters.last_number + 1 RETURNING last_number) alongside stamping orders.store_legal_profile_id with the latest append-only profile ID.
* Guarantees zero gaps on rolled-back transactions and zero April 1 rollover failures. Re-invoking completion on an already-`DELIVERED` order returns the existing `invoice_number` idempotently.

#### `PRD-103` — GST Composite Supply & Zero PG-Fee DB Storage `[V1-CORE: Phases 1–4]`

* Fresh eggs carry `hsn_code = '0407'` and `gst_rate_bps = 0` (0% GST exempt).
* Under CGST Composite Supply treatment, `orders.exempt_total_paise` includes bundled `orders.delivery_fee_paise` on V1 exempt egg orders so `total_amount_paise = exempt_total_paise + taxable_total_paise + cgst_total_paise + sgst_total_paise`.
* `orders` and `wallet_topups` must **never** store PG fee or MDR deduction columns; all recording, billing, and tax exports use gross `total_amount_paise` (gateway fees are reconciled offline from the gateway's monthly Tax Invoice as a business expense with ineligible ITC in V1).

#### `PRD-104` — Exact 14-Column GSTR-1 CSV Export Specification `[V1-CORE: Phases 1–4]`

`GET /api/admin/orders/gstr1-export` (`SUPER_ADMIN` only, max 92-day window, keyset-paginated at `<= 500` rows/page, CSV-formula-escaped) streams one row per `DELIVERED` order (`invoice_number IS NOT NULL`) with these exact 14 column headers in order:

1. `invoice_number`
2. `order_number`
3. `delivered_date_ist` (`YYYY-MM-DD`)
4. `place_of_supply` (36-Telangana)
5. `payment_mode`
6. `hsn_code` (`0407`)
7. `total_packs` (`SUM(quantity - oos_refunded_qty)` per order, matching printed Bill of Supply)
8. `items_subtotal_inr` (`subtotal_paise / 100`, 2 decimals)
9. `delivery_fee_inr` (`delivery_fee_paise / 100`, 2 decimals)
10. `exempt_total_inr` (`exempt_total_paise / 100`, 2 decimals — includes bundled delivery fee)
11. `taxable_total_inr` (`taxable_total_paise / 100`, 2 decimals)
12. `cgst_inr` (`cgst_total_paise / 100`, 2 decimals)
13. `sgst_inr` (`sgst_total_paise / 100`, 2 decimals)
14. `bill_total_inr` (`total_amount_paise / 100`, 2 decimals)

#### `PRD-105` — Four-Line On-Screen GST & ITR-4 SQL Summary Card `[V1-CORE: Phases 1–4]`

Computed directly in SQL over the selected date range (up to 92 days for GST; allows full Financial Year read-only query for ITR-4):

1. **GSTR-1 Table 8 & GSTR-3B 3.1(c) (B2C Exempt):** `SUM(exempt_total_paise)` formatted in INR.
2. **GSTR-1 Table 12 (B2C HSN `0407`):** `SUM(total_packs)` and total delivered value in INR.
3. **GSTR-1 Table 13 (Documents Issued):** `MIN(invoice_number)` to `MAX(invoice_number)`, `COUNT(*)`, and `0` cancelled.
4. **ITR-4 Turnover Split (Digital vs. Cash):** Gross delivered total split into Digital (`WALLET` + `ONLINE_PG`) vs. Cash (`COD` + `PAID_OFFLINE`) plus calculated Cash Percentage (supporting 6%/8% presumptive profit and the 5% cash-receipt threshold).

---

### 5.9 Rider Assignment, Multi-Wave COD, POD, Geo-Fence & Account Deletion Rules

#### `PRD-106` — Active Rider Validation & Force Reassign Optimistic Lock `[V1-CORE: Phases 1–4]`

Order assignment RPCs must verify `users.role = 'DELIVERY_PARTNER' AND users.is_active = true`. Reassigning an `OUT_FOR_DELIVERY` order requires `force_reassign = true` and matching `orders.version` (locked `FOR UPDATE`), incrementing `version` and revoking the old rider's mutation rights in 0 seconds.

#### `PRD-107` — Multi-Wave Hub Shift COD Rules `[V1-CORE: Phases 1–4]`

`rpc_settle_shift_cod` rejects with `409 OPEN_SHIFT_ORDERS` if any order in `(partner_id, delivery_date, slot_id)` is `ASSIGNED` or `OUT_FOR_DELIVERY`. Multiple settlement waves per shift are permitted cleanly via `orders.cod_settlement_id` (no unique constraint on `(partner_id, shift_date, slot_id)` and no `UUID[]` array column).

#### `PRD-108` — POD Verification, GPS Handling & 30-Day Purge `[V1-CORE: Phases 1–4]`

* POD uploads proxy through the Worker (streaming 1 MB limit via `readBoundedBytes`, magic-byte verification for JPEG/PNG/WebP, forced Storage `Content-Type` from magic bytes) to extensionless private path `pod-photos/{date}/{order_id}`.
* `rpc_complete_order_delivery` reads `pod_storage_path` strictly from the database (rejecting client-supplied paths).
* `orders.pod_gps_distance_m` is `INT NULL CHECK (>= 0)`. Missing GPS or Android `(0, 0)` coordinates store `NULL` (`GPS_UNAVAILABLE`); distance greater than `250` meters sets an Admin review flag.
* `POD_CLEANUP` deletes expired files from Supabase Storage via API 30 days after `COALESCE(dispute_resolved_at, delivered_at, pod_uploaded_at)`, strictly skipping orders still in `DISPUTED_HOLD`, and stamps `pod_purged_at = NOW()`.

#### `PRD-109` — GeoJSON Polygon Validation & Synchronous Address Re-Evaluation `[V1-CORE: Phases 1–4]`

Saving `service_zones` validates GeoJSON `Polygon` or `MultiPolygon` where every linear ring is closed (first coordinate equals last coordinate) with **at least 4 vertices**, plus valid `(hub_lat, hub_lng)` bounds (`400` on invalid). Immediately on save, the Worker synchronously re-evaluates all active (`is_deleted = false`) addresses in keyset pages (`<= 500`) using `@turf/*`, updating `is_serviceable`, `service_zone_id`, and `distance_km`. PostgreSQL never executes polygon geometry calculations.

#### `PRD-110` — Account Deletion Blockers, Multi-Table PII Scrub & Abuse Hash `[V1-CORE: Phases 1–4]`
* Restricted strictly to `role = 'CUSTOMER'`.
* Both request (`POST`) and approval (`rpc_approve_account_deletion`) hard-block if the user has any order in `PENDING_PAYMENT`, `CONFIRMED`, `ASSIGNED`, `OUT_FOR_DELIVERY`, or `DISPUTED_HOLD`, any `PENDING` `wallet_topups` row, any `OPEN` grievance, or `available_balance_paise + locked_balance_paise` greater than `0`.
* While `deletion_requested_at IS NOT NULL`, new checkouts, subscriptions, and wallet top-ups are blocked (reversible via `DELETE /api/account/delete-request`).
* On `SUPER_ADMIN` approval, `rpc_approve_account_deletion` executes in strict FK-safe order: cancels all subscriptions, revokes `user_sessions` and `pin_gate_challenges`, deletes `otp_challenges`, `whatsapp_sessions`, `user_notifications`, and unmaterialized overrides; sets `users.subscription_address_id = NULL` **BEFORE** deleting/scrubbing `addresses` (preventing composite foreign-key violation); anonymizes `users` (`full_name = 'Deleted User'`, `phone = 'DEL_' || left(encode(sha256(id::text::bytea), 'hex'), 16)`, `is_active = false`, `anonymized_at = NOW()`); scrubs `notification_outbox` by setting `phone = 'REDACTED'` and `template_vars = '{}'::jsonb` (never `NULL`, as both columns are `NOT NULL`); scrubs resolved `grievances` by setting both `customer_note = 'REDACTED'` and `recorded_copy_snapshot = '{}'::jsonb` (both columns are `NOT NULL` and `customer_note` may contain PII); and scrubs personal keys (`recipient_name`, `phone`, `flat_floor`, `building_street`, `landmark`, `lat`, `lng`) from `orders.address_snapshot` while **preserving** `{ city, pincode, state: "Telangana", state_code: "36" }` for 6-year GST Place-of-Supply compliance.
* If `users.cod_blocked = true` at deletion, persists a salted one-way HMAC-SHA256 hash of the canonical phone in `phone_restriction_hashes` (zero raw PII) so re-registration automatically re-applies `cod_blocked = true`.

---
## 6. Negative Requirements, Hard Exclusions & Deferred Scope

### 6.1 Explicit MUST NOT Prohibitions (Product & Operational)

| ID | Phase Scope | Prohibited Feature / Behavior (MUST NOT Implement) |
| --- | --- | --- |
| `PRD-111` | `[V1-CORE: Phases 1–4]` | **No Non-Egg V1 Groceries:** Must NOT launch non-egg grocery items in V1 (schema remains tax-ready for V2 only). |
| `PRD-112` | `[V1-CORE: Phases 1–4]` | **No Uncertified Health or Organic Claims:** Must NOT publish uncertified `Organic`, `Antibiotic-Free`, `Hormone-Free`, or `Omega-3` claims anywhere in catalog copy or marketing. |
| `PRD-113` | `[V1-CORE: Phases 1–4]` | **No Scraped or Hotlinked Product Images:** Must NOT hotlink external image URLs or use scraped/competitor/stock product photos. |
| `PRD-114` | `[V1-CORE: Phases 1–4]` | **No Native Mobile Apps or Live Customer Rider Map:** Must NOT build iOS/Android native apps or a customer-facing live moving rider GPS map. |
| `PRD-115` | `[V1-CORE: Phases 1–4]` | **No 3PL Integrations:** Must NOT integrate third-party logistics or courier APIs. |
| `PRD-116` | `[V1-CORE: Phases 1–4]` | **No Coupons, Promo Codes or Product Reviews:** Must NOT build coupon/discount code engines or customer ratings/reviews in V1. |
| `PRD-117` | `[V1-CORE: Phases 1–4]` | **No 30-Day Strike Counter or Live Chat Support Portal:** Must NOT build an automated 30-day customer strike counter or an in-app live support chat/ticketing desk. |
| `PRD-118` | `[V1-CORE: Phases 1–4]` | **No WhatsApp Subscriptions or Normal SMS / TRAI DLT:** Must NOT manage subscriptions via WhatsApp (One-Time orders only) and must NOT integrate SMS OTPs or TRAI DLT templates. |
| `PRD-119` | `[V1-CORE: Phases 1–4]` | **No Wallet Cash-Outs, P2P Transfers or Negative Balances:** Must NOT allow self-serve wallet withdrawals, user-to-user wallet transfers, or negative available/locked wallet balances. |
| `PRD-120` | `[V1-CORE: Phases 1–4]` | **No Automated PG Refund API or Personal UPI Refunds:** Must NOT wire automated PG Refund APIs in V1 and must NEVER refund online PG orders from personal UPI accounts. |
| `PRD-121` | `[V1-CORE: Phases 1–4]` | **No PG-Fee / MDR Columns in Database:** Must NOT store payment gateway fee or MDR deductions inside `orders` or `wallet_topups`. |
| `PRD-122` | `[V1-CORE: Phases 1–4]` | **No Self-Serve Staff PIN Reset or Bulk PIN Exposure:** Must NOT build self-serve staff PIN resets and must NEVER return PINs (encrypted or plaintext) in bulk staff list endpoints. |

### 6.2 Explicit MUST NOT Prohibitions (Security, Privacy & Technical Architecture)

| ID | Phase Scope | Prohibited Architecture / Practice (MUST NOT Implement) |
| --- | --- | --- |
| `PRD-123` | `[V1-CORE: Phases 1–4]` | **No Client-Trusted Business Calculations or Roles:** Must NEVER trust browser-supplied prices, subtotals, delivery fees, MOV waivers, cutoff checks, stock availability, polygon validity, POD storage paths, or user roles. |
| `PRD-124` | `[V1-CORE: Phases 1–4]` | **No Tracking Cookies or Cookie Banners:** Must NOT load GA4, Meta Pixel, or non-essential cookies and must NOT display a cookie consent banner. |
| `PRD-125` | `[V1-CORE: Phases 1–4]` | **No Pre-Ticked or Bundled Marketing Consent:** Must NEVER pre-check the WhatsApp promotional opt-in checkbox or bundle it into Terms & Conditions acceptance. |
| `PRD-126` | `[V1-CORE: Phases 1–4]` | **No Supabase Auth or Client Supabase Keys:** Must NOT use Supabase Auth and must NEVER expose `NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the browser bundle. |
| `PRD-127` | `[V1-CORE: Phases 1–4]` | **No Superseded Hosting, Cron, Schema or Framework Patterns:** Must NOT deploy to Vercel; must NOT use `pg_cron` (`cron.alter_job`) or `pg_net` with API secrets; must NOT use unexposed `private_rpc` or `SECURITY DEFINER` on `public.rpc_*`; must NOT use Next.js 16 `proxy.ts`; must NOT store R2 S3 keys in Cloudflare Workers (use native R2 Bindings). |
| `PRD-128` | `[V1-CORE: Phases 1–4]` | **No Server-Side PDF Generation or Raw HTML CMS:** Must NOT use Puppeteer/server PDF generators (use `@media print` HTML) and must NOT render unsanitized raw HTML in CMS pages. |
| `PRD-129` | `[V1-CORE: Phases 1–4]` | **No Git-Committed Backups or Symmetric CI Decryption Keys:** Must NOT commit database dumps into Git, must NOT store backup decryption keys in GitHub Secrets, and must NOT mix backup files with public product images or shift sheets in the same R2 bucket. |
| `PRD-130` | `[V1-CORE: Phases 1–4]` | **No Queued Login OTPs or 5-Minute Webhook Timestamp Rejection:** Must NEVER enqueue Login OTPs in `notification_outbox` (strictly synchronous) and must NEVER reject Payment Gateway or WhatsApp webhooks based on a 5-minute timestamp cutoff. |
| `PRD-131` | `[V1-CORE: Phases 1–4]` | **No Direct Browser-to-Storage POD Uploads or Production Mock OTP:** Must NEVER issue direct browser upload URLs for POD photos bypassing Worker magic-byte/size validation; must hard-throw if `ENABLE_MOCK_OTP === 'true'` outside `APP_ENV === 'development'`. |
| `PRD-132` | `[V1-CORE: Phases 1–4]` | **No Unnecessary Enterprise Infrastructure:** Explicitly excluded at V1 scale: Redis/Upstash, distributed circuit breakers, Kubernetes/production container orchestration, microservices, Supabase Point-in-Time Recovery ($100/month add-on), dedicated SIEM (Datadog/Splunk), paid WhatsApp CRM SaaS (Interakt), and PostGIS. |

### 6.3 Clear Separation of `[V1-LAUNCH: Phase 5]` Deferrals vs. `[POST-LAUNCH]` V2 Scope

#### `PRD-133` — Phased Scope Boundary Matrix

* **`[V1-LAUNCH: Phase 5]` (Mandatory Before Public Launch, Stubbed in Phases 1–4):** Live Payment Gateway provider selection & HMAC integration; live WhatsApp Business API (OTPs, transactional outbox, template campaigns, WhatsApp One-Time Ordering bot); Customer Callback & Grievance Tracking modal (`GRV-`); Cloudflare Workers Paid ($5/month) + 3 R2 buckets; Cloudflare Turnstile Free & WAF burst rule; Staging encrypted R2 backup restore drill; full security/concurrency/k6/Playwright sign-off; offline FSSAI/Legal Metrology/GHMC/NCH/CA gates.
* **`[POST-LAUNCH]` (Explicitly Deferred to V2+):** Supabase Pro ($25/month) scaling upgrade; automated daily PG-vs-ledger mismatch email (at 100+ orders/day); taxable V2 grocery catalog; multi-hub routing; customer coupons/reviews/native apps if ever justified by volume.

---

## 7. UI/UX Constraints, Mobile/Print Standards & Editable Day-1 Seed Defaults

### `PRD-134` — Mobile-First & Admin Desktop Ergonomics `[V1-CORE: Phases 1–4]`

* **Storefront & `/delivery`:** Designed mobile-first and verified at **`375px` viewport width** with minimum `44px x 44px` touch targets for rider buttons (`Out for Delivery`, `Navigate`, `Capture POD`, `Mark Delivered`), cart quantity steppers, and Calendar day cards.
* **`/admin` Control Room:** Desktop-optimized dense data tables with sticky headers, horizontal scroll safety, keyboard-friendly filters, and cursor/limit pagination (default 25, max 100 rows/page).

### `PRD-135` — Print-Ready `@media print` Standards `[V1-CORE: Phases 1–4]`

* `/orders/{id}/bill` (Bill of Supply) and Phase 1–4 on-demand Morning Shift Sheets must include dedicated `@media print` CSS that hides navigation chrome/buttons, enforces crisp monochrome typography, prevents row splits across page breaks (`break-inside: avoid`), and formats cleanly on standard A4 and 80mm thermal printers with **0 bytes** of server-side PDF storage.

### `PRD-136` — Rider Navigation UX Constraints `[V1-CORE: Phases 1–4]`

* Every active order card on `/delivery` displays a primary per-stop **"Navigate"** button launching Google Maps directly to that stop's `address_snapshot (lat, lng)`.
* Multi-stop route links are optional convenience actions strictly chunked into batches of **at most 9 waypoints** (`Stops 1–9`, `Stops 10–18`, etc.) in `route_sequence` order from the Hub Pin.

### `PRD-137` — Statutory UI Disclosures, Sanitized CMS & Admin Warning Banners `[V1-CORE: Phases 1–4]`

1. **Unbundled Onboarding Consents:** Mandatory Terms/Privacy checkbox and optional, unchecked-by-default WhatsApp Promotional Opt-In checkbox placed directly below it on first-time onboarding/checkout.
2. **Product Accordion:** Expandable Legal Metrology & FSSAI specification panel present on every `/products/{slug}` page with standard Indian Non-Veg symbol.
3. **Doorstep Rejection Disclosure:** Clear upfront summary of customer-fault doorstep rejection deductions rendered directly above final checkout/subscribe confirmation.
4. **Sanitized Markdown CMS:** All 6 policy pages and CMS banners render via a strict Markdown renderer with raw HTML disabled (`rehype-raw` off) and link protocols restricted strictly to `https:`, `mailto:`, and `tel:`.
5. **Super Admin Safety Banners:**
* **Manual Wallet Debit Modal:** Persistent warning enforcing Debit-First Manual PG Dashboard Refund SOP (*"Debit customer wallet FIRST, then trigger Normal Refund in PG Dashboard"*).
* **Account Deletion Approval Modal:** Persistent **14-day PG refund / wallet debit warning banner** before confirming permanent anonymization.



### `PRD-138` — Complete Editable Day-1 Seed Defaults `[V1-CORE: Phases 1–4]`

Migration 1 / initial seed script must populate the following editable Day-1 starter defaults (all adjustable anytime by `SUPER_ADMIN` in `/admin` Settings without code deploys):

| Target Table / Key | Parameter / Entity | Locked Starter Seed Default | Editable By |
| --- | --- | --- | --- |
| `cms_and_settings` (`wallet_caps`) | `global_max_wallet_balance_paise` | **`500000` (`₹5,000`)** | `SUPER_ADMIN` |
| `cms_and_settings` (`wallet_caps`) | `type1_low_balance_warning_paise` | **`15000` (`₹150`)** | `SUPER_ADMIN` |
| `cms_and_settings` (`cod_limits`) | `max_cod_order_paise` / `max_open_cod_orders` / `cod_cooldown_seconds` | **`200000` (`₹2,000`)** / **`2` orders** / **`60` seconds** | `SUPER_ADMIN` |
| `delivery_slots` | Morning Subscription Slot (`MORNING_SUB`) | `6:00 AM – 8:00 AM`, `cutoff_time = NULL`, `is_express = false`, `express_modifier_type = 'NONE'` | `SUPER_ADMIN` |
| `delivery_slots` | One-Time Standard Afternoon Slot (`ONE_TIME`) | `12:00 PM – 3:00 PM`, `cutoff_time = 11:00 AM IST`, `is_express = false`, `express_modifier_type = 'NONE'` | `SUPER_ADMIN` |
| `delivery_slots` | One-Time Standard Evening Slot (`ONE_TIME`) | `5:00 PM – 8:00 PM`, `cutoff_time = 4:00 PM IST`, `is_express = false`, `express_modifier_type = 'NONE'` | `SUPER_ADMIN` |
| `delivery_slots` | One-Time Express Slot (`ONE_TIME`) | `Same-Day Express (90–120 Min)`, `cutoff_time = 6:30 PM IST`, `is_express = true`, `express_modifier_type = 'SURCHARGE'`, `express_modifier_paise = 2500` (`₹25`) | `SUPER_ADMIN` |
| `delivery_fee_configs` | `SUBSCRIPTION` Fee Matrix (Alwal / Kompally Starter) | `mov_free_above_paise = 15000` (`₹150`), `grace_buffer_km = 0.20`, `pricing_mode = 'SLABS'`, `slabs_json`: `0–3 km: ₹0`, `3–6 km: ₹15 (1500)`, `6+ km (max_km: null): ₹25 (2500)` | `SUPER_ADMIN` |
| `delivery_fee_configs` | `ONE_TIME` Fee Matrix (Alwal / Kompally Starter) | `mov_free_above_paise = 25000` (`₹250`), `grace_buffer_km = 0.20`, `pricing_mode = 'SLABS'`, `slabs_json`: `0–3 km: ₹15 (1500)`, `3–6 km: ₹25 (2500)`, `6+ km (max_km: null): ₹40 (4000)` | `SUPER_ADMIN` |
| `store_legal_profiles` | Initial Legal Header Seed (Append-Only ID `1`) | `legal_name = 'Sahasra Group'`, `trade_name = 'Eggscellent (A unit of Sahasra Group)'`, `gstin = '36XXXXX0000X1ZX'` (placeholder replaced pre-launch), `fssai_number = '00000000000000'` (placeholder replaced pre-launch), `address_text = 'Old Alwal / Kompally, Secunderabad, Telangana'`, `state_code = '36'` | `SUPER_ADMIN` (append-only) |
| `automation_schedules` | 7 Seeded Cron Jobs | `MORNING_CUTOFF` (`22:00 IST`), `PG_EXPIRY` (`5m`, `15m` timeout), `POD_CLEANUP` (`03:00 IST`, `30d`), `WHATSAPP_OUTBOX` (`2m`), `SHIFT_SHEET_EXPORT` (`05:30 IST` + post-cutoff), `DB_HYGIENE_CLEANUP` (`03:30 IST`), `CAMPAIGN_DISPATCHER` (`2m` poll) | `SUPER_ADMIN` |

---

**End of Part 1 (Sections 1–7).**

**Last Requirement ID Used:** `PRD-138` *(Part 2 will continue seamlessly starting at `PRD-139`.)*

# EGGSCELLENT (`eggscellent-web`) — V1 PRODUCT REQUIREMENTS DOCUMENT (`docs/PRD.md`)

**Part 2 of 2 (Sections 8–14)**

**Continuation:** Continues seamlessly from Part 1 (`PRD-001` – `PRD-138`), starting at `PRD-139`.

---

## 8. Database Schema & Data-Integrity Requirements

### `PRD-139` — Schema Design Standards & Explicit Schema Exclusions `[V1-CORE: Phases 1–4]`

PostgreSQL 15+ (hosted on Supabase Mumbai `ap-south-1`) is the sole transactional source of truth comprising **30 physical tables** in the `public` schema:

* **Monetary Standard:** Every monetary column uses integer **`BIGINT` paise** (`CHECK (>= 0)`, with `CHECK (> 0)` on prices, top-ups, and ledger transaction amounts) paired with database-level sum consistency constraints (`PRD-074`).
* **Primary Keys & Timestamps:** Surrogate UUID primary keys default to `gen_random_uuid()` (no foreign key to `auth.users`). Mutable entities track `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` and `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
* **Explicit Schema Exclusions (Must NOT Exist):**
1. No `address_id` column on `subscriptions` or `subscription_ledger_overrides` (Single Canonical Subscription Address resides solely on `users.subscription_address_id`).
2. No `DISPUTE_HOLD` value in `wallet_txn_enum` (order status tracks disputes; wallet ledger records only real balance movements).
3. No `UNIQUE (partner_id, shift_date, slot_id)` constraint and no `settled_order_ids UUID[]` array column on `shift_cod_settlements` (multi-wave shift reconciliation links via `orders.cod_settlement_id`).
4. No payment gateway fee or MDR deduction columns on `orders` or `wallet_topups` (`PRD-103`).
5. No PostGIS extension or SQL geometry columns (polygon math executes strictly in Workers via modular `@turf/*`).



### `PRD-140` — Group 1: Identity, Sessions & Restrictions (5 Tables) `[V1-CORE: Phases 1–4]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Retention |
| --- | --- | --- | --- |
| 1 | users | id UUID PK DEFAULT gen_random_uuid(), phone TEXT UNIQUE NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$' OR phone ~ '^DEL_[0-9a-f]{16}$'), full_name TEXT NOT NULL DEFAULT '', role user_role_enum NOT NULL DEFAULT 'CUSTOMER' (CUSTOMER, OPERATIONS_STAFF, SUPER_ADMIN, DELIVERY_PARTNER), pin_encrypted TEXT NULL (CHECK NOT NULL when role != 'CUSTOMER'; format v1:<iv>:<ciphertext>), pin_failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (>= 0), pin_locked_until TIMESTAMPTZ NULL, is_active BOOLEAN NOT NULL DEFAULT true, subscription_address_id UUID NULL, cod_blocked BOOLEAN NOT NULL DEFAULT false, whatsapp_bsuid TEXT UNIQUE NULL, terms_accepted_at TIMESTAMPTZ NULL, policy_version_accepted TEXT NULL, marketing_whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false, deletion_requested_at TIMESTAMPTZ NULL, anonymized_at TIMESTAMPTZ NULL, last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_at, updated_at. Composite FK: (id, subscription_address_id) REFERENCES addresses(user_id, id). | idx_users_role_active (role, is_active); partial idx_users_deletion_req (deletion_requested_at) WHERE deletion_requested_at IS NOT NULL AND anonymized_at IS NULL. |
| 2 | `user_sessions` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `token_hash TEXT UNIQUE NOT NULL` (SHA-256 of 32-byte CSPRNG token), `last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `expires_at TIMESTAMPTZ NOT NULL`, `revoked_at TIMESTAMPTZ NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_user_sessions_user_active (user_id) WHERE revoked_at IS NULL`; expired/revoked purged after 7 days. |
| 3 | `otp_challenges` | `id UUID PK DEFAULT gen_random_uuid()`, `phone TEXT NOT NULL`, `otp_hash TEXT NOT NULL`, `attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 3)`, `expires_at TIMESTAMPTZ NOT NULL`, `consumed_at TIMESTAMPTZ NULL`, `request_ip TEXT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_otp_phone_created (phone, created_at DESC)`, `idx_otp_ip_created (request_ip, created_at DESC)`; purged after 24 hours. |
| 4 | `pin_gate_challenges` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `nonce_hash TEXT UNIQUE NOT NULL` (SHA-256), `expires_at TIMESTAMPTZ NOT NULL`, `consumed_at TIMESTAMPTZ NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_pin_gate_user_open (user_id) WHERE consumed_at IS NULL`; purged after 24 hours. |
| 5 | `phone_restriction_hashes` | `phone_hash TEXT PK` (salted HMAC-SHA256 of canonical phone; zero raw PII), `cod_blocked BOOLEAN NOT NULL DEFAULT true`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Primary key lookup on new customer signup. |

### `PRD-141` — Group 2: Addresses, Zones, Slots & Fees (4 Tables) `[V1-CORE: Phases 1–4]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Cardinality |
| --- | --- | --- | --- |
| 6 | `addresses` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, **`UNIQUE (user_id, id)`** (supports composite FK from `users`), `tag TEXT NOT NULL DEFAULT 'Home'`, `recipient_name TEXT NOT NULL`, `flat_floor TEXT NOT NULL`, `building_street TEXT NOT NULL`, `landmark TEXT NULL`, `pincode TEXT NOT NULL`, `lat DOUBLE PRECISION NOT NULL`, `lng DOUBLE PRECISION NOT NULL`, `distance_km NUMERIC(6,2) NOT NULL CHECK (distance_km >= 0)`, `is_serviceable BOOLEAN NOT NULL DEFAULT true`, `service_zone_id UUID NULL FK -> service_zones(id)`, `is_default BOOLEAN NOT NULL DEFAULT false`, `is_deleted BOOLEAN NOT NULL DEFAULT false`, `created_at`, `updated_at`. | Partial `idx_addresses_active (id) WHERE is_deleted = false` (fast zone re-evaluation); `idx_addresses_user_active (user_id) WHERE is_deleted = false`; **Partial Unique Index** `uidx_addresses_one_default ON (user_id) WHERE is_default = true AND is_deleted = false`. |
| 7 | `service_zones` | `id UUID PK DEFAULT gen_random_uuid()`, `name TEXT UNIQUE NOT NULL`, `hub_lat DOUBLE PRECISION NOT NULL`, `hub_lng DOUBLE PRECISION NOT NULL`, `polygon_geojson JSONB NOT NULL`, `is_active BOOLEAN NOT NULL DEFAULT true`, `created_at`, `updated_at`. | `idx_service_zones_active (is_active) WHERE is_active = true`. |
| 8 | `delivery_slots` | `id UUID PK DEFAULT gen_random_uuid()`, `name TEXT NOT NULL`, `slot_type slot_type_enum NOT NULL` (`MORNING_SUB`, `ONE_TIME`), `window_start TIME NOT NULL`, `window_end TIME NOT NULL`, `cutoff_time TIME NULL`, `is_express BOOLEAN NOT NULL DEFAULT false`, `express_modifier_type express_mod_enum NOT NULL DEFAULT 'NONE'` (`NONE`, `SURCHARGE`, `MIN_FLOOR`), `express_modifier_paise BIGINT NOT NULL DEFAULT 0 CHECK (express_modifier_paise >= 0)`, `is_active BOOLEAN NOT NULL DEFAULT true`, `sort_order SMALLINT NOT NULL DEFAULT 0`, `created_at`, `updated_at`. **CHECK:** `(slot_type = 'MORNING_SUB' AND cutoff_time IS NULL) OR (slot_type = 'ONE_TIME' AND cutoff_time IS NOT NULL)`. | **Partial Unique Index** `uidx_one_active_morning_slot ON (slot_type) WHERE slot_type = 'MORNING_SUB' AND is_active = true`. |
| 9 | `delivery_fee_configs` | `id UUID PK DEFAULT gen_random_uuid()`, `applies_to fee_scope_enum UNIQUE NOT NULL` (`SUBSCRIPTION`, `ONE_TIME`), `mov_free_above_paise BIGINT NOT NULL CHECK (>= 0)`, `grace_buffer_km NUMERIC(4,2) NOT NULL DEFAULT 0.20 CHECK (>= 0)`, `pricing_mode fee_mode_enum NOT NULL` (`SLABS`, `BASE_PLUS_KM`), `slabs_json JSONB NOT NULL DEFAULT '[]'`, `base_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `per_km_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `updated_by UUID NULL FK -> users(id)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Exactly 2 configuration rows (`SUBSCRIPTION`, `ONE_TIME`). |

### `PRD-142` — Group 3: Catalog & Subscriptions (4 Tables) `[V1-CORE: Phases 1–4]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Integrity Rules |
| --- | --- | --- | --- |
| 10 | `parent_products` | `id UUID PK DEFAULT gen_random_uuid()`, `slug TEXT UNIQUE NOT NULL`, `name TEXT NOT NULL`, `category TEXT NOT NULL`, `description TEXT NOT NULL`, `batch_number TEXT NOT NULL` (Admin-only), `food_type_symbol TEXT NOT NULL DEFAULT 'NON_VEG' CHECK (food_type_symbol IN ('NON_VEG','VEG'))`, `shelf_life_text TEXT NOT NULL`, `storage_instructions TEXT NOT NULL`, `packer_details TEXT NOT NULL`, `country_of_origin TEXT NOT NULL DEFAULT 'India'`, `compliance_notes TEXT NULL`, `image_url TEXT NOT NULL`, `is_archived BOOLEAN NOT NULL DEFAULT false`, `sort_order SMALLINT NOT NULL DEFAULT 0`, `created_at`, `updated_at`. | `idx_parent_products_active (sort_order) WHERE is_archived = false`. |
| 11 | `product_variants` | `id UUID PK DEFAULT gen_random_uuid()`, `parent_product_id UUID NOT NULL FK -> parent_products(id)`, **`UNIQUE (id, parent_product_id)`** (supports composite FK from `subscriptions`), `label TEXT NOT NULL`, `net_quantity TEXT NOT NULL`, `mrp_paise BIGINT NOT NULL CHECK (mrp_paise > 0)`, `one_time_price_paise BIGINT NOT NULL CHECK (one_time_price_paise > 0 AND one_time_price_paise <= mrp_paise)`, `subscription_price_paise BIGINT NOT NULL CHECK (subscription_price_paise > 0 AND subscription_price_paise <= mrp_paise)`, `hsn_code TEXT NOT NULL DEFAULT '0407'`, `gst_rate_bps SMALLINT NOT NULL DEFAULT 0 CHECK (gst_rate_bps >= 0 AND gst_rate_bps <= 2800)`, `one_time_stock_count INT NULL CHECK (one_time_stock_count >= 0)`, `one_time_in_stock BOOLEAN NOT NULL DEFAULT true`, `subscription_in_stock BOOLEAN NOT NULL DEFAULT true`, `allow_one_time BOOLEAN NOT NULL DEFAULT true`, `allow_subscription BOOLEAN NOT NULL DEFAULT true`, `is_archived BOOLEAN NOT NULL DEFAULT false`, `created_at`, `updated_at`. | `idx_variants_parent_active (parent_product_id) WHERE is_archived = false`. |
| 12 | `subscriptions` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `parent_product_id UUID NOT NULL`, `variant_id UUID NOT NULL`, **Composite FK:** `(variant_id, parent_product_id) REFERENCES product_variants(id, parent_product_id)`, `frequency sub_freq_enum NOT NULL` (`DAILY`, `ALTERNATE_DAYS`, `CUSTOM_WEEKDAYS`), `weekdays_mask SMALLINT[] NULL`, `quantity SMALLINT NOT NULL CHECK (quantity >= 1 AND quantity <= 50)`, `handover_mode handover_enum NOT NULL DEFAULT 'DOORSTEP_DROP'` (`DOORSTEP_DROP`, `HAND_TO_HAND`), `start_date DATE NOT NULL`, `status sub_status_enum NOT NULL DEFAULT 'ACTIVE'` (`ACTIVE`, `PAUSED`, `CANCELLED`), `consecutive_skips SMALLINT NOT NULL DEFAULT 0 CHECK (consecutive_skips >= 0)`, `last_skip_date DATE NULL`, `created_at`, `updated_at`. **CHECK:** `frequency != 'CUSTOM_WEEKDAYS' OR (weekdays_mask IS NOT NULL AND cardinality(weekdays_mask) > 0)`. *(No `address_id` column.)* | **Partial Unique Index** `uidx_one_sub_per_parent ON (user_id, parent_product_id) WHERE status IN ('ACTIVE', 'PAUSED')`; `idx_subs_active_cutoff (user_id, start_date) WHERE status = 'ACTIVE'`. |
| 13 | `subscription_ledger_overrides` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `delivery_date DATE NOT NULL`, `subscription_id UUID NULL FK -> subscriptions(id)`, `variant_id UUID NOT NULL FK -> product_variants(id)`, `handover_mode handover_enum NOT NULL DEFAULT 'DOORSTEP_DROP'`, `override_type override_enum NOT NULL` (`SKIP`, `QTY_CHANGE`, `ONE_TIME_ADDON`), `pricing_tier pricing_tier_enum NOT NULL DEFAULT 'SUBSCRIPTION'` (`SUBSCRIPTION`, `ONE_TIME`), `quantity SMALLINT NOT NULL CHECK (quantity >= 0 AND quantity <= 50)`, `is_materialized BOOLEAN NOT NULL DEFAULT false`, `created_at`, `updated_at`. **Type CHECKs:** `(override_type = 'SKIP' AND subscription_id IS NOT NULL AND quantity = 0) OR (override_type = 'QTY_CHANGE' AND subscription_id IS NOT NULL AND quantity >= 1) OR (override_type = 'ONE_TIME_ADDON' AND subscription_id IS NULL AND quantity >= 1)`. *(No `address_id` column.)* | **Split Partial Unique Indexes:** (1) `uidx_override_sub_date ON (subscription_id, delivery_date) WHERE subscription_id IS NOT NULL AND is_materialized = false`; (2) `uidx_override_addon_date ON (user_id, delivery_date, variant_id) WHERE subscription_id IS NULL AND is_materialized = false`. Also `idx_overrides_date_unmat (delivery_date, user_id) WHERE is_materialized = false`. |

### `PRD-143` — Group 4: Wallet & Top-Ups (3 Tables) `[V1-CORE: Phases 1–4]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Integrity Rules |
| --- | --- | --- | --- |
| 14 | `wallets` | `user_id UUID PK FK -> users(id)`, `available_balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (available_balance_paise >= 0)`, `locked_balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (locked_balance_paise >= 0)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | 1-to-1 with `users`; mutated strictly by atomic `public.rpc_*` functions. |
| 15 | `wallet_transactions` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `order_id UUID NULL FK -> orders(id)`, `txn_type wallet_txn_enum NOT NULL` (`TOPUP`, `LOCK`, `RELEASE`, `SETTLE_DEBIT`, `REFUND_CREDIT`, `DISPUTE_DEDUCT`, `ADMIN_CREDIT`, `ADMIN_DEBIT`), `amount_paise BIGINT NOT NULL CHECK (amount_paise > 0)`, `available_after_paise BIGINT NOT NULL CHECK (>= 0)`, `locked_after_paise BIGINT NOT NULL CHECK (>= 0)`, `reason TEXT NOT NULL`, `external_ref TEXT NULL`, `actor_user_id UUID NULL FK -> users(id)`, `idempotency_key TEXT UNIQUE NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Append-only double-entry ledger; `idx_wtxn_user_created (user_id, created_at DESC)`, `idx_wtxn_order (order_id) WHERE order_id IS NOT NULL`. |
| 16 | `wallet_topups` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `amount_paise BIGINT NOT NULL CHECK (amount_paise > 0)`, `pg_order_id TEXT UNIQUE NULL`, `pg_payment_id TEXT UNIQUE NULL`, `status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','EXPIRED','FAILED'))`, `idempotency_key TEXT UNIQUE NOT NULL`, `expires_at TIMESTAMPTZ NOT NULL`, `created_at`, `updated_at`. | `idx_wallet_topups_pending_expiry (expires_at) WHERE status = 'PENDING'`; `idx_wallet_topups_user_pending (user_id) WHERE status = 'PENDING'`. |

### `PRD-144` — Group 5: Orders, Bills & COD Settlements (5 Tables) `[V1-CORE: Phases 1–4]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Integrity Rules |
| --- | --- | --- | --- |
| 17 | `orders` | `id UUID PK DEFAULT gen_random_uuid()`, `order_number TEXT UNIQUE NOT NULL CHECK (order_number ~ '^EG-[0-9]{2}[A-L][2-9A-HJ-KM-NP-Z]{4}$')`, `invoice_number TEXT UNIQUE NULL`, `store_legal_profile_id SMALLINT NULL FK -> store_legal_profiles(id)`, `user_id UUID NOT NULL FK -> users(id)`, `source order_source_enum NOT NULL` (`WEB`, `WHATSAPP`, `SUBSCRIPTION_CRON`, `ADMIN_MANUAL`), `order_type order_type_enum NOT NULL` (`MORNING_SUBSCRIPTION`, `ONE_TIME`), `delivery_date DATE NOT NULL`, `slot_id UUID NOT NULL FK -> delivery_slots(id)`, `assigned_partner_id UUID NULL FK -> users(id)`, `route_sequence SMALLINT NULL`, `handover_mode handover_enum NOT NULL`, `payment_mode payment_mode_enum NOT NULL` (`WALLET`, `ONLINE_PG`, `COD`, `PAID_OFFLINE`), `payment_status payment_status_enum NOT NULL` (`PENDING_PAYMENT`, `PENDING_COD`, `LOCKED`, `PAID`, `PAID_COD`, `DISPUTED_HOLD`, `REFUNDED`, `PARTIALLY_REFUNDED`, `FAILED`), `status order_status_enum NOT NULL` (`PENDING_PAYMENT`, `CONFIRMED`, `ASSIGNED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `DISPUTED_HOLD`, `CANCELLED`, `FAILED_UNDELIVERED`, `EXPIRED`), `address_snapshot JSONB NOT NULL`, `subtotal_paise BIGINT NOT NULL CHECK (>= 0)`, `delivery_fee_paise BIGINT NOT NULL CHECK (>= 0)`, `exempt_total_paise BIGINT NOT NULL CHECK (>= 0)`, `taxable_total_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `cgst_total_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `sgst_total_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `total_amount_paise BIGINT NOT NULL CHECK (>= 0)`, `locked_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `pg_order_id TEXT UNIQUE NULL`, **`pg_payment_id TEXT UNIQUE NULL`**, `expires_at TIMESTAMPTZ NULL`, `stock_deducted_at TIMESTAMPTZ NULL`, `stock_restored_at TIMESTAMPTZ NULL`, `pod_storage_path TEXT NULL`, `pod_uploaded_at TIMESTAMPTZ NULL`, `pod_source TEXT NULL CHECK (pod_source IN ('CAMERA','GALLERY'))`, **`pod_gps_distance_m INT NULL CHECK (pod_gps_distance_m >= 0)`**, `pod_purged_at TIMESTAMPTZ NULL`, `failure_fault TEXT NULL CHECK (failure_fault IN ('COMPANY','CUSTOMER'))`, `failure_reason TEXT NULL`, `dispute_deducted_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `dispute_resolved_at TIMESTAMPTZ NULL`, `cod_settlement_id UUID NULL FK -> shift_cod_settlements(id)`, `version INT NOT NULL DEFAULT 1`, `idempotency_key TEXT UNIQUE NOT NULL`, `delivered_at TIMESTAMPTZ NULL`, `created_at`, `updated_at`. **Sum CHECKs:** `total_amount_paise = subtotal_paise + delivery_fee_paise` AND `total_amount_paise = exempt_total_paise + taxable_total_paise + cgst_total_paise + sgst_total_paise`. | `idx_orders_ops_queue (delivery_date, slot_id, status)`, `idx_orders_partner_shift (assigned_partner_id, delivery_date, slot_id) WHERE assigned_partner_id IS NOT NULL`, `idx_orders_user_history (user_id, created_at DESC)`, `idx_orders_pending_expiry (expires_at) WHERE status = 'PENDING_PAYMENT'`, `idx_orders_pod_purge (COALESCE(dispute_resolved_at, delivered_at, pod_uploaded_at)) WHERE pod_storage_path IS NOT NULL AND pod_purged_at IS NULL AND status != 'DISPUTED_HOLD'`, `idx_orders_gst_export (delivered_at, id) WHERE invoice_number IS NOT NULL`, `idx_orders_cod_unsettled (assigned_partner_id, delivery_date, slot_id) WHERE payment_mode = 'COD' AND status = 'DELIVERED' AND cod_settlement_id IS NULL`. |
| 18 | `order_items` | `id UUID PK DEFAULT gen_random_uuid()`, `order_id UUID NOT NULL FK -> orders(id)`, `variant_id UUID NOT NULL FK -> product_variants(id)`, **`UNIQUE (order_id, variant_id)`**, `product_name_snapshot TEXT NOT NULL`, `variant_label_snapshot TEXT NOT NULL`, `net_quantity_snapshot TEXT NOT NULL`, `hsn_code_snapshot TEXT NOT NULL`, `gst_rate_bps_snapshot SMALLINT NOT NULL CHECK (>= 0)`, `batch_number_snapshot TEXT NOT NULL`, `mrp_paise_snapshot BIGINT NOT NULL CHECK (> 0)`, `unit_price_paise BIGINT NOT NULL CHECK (> 0)`, `quantity SMALLINT NOT NULL CHECK (quantity >= 1)`, `oos_refunded_qty SMALLINT NOT NULL DEFAULT 0 CHECK (oos_refunded_qty >= 0 AND oos_refunded_qty <= quantity)`, `exempt_amount_paise BIGINT NOT NULL CHECK (>= 0)`, `taxable_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `cgst_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `sgst_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (>= 0)`, `line_total_paise BIGINT NOT NULL CHECK (>= 0)`. | `idx_order_items_order (order_id)`. |
| 19 | `invoice_counters` | `fy_code TEXT PK` (4-digit IST Financial Year e.g. `2627`), `last_number INT NOT NULL DEFAULT 0 CHECK (last_number >= 0)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Upserted atomically strictly inside `rpc_complete_order_delivery`. |
| 20 | `store_legal_profiles` | `id SMALLSERIAL PK`, `legal_name TEXT NOT NULL`, `trade_name TEXT NOT NULL`, `gstin TEXT NOT NULL`, `fssai_number TEXT NOT NULL`, `address_text TEXT NOT NULL`, `state_code TEXT NOT NULL DEFAULT '36'`, `effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `created_by UUID NULL FK -> users(id)`. | Append-only legal profile versioning; latest row stamped on delivered orders. |
| 21 | `shift_cod_settlements` | `id UUID PK DEFAULT gen_random_uuid()`, `partner_id UUID NOT NULL FK -> users(id)`, `shift_date DATE NOT NULL`, `slot_id UUID NOT NULL FK -> delivery_slots(id)`, `calculated_cod_paise BIGINT NOT NULL CHECK (>= 0)`, `collected_cod_paise BIGINT NOT NULL CHECK (>= 0)`, `status TEXT NOT NULL CHECK (status IN ('RECONCILED','SHORTFALL'))`, `shortfall_note TEXT NULL`, `settled_by UUID NOT NULL FK -> users(id)`, `settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. *(No unique constraint on `(partner_id, shift_date, slot_id)`; no `UUID[]` array.)* | `idx_cod_settlements_shift (partner_id, shift_date, slot_id)`. |

### `PRD-145` — Group 6: Automation, Notifications, Grievances, CMS, Audit & WhatsApp (9 Tables) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| # | Table Name | Critical Columns, Data Types, Keys & Constraints | Indexes & Retention |
| --- | --- | --- | --- |
| 22 | `grievances` | `id UUID PK DEFAULT gen_random_uuid()`, `reference_number TEXT UNIQUE NOT NULL` (`GRV-{YY}{M}{NNN}`), `user_id UUID NOT NULL FK -> users(id)`, `order_id UUID NULL FK -> orders(id)`, `issue_category TEXT NOT NULL`, `customer_note TEXT NOT NULL`, `recorded_copy_snapshot JSONB NOT NULL`, `status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED'))`, `resolution_note TEXT NULL`, `acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `resolved_at TIMESTAMPTZ NULL`, `resolved_by UUID NULL FK -> users(id)`. | `idx_grievances_user_status (user_id, status)`. |
| 23 | `automation_schedules` | `job_key TEXT PK` (7 seeded rows: `MORNING_CUTOFF`, `PG_EXPIRY`, `POD_CLEANUP`, `WHATSAPP_OUTBOX`, `SHIFT_SHEET_EXPORT`, `DB_HYGIENE_CLEANUP`, `CAMPAIGN_DISPATCHER`), `is_enabled BOOLEAN NOT NULL DEFAULT true`, `run_time_ist TIME NULL`, `interval_minutes SMALLINT NULL`, `config_json JSONB NOT NULL DEFAULT '{}'`, `locked_until TIMESTAMPTZ NULL`, `lock_token UUID NULL`, `last_run_at TIMESTAMPTZ NULL`, `last_completed_delivery_date DATE NULL`, `last_status TEXT NULL CHECK (last_status IN ('SUCCEEDED','FAILED','RUNNING'))`, `last_error TEXT NULL`, `updated_by UUID NULL FK -> users(id)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Polled every 2 minutes by Standalone Cron Worker. |
| 24 | `notification_campaigns` | `id UUID PK DEFAULT gen_random_uuid()`, `name TEXT NOT NULL`, `channel TEXT NOT NULL CHECK (channel IN ('IN_APP','WHATSAPP','BOTH'))`, `template_name TEXT NULL`, `message_body TEXT NOT NULL`, `filter_json JSONB NOT NULL`, `schedule_type TEXT NOT NULL CHECK (schedule_type IN ('INSTANT','ONCE','RECURRING_DAILY'))`, `scheduled_date DATE NULL`, `run_time_ist TIME NULL`, `is_enabled BOOLEAN NOT NULL DEFAULT true`, `last_run_ist_date DATE NULL`, `created_by UUID NOT NULL FK -> users(id)`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. **CHECK:** `schedule_type != 'ONCE' OR scheduled_date IS NOT NULL`. | `idx_campaigns_enabled (is_enabled, schedule_type) WHERE is_enabled = true`. |
| 25 | `notification_outbox` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `phone TEXT NOT NULL`, `category TEXT NOT NULL CHECK (category IN ('TRANSACTIONAL','MARKETING'))`, `template_name TEXT NOT NULL`, `template_vars JSONB NOT NULL DEFAULT '{}'`, `status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PROCESSING','SENT','FAILED','SKIPPED_OPT_OUT','SKIPPED_RESTORE'))`, `processing_started_at TIMESTAMPTZ NULL`, `attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0)`, `next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `provider_msg_id TEXT NULL`, `last_error TEXT NULL`, `idempotency_key TEXT UNIQUE NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_outbox_pending (next_retry_at, created_at) WHERE status = 'PENDING'`; `idx_outbox_stale (processing_started_at) WHERE status = 'PROCESSING'`; terminal rows purged after 30 days. |
| 26 | `user_notifications` | `id UUID PK DEFAULT gen_random_uuid()`, `user_id UUID NOT NULL FK -> users(id)`, `title TEXT NOT NULL`, `body TEXT NOT NULL`, `link_url TEXT NULL`, `is_read BOOLEAN NOT NULL DEFAULT false`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_user_notifs_unread (user_id, created_at DESC) WHERE is_read = false`. |
| 27 | `cms_and_settings` | `key TEXT PK`, `value_json JSONB NOT NULL`, `updated_by UUID NULL FK -> users(id)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Stores `wallet_caps`, `cod_limits`, `cms_banners`, `consumer_care_profile`, and the 6 policy Markdown documents. |
| 28 | `security_audit_logs` | `id BIGSERIAL PK`, `actor_user_id UUID NULL FK -> users(id)`, `actor_role TEXT NULL`, `action TEXT NOT NULL`, `target_type TEXT NOT NULL`, `target_id TEXT NULL`, `metadata_json JSONB NOT NULL DEFAULT '{}'` (redacted), `ip_address TEXT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Append-only; `idx_audit_created (created_at DESC)`, `idx_audit_target (target_type, target_id)`; purged after 366 days. |
| 29 | `whatsapp_sessions` | `id UUID PK DEFAULT gen_random_uuid()`, `phone TEXT NULL`, `whatsapp_bsuid TEXT UNIQUE NULL`, `user_id UUID NULL FK -> users(id)`, `step TEXT NOT NULL`, `state_json JSONB NOT NULL DEFAULT '{}'`, `expires_at TIMESTAMPTZ NOT NULL` (30 min), `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | `idx_wa_sessions_phone (phone) WHERE phone IS NOT NULL`; expired rows purged after 24 hours. |
| 30 | `whatsapp_webhook_events` | `wamid TEXT PK`, `received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. | Deduplicates Meta retries; purged after 14 days. |

### `PRD-146` — Complete Catalog of All 25 `public.rpc_*` Database Functions `[V1-CORE: Phases 1–4]`

All 25 functions live in the `public` schema, declare **`SECURITY INVOKER`** and **`SET search_path = ''`**, and are executed exclusively by Cloudflare Workers via `service_role`:

| # | Function Name | Core Atomic Responsibility |
| --- | --- | --- |
| 1 | `rpc_calculate_order_quote` | Single source of truth computing live item totals, grace-buffer distance, MOV waiver, Express modifier, and GST/exempt splits (`PRD-075`, `PRD-078`). |
| 2 | `rpc_verify_otp_challenge` | Locks `otp_challenges FOR UPDATE`, validates hash/expiry/attempts (`<= 3`), upserts `users` + `wallets` atomically, applies `phone_restriction_hashes` (`cod_blocked`), creates `user_sessions` (for customers) or `pin_gate_challenges` (for staff/admin/rider). |
| 3 | `rpc_claim_pin_attempt` | Locks `users FOR UPDATE`, verifies `is_active = true`, checks `pin_locked_until > NOW()` (`423`), resets expired lock (`attempts = 0`), increments `pin_failed_attempts`, sets 15-min lockout on attempt #5 while returning `pin_encrypted` for Worker decryption. |
| 4 | `rpc_complete_pin_login` | Verifies unconsumed `pin_gate_challenges`, resets `pin_failed_attempts = 0` and `pin_locked_until = NULL`, stamps `consumed_at = NOW()`, mints 4h/12h `user_sessions`, writes audit log. |
| 5 | `rpc_checkout_one_time` | Unified Web + WhatsApp checkout: checks `idempotency_key`, locks sorted `variant_id`s + `wallets`, enforces active parent/variant, `is_serviceable`, `delivery_date` bounds, today-only slot cutoff, COD/PG caps, `expected_total_paise` match, decrements stock, locks wallet / creates `PENDING_PAYMENT`, 5-try `EG-{YY}{M}{XXXX}` collision retry. |
| 6 | `rpc_confirm_pg_order` | Locks `orders` (or `wallet_topups`) `FOR UPDATE`, validates `captured` + `INR` + exact paise, confirms `PENDING_PAYMENT` -> `CONFIRMED`/`PAID`, OR auto-credits late/duplicate captured payments to `wallets.available_balance_paise` (flagging `ORPHANED_PAYMENT_DELETED_USER` if anonymized). |
| 7 | `rpc_expire_pending_pg_orders` | Locks expired `PENDING_PAYMENT` orders `FOR UPDATE`, transitions to `EXPIRED`, restores `one_time_stock_count` once (`stock_deducted_at IS NOT NULL AND stock_restored_at IS NULL`), and expires stale `PENDING` `wallet_topups`. |
| 8 | `rpc_upsert_ledger_override` | Acquires per-user advisory lock, verifies IST cutoff (`423 CUTOFF_PASSED` on `D+1`), blocks same-variant `ONE_TIME_ADDON` when an active subscription is scheduled on that date, upserts `SKIP`/`QTY_CHANGE`/`ONE_TIME_ADDON`. |
| 9 | `rpc_pause_or_cancel_subscription` | Updates subscription status, deletes unmaterialized `SKIP`/`QTY_CHANGE` rows, and (when remaining active subs hit `0`) enforces `orphan_addon_action` (`CANCEL` or `KEEP_ONE_TIME`). |
| 10 | `rpc_update_subscription_address` | Atomically updates `users.subscription_address_id` to a verified serviceable address belonging to that user. |
| 11 | `rpc_run_morning_cutoff_batch` | Processes a keyset batch (`user_id > cursor`, 10 Free / 25 Paid) under per-user advisory locks: evaluates subs + overrides, handles all-OOS/all-`SKIP`/unserviceable with 0 skip increment, applies All-or-Nothing skip + `last_skip_date` + 3-skip auto-pause, creates `CONFIRMED` morning orders (5-try order number retry), marks overrides materialized, queues Type 2 alerts (`LOW_BAL_T2`). |
| 12 | `rpc_complete_order_delivery` | Locks `orders FOR UPDATE`, verifies live `assigned_partner_id` and DB `pod_storage_path IS NOT NULL`, settles wallet escrow or marks `PAID_COD`, atomically upserts `invoice_counters` (`EG/{FY}/{NNNNN}`), stamps `store_legal_profile_id` and `delivered_at`. |
| 13 | `rpc_settle_shift_cod` | Rejects with `409 OPEN_SHIFT_ORDERS` if any order in `(partner, date, slot)` is `ASSIGNED`/`OUT_FOR_DELIVERY`; sums unsettled `DELIVERED` COD orders, inserts `shift_cod_settlements`, stamps `orders.cod_settlement_id`. |
| 14 | `rpc_admin_mark_order_oos` | Locks `orders FOR UPDATE` (pre-`DELIVERED`), branches across all 4 payment modes, updates `oos_refunded_qty` & totals, auto-promotes to Total OOS (`CANCELLED`) if remaining qty reaches `0`, never restores `one_time_stock_count`, logs audit entry. |
| 15 | `rpc_admin_cancel_order` | Locks `orders FOR UPDATE` (`CONFIRMED`/`ASSIGNED` only), branches across all 4 payment modes, optionally restores stock once, requires `reason`, logs audit entry. |
| 16 | `rpc_admin_create_manual_order` | Upserts unregistered callers (`users` + `wallets`) by canonical `+91` phone, enforces role limits (`COD` vs `PAID_OFFLINE` & `₹0` fee), creates `CONFIRMED` order with 5-try `order_number` retry, logs audit entry. |
| 17 | `rpc_resolve_dispute` | Locks `orders FOR UPDATE`, asserts `status = 'DISPUTED_HOLD'`, validates `0..post-OOS total`, executes 4-mode deduction/refund (`DISPUTE_RESOLVE` idempotency), flips to `FAILED_UNDELIVERED`, stamps `dispute_resolved_at` + explicit `payment_status`, logs audit entry. |
| 18 | `rpc_admin_adjust_wallet` | Locks `wallets FOR UPDATE`, enforces `available_balance_paise >= debit` (never touches `locked_balance_paise`), inserts `ADMIN_CREDIT`/`ADMIN_DEBIT` with `idempotency_key` + `reason`, logs audit entry. |
| 19 | `rpc_approve_account_deletion` | Verifies `CUSTOMER` role and zero blockers, cancels subscriptions, revokes sessions/challenges, executes full multi-table PII scrub preserving `{city, pincode, state: "Telangana", state_code: "36"}` on orders, persists `phone_restriction_hashes` if `cod_blocked`, logs audit entry. |
| 20 | `rpc_db_hygiene_cleanup` | Executes batched deletes across all 7 ephemeral/audit tables within `15s` timeout (`PRD-176`) and returns current `pg_database_size(current_database())` bytes for 350 MB Sentry alerting. |
| 21 | rpc_assign_or_reassign_orders | Locks target orders FOR UPDATE, verifies target partner has role = 'DELIVERY_PARTNER' AND is_active = true, assigns CONFIRMED orders to ASSIGNED in bulk (storing nearest-neighbor route_sequence), or executes OUT_FOR_DELIVERY -> ASSIGNED Force Reassign requiring force_reassign = true and matching expected_version (409 STALE_ORDER_VERSION / 409 ALREADY_DELIVERED), incrementing version and writing security_audit_logs. |
| 22 | rpc_fail_order_delivery | Locks orders FOR UPDATE, verifies live assigned_partner_id = caller and status = 'OUT_FOR_DELIVERY'; on COMPANY fault transitions to FAILED_UNDELIVERED with automatic 4-mode refund; on CUSTOMER fault (mandatory failure_reason) transitions prepaid orders (WALLET, ONLINE_PG, PAID_OFFLINE) to DISPUTED_HOLD or unpaid COD orders directly to FAILED_UNDELIVERED (₹0 financial change). |
| 23 | rpc_archive_variant_with_migration | Locks product_variants and affected subscriptions FOR UPDATE; blocks soft-archiving (is_archived = true) if any ACTIVE/PAUSED subscriptions exist unless an active, non-archived migrate_to_variant_id (under the same parent_product_id with allow_subscription = true) is provided, atomically migrating affected subscriptions and unmaterialized overrides and logging to security_audit_logs. |
| 24 | rpc_fanout_campaign | Executes 100% SQL audience resolution from notification_campaigns.filter_json (avoiding PostgREST 1,000-row truncation), inserting user_notifications (for IN_APP/BOTH) and notification_outbox rows (for WHATSAPP/BOTH, filtering strictly to marketing_whatsapp_opt_in = true AND anonymized_at IS NULL for marketing category) with deterministic idempotency keys and stamping last_run_ist_date. |
| 25 | rpc_claim_outbox_batch | Atomically claims up to p_limit (10 Free / 25 Paid) eligible PENDING rows (next_retry_at <= NOW()) via FOR UPDATE SKIP LOCKED, flips opted-out or anonymized MARKETING rows directly to SKIPPED_OPT_OUT, transitions claimable rows to PROCESSING with processing_started_at = NOW(), and recovers stale PROCESSING rows (> 10 min: requeue TRANSACTIONAL if attempts < 3; mark MARKETING as FAILED for Sentry alert). |

### `PRD-147` — Mandatory Row & Advisory Locking Discipline `[V1-CORE: Phases 1–4]`

To prevent deadlocks and race conditions across concurrent requests and background ticks, every RPC must strictly follow these locking rules:

1. **Sorted Variant Locks (`rpc_checkout_one_time`):** Always lock requested `product_variants` rows in ascending `id` order (`ORDER BY id FOR UPDATE`) before locking `wallets` (`FOR UPDATE`).
2. **Order Row Serialization (`orders FOR UPDATE`):** Mandatory entry lock inside `rpc_confirm_pg_order`, `rpc_expire_pending_pg_orders`, `rpc_assign_or_reassign_orders` (bulk assign and Force Reassign), POD upload path persistence, `rpc_complete_order_delivery`, `rpc_fail_order_delivery`, `rpc_admin_mark_order_oos`, `rpc_admin_cancel_order`, and `rpc_resolve_dispute`.
3. **Atomic Invoice Upsert:** Lock `invoice_counters` row strictly via `INSERT ... ON CONFLICT (fy_code) DO UPDATE` as the final step of `rpc_complete_order_delivery`.
4. **Per-User Subscription Lock:** Both `rpc_upsert_ledger_override` and `rpc_run_morning_cutoff_batch` must acquire `pg_advisory_xact_lock(hashtext('user_sub:' || user_id::text))` before reading or mutating subscription/override rows.
5. **Cross-Batch Cron Lease:** `automation_schedules` coordinates multi-batch jobs using a 5-minute lease (`locked_until`, `lock_token`), updating `last_completed_delivery_date` strictly after all eligible users finish.
6. **Outbox Claim Lock:** Standalone Cron Worker claims `notification_outbox` rows via `FOR UPDATE SKIP LOCKED` into `PROCESSING` with `processing_started_at = NOW()`.
7. **Auth Race Locks:** `rpc_claim_pin_attempt` locks `users FOR UPDATE`; `rpc_verify_otp_challenge` locks `otp_challenges FOR UPDATE`.

### `PRD-148` — Repeatable `lockdown.sql` Permission & Timeout Specification `[V1-CORE: Phases 1–4]`

The repository must maintain a single repeatable SQL script (`supabase/migrations/lockdown.sql`, re-applied after every migration and after every Disaster Recovery restore) enforcing:

1. `ENABLE ROW LEVEL SECURITY` on **100% of `public` tables** with **zero permissive policies** for `anon` or `authenticated`.
2. `REVOKE ALL ON ALL TABLES, SEQUENCES, FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;`
3. Global default function revoke (explicitly **without** an `IN SCHEMA public` clause so PostgreSQL's global `PUBLIC` execute grant is stripped): `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`
4. Explicit `service_role` grants so `SECURITY INVOKER` RPCs never hit PostgreSQL `42501` permission errors: `GRANT ALL ON ALL TABLES, SEQUENCES, FUNCTIONS IN SCHEMA public TO service_role;` plus matching `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES, SEQUENCES, FUNCTIONS TO service_role;`
5. Execution timeout guardrail: `ALTER ROLE service_role SET statement_timeout = '15s';`

---

## 9. API Contracts, External Integrations & Canonical Error Code Catalog

### `PRD-149` — Route Handler Architecture, Pagination & Keyset Batch Bounds `[V1-CORE: Phases 1–4]`

* All application state mutations execute strictly through typed Next.js Route Handlers under `src/app/api/*` validated with Zod `.strict()` schemas (no Next.js Server Actions for mutations).
* All UI list endpoints (Orders, Wallet Transactions, Grievances, Audit Logs) enforce cursor/limit pagination: **default 25 rows, maximum 100 rows per page**.
* All bulk export and background scan queries (GSTR-1 CSV export, Morning Shift Sheet export, Service Zone active-address re-evaluation) enforce **keyset pagination at most 500 rows per request** (`WHERE id > cursor ORDER BY id LIMIT 500`) to prevent PostgREST's 1,000-row silent truncation. Packing Summary aggregation and Notification Campaign audience fan-out execute 100% inside SQL.

### `PRD-150` — API Route Inventory: Authentication & Customer Storefront `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| Method & Route | Auth / Role | Key Request / Response Contract | Rate / Size / Notes |
| --- | --- | --- | --- |
| `POST /api/auth/otp/request` | Public | In: `{ phone, turnstile_token }`; Out: `{ challenge_id, dev_otp? }` (`dev_otp` strictly in `development`) | 2 KB cap; WAF + Turnstile + Postgres limits |
| `POST /api/auth/otp/verify` | Public | In: `{ challenge_id, phone, otp }`; Out: `{ pin_required, role, redirect_to }` + sets session or PIN gate cookie | 2 KB cap; max 3 tries per challenge |
| `POST /api/auth/pin/verify` | PIN Gate Cookie | In: `{ pin }` (6 digits); Out: `{ role, redirect_to }` + sets session cookie | 1 KB cap; 5 fails trigger 15m `423` lock |
| `POST /api/auth/logout` | Any Authenticated | In: `{ all_devices?: boolean }`; Out: `{ ok: true }` + `Max-Age=0` cookie | Revokes current or all `user_sessions` |
| `GET /api/me` | Public / Optional Session | Out: `{ authenticated, user?, wallet_summary?, unread_notifications? }` | `Cache-Control: private, no-store` |
| `PATCH /api/me` | `CUSTOMER` | In: `{ full_name?, accept_terms?: { policy_version }, marketing_whatsapp_opt_in? }`; Out: `{ user }` | 2 KB cap; logs every `marketing_whatsapp_opt_in` change to `security_audit_logs`; `private, no-store` |
| `GET /api/catalog` | Public | Query: `?category=`; Out: `{ products[] }` (strips `batch_number` & `compliance_notes`) | Edge-cached (`s-maxage=60`, zero `Set-Cookie`) |
| `GET/POST/PATCH/DELETE /api/addresses` | `CUSTOMER` | Create/edit/soft-delete addresses (max 5 active); blocks deleting active subscription flat | 4 KB cap; `@turf/*` validation (`422` out of zone) |
| `POST /api/cart/quote` | `CUSTOMER` | In: `{ items[], address_id, slot_id, delivery_date }`; Out: authoritative paise quote | Calls `rpc_calculate_order_quote` |
| `POST /api/checkout/one-time` | `CUSTOMER` | In: `{ items[], address_id, slot_id, delivery_date, handover_mode, payment_mode, expected_total_paise, idempotency_key }`; Out: `{ order, pg_checkout? }` | 16 KB cap; `idempotency_key` required |
| `GET /api/wallet` & `POST /api/wallet/topup` | `CUSTOMER` | Ledger paginated (25/100); top-up `{ amount_paise, idempotency_key }` -> `{ topup_id, pg_checkout }` | Enforces `global_max_wallet_balance` on initiation |
| `GET/POST /api/subscriptions` & `PATCH /api/subscriptions/{id}` & `PUT /api/subscriptions/address` | `CUSTOMER` | Create/pause/resume/cancel (`orphan_addon_action`) & switch canonical flat | Enforces 1-per-parent, Single Canonical Address |
| `GET/PUT /api/subscriptions/ledger` | `CUSTOMER` | Read/edit per-date overrides (`SKIP`, `QTY_CHANGE`, `ONE_TIME_ADDON`) | Per-user advisory lock; `423` post-cutoff `D+1` |
| `GET /api/orders` & `GET /api/orders/{id}/bill` & `GET /api/orders/{id}/pod` | `CUSTOMER` (Own) | Paginated history; HTML Bill data (`409` pre-`DELIVERED`); 5-min signed POD URL | Strict `WHERE user_id = session.userId` (`404` on mismatch) |
| `GET/POST /api/notifications` | `CUSTOMER` | Read `user_notifications` & mark read | `private, no-store` |
| `GET/POST /api/grievances` `[V1-LAUNCH: Phase 5]` | `CUSTOMER` | In: `{ order_id?, issue_category, customer_note, turnstile_token }`; Out: `{ grievance, reference_number }` | Turnstile; max 3 open / 5 per hr |
| `POST/DELETE /api/account/delete-request` | `CUSTOMER` | Request deletion (`POST`, checks all blockers) or cancel pending request (`DELETE`) | Freezes orders/top-ups while pending |

### `PRD-151` — API Route Inventory: Delivery Partner Portal `[V1-CORE: Phases 1–4]`

| Method & Route | Auth / Role | Key Request / Response Contract | Security & Concurrency Rules |
| --- | --- | --- | --- |
| `GET /api/delivery/shifts` | `DELIVERY_PARTNER` | Query: `?date=YYYY-MM-DD&slot_id=`; Out: nearest-neighbor sorted orders | Time-bounded PII: phone/flat only on today's active orders (`PRD-012`) |
| `POST /api/delivery/orders/dispatch` | `DELIVERY_PARTNER` | In: `{ order_ids[] }`; transitions `ASSIGNED -> OUT_FOR_DELIVERY` | Verifies live `assigned_partner_id = caller` on all rows |
| `POST /api/delivery/orders/{id}/pod` | `DELIVERY_PARTNER` | `multipart/form-data` (`file`, `pod_source`, `gps_lat?`, `gps_lng?`) | Streaming 1 MB cap; magic bytes; extensionless upload; saves path in DB |
| `POST /api/delivery/orders/{id}/complete` | `DELIVERY_PARTNER` | In: `{ idempotency_key }`; Out: `{ order_id, invoice_number, delivered_at }` | Reads `pod_storage_path` strictly from DB; atomic `invoice_counters` upsert |
| `POST /api/delivery/orders/{id}/fail` | `DELIVERY_PARTNER` | In: `{ fault: 'COMPANY' OR 'CUSTOMER', reason, idempotency_key }` | Company -> `FAILED_UNDELIVERED` + refund; Customer -> `DISPUTED_HOLD` (prepaid) / `FAILED_UNDELIVERED` (COD) |

### `PRD-152` — API Route Inventory: Admin Control Room & External Webhooks `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| Method & Route | Auth / Role | Key Request / Response Contract | Audit & Operational Rules |
| --- | --- | --- | --- |
| `GET /api/admin/orders` & `/packing-summary` | `OPERATIONS_STAFF` / `SUPER_ADMIN` | 7 tabs + All Orders search, multi-filters, pagination (25/100); SQL packing counts | `private, no-store` |
| `POST /api/admin/orders/assign` & `/force-reassign` | `OPERATIONS_STAFF` / `SUPER_ADMIN` | Bulk assign active partners; Force Reassign requires `force_reassign: true` + `expected_version` | 0s revocation; audited |
| `POST /api/admin/orders/manual` | `OPERATIONS_STAFF` (`COD`) / `SUPER_ADMIN` (`COD`, `PAID_OFFLINE`, `₹0` fee) | Upserts unregistered callers by phone; duplicate Date+Slot alert | Never debits customer wallet; audited |
| `POST /api/admin/orders/{id}/oos` & `/cancel` | `SUPER_ADMIN` only | Partial/Total OOS (never restores stock) & pre-dispatch cancel (optional stock restore) | 4-mode branch; `idempotency_key`; audited |
| `POST /api/admin/disputes/{id}/resolve` | `SUPER_ADMIN` only | In: `{ deduction_paise, note, idempotency_key }` | `DISPUTED_HOLD -> FAILED_UNDELIVERED`; audited |
| `POST /api/admin/wallet/adjust` | `SUPER_ADMIN` only | In: `{ user_id, direction, amount_paise, reason, external_ref?, idempotency_key }` | Debit cannot exceed `available_balance_paise`; audited |
| `GET/POST /api/admin/cod-shifts` | `OPERATIONS_STAFF` / `SUPER_ADMIN` | Query unsettled COD sum; settle wave (`RECONCILED` / `SHORTFALL`) | Blocks `409 OPEN_SHIFT_ORDERS` while shift has open orders |
| `GET /api/admin/orders/filing-summary` & `/gstr1-export` | `SUPER_ADMIN` only | 4-line SQL summary (92d GST / FY ITR-4); 14-col CSV (max 92d, keyset at most 500, escaped) | Logged to `security_audit_logs` |
| `GET /api/admin/orders/shift-sheet` | `OPERATIONS_STAFF` / `SUPER_ADMIN` | Downloads R2 `shift-sheets/{date}.csv` (Launch) or on-demand SQL CSV (Phases 1–4) | Keyset at most 500; CSV-formula-escaped |
| `/api/admin/catalog/*` (incl. photo upload) | `OPERATIONS_STAFF` (stock toggles only) / `SUPER_ADMIN` (full) | Parent/Variant CRUD, soft-archive with `migrate_to_variant_id`, WebP photo upload (`multipart/form-data`) | Revalidates catalog cache on save |
| `/api/admin/zones/*`, `/slots/*`, `/fees/*`, `/cms/*`, `/legal-profiles` | `SUPER_ADMIN` only | GeoJSON validation + active-address re-eval (keyset at most 500); contiguous slabs; append-only legal profile | Audited |
| `GET/POST/PATCH /api/admin/staff` & `POST /api/admin/staff/{id}/reveal-pin` | `SUPER_ADMIN` only | Staff CRUD + customer `cod_blocked`; bulk list omits PINs; reveal-pin returns decrypted PIN | Reveal logs `STAFF_PIN_REVEALED`; edits revoke sessions |
| `GET/PATCH /api/admin/automation` & `POST /api/admin/automation/{job_key}/run` | `SUPER_ADMIN` only | Manage 7 jobs (`target_delivery_date` on `MORNING_CUTOFF`); triggers Cron Worker via private RPC Binding | Audited |
| `/api/admin/campaigns/*` & `/deletions/*` & `/grievances/*` | `SUPER_ADMIN` only | Campaign builder (SQL fan-out + cost preview); Deletion approval; Grievance resolution | Audited |
| `POST /api/webhooks/pg` `[V1-LAUNCH: Phase 5]` | Public (HMAC-SHA256) | Raw-body verified PG events (order confirm, wallet top-up, late/duplicate credit) | Under 5s; zero sync external calls |
| `GET/POST /api/webhooks/whatsapp` `[V1-LAUNCH: Phase 5]` | Public (HMAC-SHA256) | Meta webhook verification (`GET`) & inbound bot events (`POST`, 1 MB cap, 14d `wamid`) | Unified `rpc_checkout_one_time` |

### `PRD-153` — Canonical Error Code Catalog `[V1-CORE: Phases 1–4]`

All API errors return JSON `{ "error": { "code": "<MACHINE_CODE>", "message": "<safe user message>", "details?": {} } }` without exposing SQL stack traces or table names:

| HTTP Status | Machine Error Code | Exact Trigger Condition | Required Client Behavior |
| --- | --- | --- | --- |
| `403` | `ORIGIN_MISMATCH` | Mutating non-webhook request has missing or non-matching `Origin`/`Referer` header | Abort request; surface generic security refresh prompt |
| `403` | `ASSIGNMENT_REVOKED` | Delivery Partner attempts dispatch, POD upload, or completion after Force Reassign or deactivation | Remove order from shift list immediately; reload shift view |
| `404` | `STEALTH_NOT_FOUND` | Unauthenticated or unauthorized access to `/admin/*` or `/delivery/*` (or cross-customer IDOR UUID lookup) | Render standard `not-found.tsx` page with zero login/portal hint |
| `409` | `PRICE_CHANGED` | Client `expected_total_paise` mismatches live `rpc_calculate_order_quote` total | Display updated server quote from `details.fresh_quote` and ask user to re-confirm |
| `409` | `OUT_OF_STOCK` | Variant unavailable or `one_time_stock_count` insufficient under `FOR UPDATE` lock | Highlight out-of-stock line item(s) and prompt cart adjustment |
| `409` | `DUPLICATE_SUBSCRIPTION` | Customer attempts second `ACTIVE`/`PAUSED` subscription for same `parent_product_id` | Redirect/link customer to edit their existing subscription plan |
| `409` | `SUBSCRIPTION_ADDRESS_MISMATCH` | Second subscription selects a flat differing from `users.subscription_address_id` | Prompt user to use their canonical subscription flat or update subscription address globally |
| `409` | `OPEN_SHIFT_ORDERS` | Hub Shift COD settlement attempted while any order in `(partner, date, slot)` is `ASSIGNED`/`OUT_FOR_DELIVERY` | Display list of remaining open orders blocking settlement |
| `409` | `STALE_ORDER_VERSION` | Admin/Staff mutation submitted with outdated `orders.version` | Refresh order card/table state before retrying action |
| `409` | `ALREADY_DELIVERED` | Force Reassign, OOS, or cancel attempted on an order that already committed `DELIVERED` | Refresh order view and display immutable delivered state |
| `409` | `BILL_NOT_AVAILABLE` | `GET /api/orders/{id}/bill` called before `DELIVERED` or when `invoice_number IS NULL` | Disable/hide print button and show delivery-pending message |
| `413` | `PAYLOAD_TOO_LARGE` | Streaming `readBoundedBytes` exceeds route cap (32 KB JSON or 1 MB POD/WhatsApp) | Prompt user to re-compress image or reduce payload size |
| `422` | `OUT_OF_SERVICE_AREA` | Address pin or WhatsApp GPS falls outside all active `service_zones` polygons | Show Alwal/Kompally coverage boundary message |
| `423` | `CUTOFF_PASSED` | Calendar Ledger edit on `D+1` submitted after `MORNING_CUTOFF` IST time | Lock `D+1` day card; direct user to edit `D+2` onward |
| `423` | `PIN_LOCKED` | Staff/Admin/Rider has 5 consecutive failed PIN attempts (`pin_locked_until > NOW()`) | Display remaining lockout countdown or instruct to contact Super Admin |
| `429` | `RATE_LIMITED` | WAF burst limit, Postgres OTP window, or 60-second COD cooldown exceeded | Display retry countdown timer; disable submit button until cooldown expires |
| `503` | `MAINTENANCE_MODE` | Active `MAINTENANCE_MODE` (`STOREFRONT` or `FULL`) blocks the requested route | Render branded maintenance screen (storefront) or allow gateway retry (webhooks) |

*(Additional business validation errors follow the same envelope: `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `402 INSUFFICIENT_WALLET_BALANCE`, `403 COD_BLOCKED`, `409 COD_LIMIT_REACHED`, `409 PENDING_PG_LIMIT`, `422 CAP_EXCEEDED`, `422 COD_MAX_EXCEEDED`, `409 ADDRESS_IN_USE_BY_SUBSCRIPTION`.)*

### `PRD-154` — Server Integration Interfaces (`src/server/integrations/`) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

1. **`IPaymentGateway` (`payment.adapter.ts`):** Methods `createOrder({ receipt, amountPaise, currency, metadata })`, `createPaymentLink(...)`, and `verifyWebhookSignature(rawBody, signatureHeader)`. Phases 1–4 wire `StubPaymentGateway` (simulating instant capture, timeout, and failed events in dev/staging); Phase 5 swaps in the selected live Indian PG adapter with zero domain-layer rewrites.
2. **`IMessagingProvider` (`messaging.adapter.ts`):** Methods `sendSyncOtp({ phone, otp })`, `sendTemplateMessage({ phone, templateName, vars })`, and `verifyWebhookSignature(rawBody, signatureHeader)`. Phases 1–4 wire `StubMessagingProvider` (logging structured redacted output); Phase 5 swaps in Meta Cloud API Direct (or selected BSP).

### `PRD-155` — Payment Gateway Webhook Contract (`POST /api/webhooks/pg`) `[V1-LAUNCH: Phase 5]`

1. Read raw request bytes via `readBoundedBytes` (64 KB cap) **before** JSON parsing and verify signature via constant-time HMAC-SHA256 (`401` on invalid signature).
2. **No 5-Minute Timestamp Rejection:** Never reject legitimate provider retries based on event age; guarantee idempotency permanently via unique `orders.pg_payment_id`, `wallet_topups.pg_payment_id`, and `wallet_transactions.idempotency_key`.
3. Return **`200 OK`** immediately for valid HMAC-verified non-captured events (`payment.failed`, `refund.processed`, `order.paid` duplicates) so the gateway never auto-disables the webhook endpoint.
4. For capture events, strictly assert: (a) payment status is **`captured`**, (b) currency is **`INR`**, (c) `amount_paise` exactly matches the expected order/top-up paise amount, and (d) metadata `purpose` (`ORDER` vs. `WALLET_TOPUP`) + `ref_id` routes to the exact entity.
5. Complete execution in **under 5 seconds** with **zero synchronous outbound API calls** (any customer alerts enqueue in `notification_outbox` inside the DB transaction).

### `PRD-156` — WhatsApp Business Webhook Contract (`POST /api/webhooks/whatsapp`) `[V1-LAUNCH: Phase 5]`

1. Verify raw request bytes via constant-time HMAC-SHA256 (`X-Hub-Signature-256`), allowing up to **1 MB** payload via `readBoundedBytes` (accommodating Meta batch webhook payloads).
2. No 5-minute timestamp cutoff; deduplicate every inbound message atomically via `INSERT INTO whatsapp_webhook_events (wamid) ON CONFLICT DO NOTHING` (14-day retention covering Meta's 7-day retry window).
3. Support WhatsApp Business-Scoped User IDs (`whatsapp_bsuid`): if a webhook payload omits the customer's phone number, persist `whatsapp_bsuid` on `whatsapp_sessions` and prompt the user to type their 10-digit mobile number before invoking `rpc_checkout_one_time`.

---

## 10. Authentication, Authorization, Web Security & Privacy Requirements

### `PRD-157` — Opaque Database-Backed Sessions & Cookie Hardening `[V1-CORE: Phases 1–4]`

* **Zero Supabase Auth / Zero Client DB Keys:** The browser bundle must never contain `NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
* **Token Generation & Hashing:** Sessions mint 32 cryptographically random bytes (`crypto.getRandomValues`), base64url-encoded in the cookie and stored exclusively as **`SHA-256(token)`** in `user_sessions.token_hash`.
* **Environment-Aware Cookie Attributes:**
* **Staging & Production:** `__Host-eg_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`) and `__Host-eg_pin_gate` (`HttpOnly; Secure; SameSite=Strict; Path=/`). (`Path=/` is strictly required by RFC 6265bis for `__Host-` cookies.)
* **Development Only (`APP_ENV === 'development'`):** Plain `eg_session` and `eg_pin_gate` (`HttpOnly; SameSite=Lax/Strict; Path=/`, without `Secure`) strictly so local HTTP LAN smartphone camera testing works on Windows dev machines.


* **Role-Specific TTLs & Throttled Touch:**
* `CUSTOMER`: **7-day idle timeout**, **30-day absolute max expiry**; update `last_seen_at` at most once per **1 hour**.
* `DELIVERY_PARTNER`, `OPERATIONS_STAFF`, `SUPER_ADMIN`: **4-hour idle timeout**, **12-hour absolute max expiry**; update `last_seen_at` at most once per **15 minutes**.


* **Cookie Hygiene:** Entering the PIN gate clears any pre-existing session cookie (preventing customer-to-staff cookie bleed), and any rejected/expired/revoked session emits `Max-Age=0` to clear the stale browser cookie.

### `PRD-158` — Claim-First 2FA Staff/Admin/Rider PIN Architecture `[V1-CORE: Phases 1–4]`

1. After OTP verification for any non-customer role, the backend does **not** mint a `user_sessions` row; it inserts a 5-minute single-use `pin_gate_challenges` row storing `SHA-256(nonce)` and sets `__Host-eg_pin_gate` (`Path=/`).
2. `POST /api/auth/pin/verify` invokes **`rpc_claim_pin_attempt`**, which locks `users FOR UPDATE`, verifies `is_active = true`, checks `pin_locked_until > NOW()` (returning `423 PIN_LOCKED`), resets expired locks (`pin_failed_attempts = 0, pin_locked_until = NULL`), increments `pin_failed_attempts`, sets `pin_locked_until = NOW() + INTERVAL '15 minutes'` if attempt reaches **5**, and still returns `pin_encrypted` on attempt #5 so a valid 5th guess can succeed.
3. The Worker decrypts `pin_encrypted` (`v1:<iv>:<ciphertext>`) using WebCrypto **AES-256-GCM** with `user_id` bound as **Additional Authenticated Data (AAD)** (preventing cross-row ciphertext swaps) and verifies equality using a **portable constant-time comparison helper** (`node:crypto` `timingSafeEqual` with equal-length XOR fallback—safe on both Windows Node.js and Cloudflare Workers).
4. `pin_gate_challenges.consumed_at` is stamped **only** on successful PIN match (`rpc_complete_pin_login`, which also resets `pin_failed_attempts = 0` and `pin_locked_until = NULL` and mints the 4h/12h session) OR on the 5th consecutive failure.
5. `POST /api/admin/staff/{id}/reveal-pin` (`SUPER_ADMIN` only, `Cache-Control: no-store`) is the sole endpoint allowed to decrypt and return a staff PIN, writing `STAFF_PIN_REVEALED` to `security_audit_logs` on every call.
6. Staff PIN edit, role change, deactivation (`is_active = false`), or deletion approval atomically revokes all `user_sessions` and unconsumed `pin_gate_challenges` (`PRD-010`, `PRD-011`).

### `PRD-159` — Mobile OTP Hardening & Four-Layer Bot Defense `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Canonical Phone & Hashing:** Normalize every phone input to `+91[6-9]\d{9}` before rate-limiting or storage. Generate 6-digit CSPRNG OTPs stored strictly as `HMAC-SHA256(OTP_PEPPER, challenge_id || ':' || otp)` with 5-minute TTL and `CHECK (attempts <= 3)`. Requesting a new OTP atomically invalidates all prior unconsumed challenges for that phone.
* **Anti-Enumeration & Mock Kill Switch:** `POST /api/auth/otp/request` returns an identical `200 OK` envelope regardless of whether the phone exists, is staff, or is inactive. Boot and OTP handler must hard-throw a fatal error if `ENABLE_MOCK_OTP === 'true'` whenever `APP_ENV !== 'development'`.
* **Four-Layer Bot & Spend Defense on `/api/auth/otp/request`:**
1. **Cloudflare Free WAF Burst Rule:** 5 requests per 10 seconds per IP.
2. **Cloudflare Turnstile (Free):** Server-verified on every OTP request (and `/api/grievances`), explicitly asserting matching `hostname` and `action`. Development uses Cloudflare's official always-pass test keys—never an `if (!prod)` code bypass.
3. **PostgreSQL Sliding-Window Limits (`otp_challenges`):** Max **3 OTPs per 15 minutes per canonical phone**, **15 per 15 minutes per IP** (accommodating shared Jio/Airtel CGNAT apartments), and a hard ceiling of **6 per 15 minutes per phone** even when Meta returns HTTP 5xx errors (preventing retry storms).
4. **Global Spend Circuit Alert:** Daily count check triggering a Sentry alert if total OTP volume exceeds **500/day**.


* `/api/grievances` additionally enforces Turnstile verification plus max **3 open grievances per user** and **5 submissions per hour**.

### `PRD-160` — Stealth 404, Parallel-Safe RBAC & Object-Level Authorization `[V1-CORE: Phases 1–4]`

As defined in `PRD-009`, `middleware.ts` enforces 0 ms cookie-presence Stealth `404` on `/admin/*` and `/delivery/*`; layouts AND every child Server Component page invoke React `cache()`-wrapped `requireRole()`; and every customer/rider query strictly scopes by `session.userId` (`WHERE user_id = $1` returning `404`, or `WHERE assigned_partner_id = $1` returning `403 ASSIGNMENT_REVOKED`).

### `PRD-161` — Centralized CSRF Guard & Streaming Request Byte Caps `[V1-CORE: Phases 1–4]`

* **Strict Origin/Referer CSRF Guard:** Every `POST`, `PUT`, `PATCH`, and `DELETE` route (excluding HMAC-verified `/api/webhooks/*`) must verify that the `Origin` header (falling back to `Referer` origin only when `Origin` is absent) strictly equals `APP_ORIGIN`. Requests where both `Origin` and `Referer` are missing or mismatched must fail immediately with **`403 ORIGIN_MISMATCH`**.
* **Content-Type Enforcement:** Mutating non-webhook routes require `Content-Type: application/json`, whitelisting `multipart/form-data` **strictly** for `POST /api/delivery/orders/{id}/pod` and `POST /api/admin/catalog/upload-image`.
* **Streaming Body Cap (`readBoundedBytes`):** Never rely solely on `Content-Length` (bypassable via chunked transfer encoding on 128 MB isolates). Read every request body through a streaming byte counter aborting with **`413 PAYLOAD_TOO_LARGE`** at **32 KB** (standard JSON routes) or **1 MB** (POD uploads, product photo uploads, and `/api/webhooks/whatsapp`).

### `PRD-162` — Worker-Proxied Media Uploads, CSV Injection & CMS XSS Defenses `[V1-CORE: Phases 1–4]`

* **Binary Magic-Byte Verification:** Both Rider POD and Admin Product Photo uploads proxy through the Cloudflare Worker, validate binary magic bytes (`FF D8 FF` JPEG, `89 50 4E 47` PNG, `52 49 46 46 ... 57 45 42 50` WebP), reject disguised SVG/HTML/executables (`400`), and force the storage/R2 `Content-Type` strictly from the verified magic bytes (ignoring browser `file.type`). POD files store at extensionless `{date}/{order_id}` (`PRD-108`).
* **CSV Formula Neutralization:** Every cell written to GSTR-1 CSV or Morning Shift Sheet CSV starting with `=`, `+`, `-`, or `@` (including leading whitespace variants) must be prefixed with a single quote (`'`).
* **Sanitized CMS Markdown:** Render all 6 legal policy pages and CMS text blocks via a strict Markdown renderer with raw HTML disabled (`rehype-raw` off) and URL protocols restricted strictly to `https:`, `mailto:`, and `tel:`.

### `PRD-163` — HTTP Security Headers & Non-Nonce CSP `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`
* **Standard Security Headers (Every Response):** `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict same-origin CORS (zero wildcard `*`).
* **Authenticated Cache Control:** All authenticated pages and `/api/*` routes (excluding `GET /api/catalog` and public policy endpoints) must return `Cache-Control: private, no-store` (preventing post-logout back-button PII leaks on shared PCs/phones).
* **Non-Nonce Content Security Policy (Preserving Edge Caching):**
  * `default-src 'self'`
  * `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com <PG_CHECKOUT_DOMAINS>` (add `'unsafe-eval'` **strictly** when `APP_ENV === 'development'`)
  * `style-src 'self' 'unsafe-inline'`
  * `img-src 'self' data: blob: https://media.eggscellent.in <OPENFREEMAP_OSM_CARTO_HOSTS> <SUPABASE_STORAGE_HOST>`
  * `connect-src 'self' https://challenges.cloudflare.com <OPENFREEMAP_OSM_CARTO_HOSTS> <PG_CHECKOUT_DOMAINS> <SENTRY_INGEST_HOST>`
  * `worker-src 'self' blob:` (required by MapLibre GL JS)
  * `frame-src https://challenges.cloudflare.com <PG_CHECKOUT_DOMAINS>`
  * `frame-ancestors 'none'`
  * Deploy in `Content-Security-Policy-Report-Only` mode on Staging first to verify MapLibre, Turnstile (`https://challenges.cloudflare.com`), R2 product media (`https://media.eggscellent.in`), and PG checkout before enforcing in Production.


### `PRD-164` — Privacy, DPDP Compliance, Rider PII Bounds & Log Redaction `[V1-CORE: Phases 1–4]`

* **Time-Bounded Rider PII:** Enforced per `PRD-012`.
* **Consent Audit & Live Opt-Out:** Every `marketing_whatsapp_opt_in` change writes to `security_audit_logs`; the Cron Worker joins `users` at send time and transitions opted-out or anonymized `MARKETING` rows to `SKIPPED_OPT_OUT`.
* **Multi-Table Deletion & Zero-PII Abuse Hash:** Enforced per `PRD-110`.
* **In-India Residency & 1-Year Audit Logs:** Production Supabase pinned to `ap-south-1` (Mumbai); append-only `security_audit_logs` retained **366 days** (satisfying both 180-day CERT-In and 1-year DPDP audit retention).
* **Centralized Log Redactor:** Every console and Sentry serializer must strip OTPs, decrypted PINs, cookie tokens, `Authorization` headers, API secrets, and full street addresses, masking phone numbers as `+91******1234`.

### `PRD-165` — Infrastructure Account Security & Owner Incident Response Playbooks `[V1-LAUNCH: Phase 5]`

* Enable TOTP/Hardware 2FA on GitHub, Cloudflare, Supabase, Domain Registrar, PG Merchant Dashboard, and Meta Business Portfolio. Enable Registrar Lock, DNSSEC, Cloudflare Full (Strict) TLS 1.3, and orange-cloud proxying.
* Maintain documented solo-owner incident playbooks for: (1) **Suspected Data Exposure** (global `user_sessions` revocation, secret rotation, preserve audit logs, **6-hour CERT-In** notification, **72-hour DPBI** readiness); (2) **Staff/Rider Account Compromise** (0s `is_active = false` deactivation, audit inspection, PIN rotation, compensating wallet debit if needed); (3) **Payment Discrepancy** (PG Dashboard reconciliation, Debit-First SOP); (4) **Bot Spike** (1-click Cloudflare Under Attack Mode, pause `WHATSAPP_OUTBOX`); (5) **Bad Deploy** (`wrangler rollback` in under 2 minutes).

---

## 11. Edge Cases, Concurrency, Error Handling & Failure Recovery

### `PRD-166` — Concurrency & Failure Recovery Matrix: Commerce, Payments & Billing (Cases 1–10) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| # | Scenario / Race Condition | Locking, Idempotency & Exact Recovery Behavior |
| --- | --- | --- |
| 1 | **Last-Pack Stock Race (`one_time_stock_count = 1`) & Duplicate Cart Variants** | Reject duplicate `variant_id`s in Zod + `UNIQUE (order_id, variant_id)`. `rpc_checkout_one_time` locks `product_variants` sorted ascending by `id` (`FOR UPDATE`); 1st buyer succeeds (`count -> 0`), 2nd gets `409 OUT_OF_STOCK`. |
| 2 | **Double-Tap Checkout / OTP Verify / Calendar Edit / Dispute Resolve** | Checkout deduplicates via `orders.idempotency_key`; OTP locks `otp_challenges FOR UPDATE` with atomic `users + wallets` upsert; Calendar enforces split partial unique indexes; `rpc_resolve_dispute` locks `orders FOR UPDATE`, asserts `DISPUTED_HOLD`, transitions to `FAILED_UNDELIVERED`, and uses unique wallet key `DISPUTE_RESOLVE_<order_id>`. |
| 3 | **9:59:59 PM Calendar Edit vs. 10:00:00 PM Cutoff** | Both `rpc_upsert_ledger_override` and `rpc_run_morning_cutoff_batch` acquire the same per-user advisory lock (`PRD-147`). Whichever enters first completes atomically; if cutoff finishes first, edit returns `423 CUTOFF_PASSED`. |
| 4 | **Overlapping Cutoff Runs, Post-Midnight Manual Run & Batch Timeouts** | `automation_schedules` 5-min lease (`locked_until`, `lock_token`) blocks overlaps; Cron Worker keyset-batches users (`user_id > cursor`, 10 Free / 25 Paid per RPC); `last_completed_delivery_date` updates only when zero eligible users remain; `subscriptions.last_skip_date` blocks double-skipping; Admin manual trigger accepts `target_delivery_date` (allowing Today before `6:00 AM IST`). |
| 5 | **PG Initiation Timeout (`pg_order_id IS NULL`) & Duplicate PG Payment** | Send Eggscellent `order_id` as PG `receipt`. Idempotent retry sees `pg_order_id IS NULL` and re-calls `IPaymentGateway.createOrder()`. Webhook matches by `pg_order_id` or `order_id`; any second distinct captured `pg_payment_id` for an already-`PAID` order auto-credits Wallet (`LATE_PG_<pg_payment_id>`) + Sentry alert. |
| 6 | **15-Min PG Expiry Cron vs. Late PG Webhook Race** | Both `rpc_expire_pending_pg_orders` and `rpc_confirm_pg_order` lock `orders FOR UPDATE`. Stock restores strictly once (`stock_deducted_at IS NOT NULL AND stock_restored_at IS NULL`). If expiry commits first, late captured webhook credits exact paise to Wallet (`LATE_PG_<pg_payment_id>`) and queues transactional alert. |
| 7 | **Late PG Payment on an Anonymized / Deleted Account** | `rpc_confirm_pg_order` checks `users.anonymized_at IS NOT NULL`; skips dead-wallet credit, logs `ORPHANED_PAYMENT_DELETED_USER` to `security_audit_logs`, and fires Critical Sentry alert for manual PG Dashboard refund. |
| 8 | **Cross-Site PG Redirect Cookie Drop & Valid Non-Captured Webhooks** | Checkout uses embedded PG JS or a `GET` return page (no cross-site `POST` dropping `SameSite=Lax` cookies). Valid HMAC events like `payment.failed` / `refund.processed` return `200 OK` so gateway does not disable webhooks. |
| 9 | April 1 IST Financial Year Rollover on invoice_counters | rpc_complete_order_delivery executes atomic INSERT ... ON CONFLICT (fy_code) DO UPDATE—auto-creating the new FY row (2728, etc.) with zero April 1 crashes and zero gaps on rollback. |
| 10 | **Random `order_number` Collision (`23505`)** | Every order-creation RPC wraps `INSERT INTO orders` in a 5-attempt loop catching `23505` strictly on the `orders.order_number` unique constraint (never swallowing `idempotency_key` collisions), regenerating `{XXXX}`. |

### `PRD-167` — Concurrency & Failure Recovery Matrix: Ops, Delivery, Subscriptions, Crons & Outages (Cases 11–22) `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| # | Scenario / Race Condition | Locking, Idempotency & Exact Recovery Behavior |
| --- | --- | --- |
| 11 | **Sequential Partial OOS Reaching `0` Qty & Post-OOS Dispute** | Partial OOS reducing net order qty to `0` auto-promotes to Total OOS (`CANCELLED`, refunding remaining subtotal + delivery fee; never restoring stock). Subsequent `rpc_resolve_dispute` computes deduction/refund strictly from post-OOS `orders.total_amount_paise` and skips 0-paise ledger inserts. |
| 12 | **Admin Force Reassign vs. Old Rider `DELIVERED` Race** | Both RPCs lock `orders FOR UPDATE`. If Force Reassign commits first, old rider gets `403 ASSIGNMENT_REVOKED`; if `DELIVERED` commits first, Force Reassign gets `409 ALREADY_DELIVERED`. |
| 13 | **Multi-Wave Shift COD Settlement With Open Orders** | `rpc_settle_shift_cod` rejects (`409 OPEN_SHIFT_ORDERS`) while any order in `(partner, date, slot)` is `ASSIGNED`/`OUT_FOR_DELIVERY`; once closed, stamps `orders.cod_settlement_id`, permitting a second wave later in the same shift cleanly. |
| 14 | **Android `(0,0)` Null Island GPS & Routes Exceeding 9 Stops** | `(0,0)` or missing GPS stores `pod_gps_distance_m = NULL` (`INT` column prevents numeric overflow). `/delivery` renders per-stop `Navigate` buttons + optional multi-stop Maps links chunked at most 9 waypoints. |
| 15 | **Concurrent 2FA PIN Brute-Force & Expired Lockout Reset** | `rpc_claim_pin_attempt` locks `users FOR UPDATE`, resets expired locks (`attempts = 0`), increments counter atomically (blocking 20 parallel guesses at #5), and stamps `pin_gate_challenges.consumed_at` only on match or 5th failure. |
| 16 | **Stale `PROCESSING` Outbox Rows & Opted-Out Marketing Loop** | Claimed via `FOR UPDATE SKIP LOCKED`. Stale greater than 10 min: `TRANSACTIONAL` retries (counted toward max 3); `MARKETING` marks `FAILED` + Sentry alert. Opted-out/anonymized `MARKETING` rows actively update to `SKIPPED_OPT_OUT`. Type 2 low-balance alerts deduplicate daily via `LOW_BAL_T2_<user_id>_<ist_date>`. |
| 17 | **Service Zone Shrink / Hub Move Affecting Active Subscribers** | Zone save validates GeoJSON rings and synchronously re-evaluates all active addresses (keyset at most 500) returning affected subscriber count. `MORNING_CUTOFF` skips unserviceable flats with `0` skip increment and alerts Admin + Customer. |
| 18 | **All-OOS / All-`SKIP` Morning Batch & Skipped Orphaned Add-On** | Cutoff skips all-OOS and all-`SKIP` batches without creating an empty/fee-only order and with `0` skip increment. Processed `SKIP` overrides and skipped orphaned `ONE_TIME_ADDON`s flip to `is_materialized = true` so they never loop. |
| 19 | **External Outages (Maps / WhatsApp / PG / 5:50 AM Supabase)** | OpenFreeMap fails over to OSM/CARTO + GPS button; WhatsApp down queues outbox (3 retries) while OTP caps at 6/15m on Meta 5xx; PG down leaves Wallet/COD live; 5:50 AM Supabase outage falls back to `shift-sheets/{date}.csv` in R2 Dashboard (`eggscellent-ops-private`). |
| 20 | **Post-Restore WhatsApp Replay & Re-Exposed RPCs** | Enforced by mandatory Disaster Recovery Runbook (`PRD-170`): re-apply `lockdown.sql` + CI SQL permission test + disable `automation_schedules` + mark restored `PENDING`/`PROCESSING` outbox rows `SKIPPED_RESTORE`. |
| 21 | **WhatsApp BSUID Webhook Omitting Customer Phone** | Bot persists `whatsapp_bsuid` in `whatsapp_sessions` and prompts user to enter their 10-digit mobile number prior to unified `rpc_checkout_one_time`. |
| 22 | **Sole `SUPER_ADMIN` Self-Lockout & Deleted `cod_blocked` Abuser Re-Signup** | Staff API blocks `actor == target` deactivation/demotion and last active `SUPER_ADMIN` removal (plus CLI bootstrap script). Deleted `cod_blocked` accounts write salted HMAC hash to `phone_restriction_hashes`, auto-reapplying `cod_blocked = true` on re-registration. |

### `PRD-168` — Three-State `MAINTENANCE_MODE` Control Matrix `[V1-CORE: Phases 1–4]`

Configured as an environment variable (`OFF`, `STOREFRONT`, or `FULL`) on **both** the Web Worker and Standalone Cron Worker, with **`"keep_vars": true`** in both `wrangler.jsonc` files so deployments never overwrite Dashboard emergency toggles. Evaluated dynamically at request time in `middleware.ts` via `getCloudflareContext().env` (never baked into build-time layouts):

| `MAINTENANCE_MODE` State | Storefront, Cart, Checkout & Customer OTP | `/admin/*` & `/delivery/*` | `/api/webhooks/pg` & `/whatsapp` | Standalone Cron Worker |
| --- | --- | --- | --- | --- |
| **`OFF`** | Normal operation | Normal operation | Normal operation | Normal operation |
| **`STOREFRONT`** | Returns `503 MAINTENANCE_MODE` (branded maintenance page/JSON) | **Active** (Ops/Riders finish shifts) | **Active** (in-flight PG payments settle cleanly) | **Active** |
| **`FULL`** | Returns `503 MAINTENANCE_MODE` | Returns `503 MAINTENANCE_MODE` | Returns **`503`** (triggers automatic PG/Meta retry later) | **Frozen** (exits immediately as no-op) |

### `PRD-169` — Automated Zero-Trust Encrypted Backup Pipeline `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Schedule & Connection:** Daily at **4:00 AM IST** via GitHub Actions Ubuntu runner connecting strictly over Supabase's **IPv4 Supavisor Session Pooler (`port 5432`)** (avoiding IPv6-only direct DB host failure).
* **Command:** `pg_dump --format=custom --schema=public --no-owner --no-privileges` (isolating `public` schema to prevent Supabase internal schema restore collisions).
* **Asymmetric Encryption:** Encrypt every dump with **`age`** using the public key (`AGE_PUBLIC_KEY`) stored in GitHub Secrets. The `age` **private decryption key stays strictly offline** (password manager + printed backup in owner's safe; never uploaded to GitHub or Cloudflare).
* **UTC Filenames & Storage Progression:** Upload as `backups/eggscellent-YYYY-MM-DD-HHMMSSZ.dump.age` (prevents same-day `409` overwrite collisions under R2 Bucket Lock):
* **Dev (Phases 1–4):** GitHub Actions Artifacts (`retention-days: 7`, within 500 MB free quota).
* **Launch (Phase 5):** Private Cloudflare R2 bucket **`eggscellent-backups-private`** using a bucket-scoped Object Read & Write token paired with a **30-day R2 Bucket Lock** (ransomware immutability) and a **31-day R2 Object Lifecycle delete rule**.



### `PRD-170` — Mandatory Disaster Recovery Restore Runbook `[V1-LAUNCH: Phase 5]`

* **Targets:** Backup **RPO at most 24 hours** (0 financial loss via PG Dashboard settlement reconciliation); **RTO 2–4 hours** for full DB restore; **under 2 minutes** for Cloudflare Worker rollback (`wrangler rollback`).
* **Mandatory Step-by-Step DB Restore Sequence:**
1. Set `MAINTENANCE_MODE = FULL` on both Web Worker and Standalone Cron Worker.
2. Download the latest `.dump.age` file from `eggscellent-backups-private`, decrypt locally using the offline `age` private key, and `pg_restore` into a clean Mumbai (`ap-south-1`) Supabase project.
3. **Re-Apply Permissions (Mandatory):** Execute `supabase/migrations/lockdown.sql` (because `--no-privileges` strips `REVOKE`/`GRANT` statements) and run the automated CI SQL Permission Gate confirming zero `anon`/`authenticated` access across all 30 tables and 25 `rpc_*` functions.
4. **Suppress Replayed Alerts (Mandatory):** Set `automation_schedules.is_enabled = false` for `MORNING_CUTOFF` and `WHATSAPP_OUTBOX`, and execute `UPDATE notification_outbox SET status = 'SKIPPED_RESTORE' WHERE status IN ('PENDING', 'PROCESSING');`.
5. Reconcile PG Dashboard captured orders and wallet top-ups from 4:00 AM IST onward using idempotent ledger credits before reopening traffic.
6. Rotate DB credentials if compromised, update Cloudflare Worker Secrets, re-enable automation schedules, and set `MAINTENANCE_MODE = OFF`.



---

## 12. Non-Functional, Infrastructure, Cron & Operational Requirements

### `PRD-171` — Core Technology Stack & Web Worker Runtime `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`
* **Framework & Libraries:** **Next.js 15 (latest stable, App Router, TypeScript)** with classic `middleware.ts` and `images: { unoptimized: true }`, **Tailwind CSS**, **shadcn/ui (Radix)**, **Zod** (`.strict()`), modular server-only `@turf/boolean-point-in-polygon` + `@turf/distance`, client-only **MapLibre GL JS** (`ssr: false`), and `browser-image-compression`.
* **Cloudflare Web Worker:** Built via `@opennextjs/cloudflare` with `nodejs_compat`, `compatibility_date >= 2024-09-23`, and `"keep_vars": true` in `wrangler.jsonc`. Runs on **Workers Free ($0/month, 64 MiB uncompressed bundle)** during Phases 1–4 Dev, upgrading to **Workers Paid ($5/month, 30s HTTP CPU, up to 5m Cron CPU)** prior to Phase 5 public launch.
* **Dev / CI Split:** Local development runs on Windows (`npm run dev`); GitHub Actions Ubuntu Linux runners execute `opennextjs-cloudflare build && deploy`.

### `PRD-172` — Standalone Cron Worker & Seven Seeded Jobs `[V1-CORE: Phases 1–4]`

A lightweight standalone Cloudflare Worker (decoupled from OpenNext so adapter updates cannot break crons) configured with:

* **Single `*/2 * * * *` Cron Trigger** (fits Cloudflare Free's 5-trigger limit and polls all 7 `automation_schedules` jobs).
* **`"workers_dev": false`**, **`"preview_urls": false`**, and **`"keep_vars": true`** (zero public HTTP URL exposure).
* **Private Workers RPC Service Binding (`WorkerEntrypoint`):** Admin's manual **"Run Now"** triggers invoke the Cron Worker exclusively through a private Service Binding from the Web Worker.
* **Quota & Concurrency Hygiene:** Executes 1 bulk outbox claim/update DB RPC per tick, caps outbound Meta API calls at **max 4 parallel fetches**, claims **`LIMIT 10` (Free) / `LIMIT 25` (Paid)** outbox rows and at most 50 POD deletes per tick, executes **at most 1 heavy job per tick** (`MORNING_CUTOFF`, `POD_CLEANUP`, `SHIFT_SHEET_EXPORT`, `DB_HYGIENE_CLEANUP`), and reports every failure directly to Sentry.
* **Seven Seeded Jobs:** `MORNING_CUTOFF` (`22:00 IST`), `PG_EXPIRY` (`5m`, `15m` timeout), `POD_CLEANUP` (`03:00 IST`, `30d`), `WHATSAPP_OUTBOX` (`2m`), `SHIFT_SHEET_EXPORT` (post-cutoff & `05:30 IST`), `DB_HYGIENE_CLEANUP` (`03:30 IST`), and `CAMPAIGN_DISPATCHER` (`2m` poll).

### `PRD-173` — Three-Environment Supabase & Three-R2-Bucket Topology `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

| Environment / Storage Asset | Hosting & Configuration | Quota / Security / Lifecycle Rules |
| --- | --- | --- |
| **Development DB** | Local Docker via Supabase CLI (`supabase start`, `APP_ENV=development`) | 0 hosted cloud slots; daily resets; dev test keys |
| **Staging DB** | Hosted Supabase Free Project #1 (`ap-south-1` Mumbai, `APP_ENV=staging`) | Preview deploys, PG/Meta sandbox webhooks, CI permission tests, DR restore drills |
| **Production DB** | Hosted Supabase Free Project #2 (`ap-south-1` Mumbai, `APP_ENV=production`) | Live customer data & GST bills; provisioned pre-Phase 5; connected strictly via `@supabase/supabase-js` HTTPS (`service_role`) |
| **Private POD Storage** | Supabase Private Storage bucket `pod-photos` (1 GB Free) | Reserved exclusively for POD photos (~3,500 photos at 300 KB); Worker-proxied writes; 5-min signed URL reads; 30-day auto-purge |
| **Dev Product Images** | Supabase Storage (Phases 1–4, zero credit card required) | Compressed WebP at most 150 KB |
| **Launch R2 Bucket #1** | `eggscellent-products-public` (custom domain `media.eggscellent.in`) | Native Cloudflare **R2 Binding** (zero S3 keys in Workers); 10 GB free, $0 egress; immutable cache headers |
| **Launch R2 Bucket #2** | `eggscellent-ops-private` (`shift-sheets/{date}.csv`) | Native Cloudflare **R2 Binding**; zero public access; **2-day lifecycle auto-delete**; **NO bucket lock** (allows 5:30 AM overwrite) |
| **Launch R2 Bucket #3** | `eggscellent-backups-private` (`backups/eggscellent-YYYY-MM-DD-HHMMSSZ.dump.age`) | Bucket-scoped CI Read/Write token; zero public access; **30-day R2 Bucket Lock** + **31-day lifecycle delete rule** |

### `PRD-174` — Edge Caching & Performance Targets `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* Public storefront SSR pages must be 100% session-independent; user state loads client-side via `GET /api/me` (`Cache-Control: private, no-store`).
* Configure a Cloudflare Cache Rule strictly on **`GET /api/catalog`** (`Eligible for cache`, `Respect origin Cache-Control`, `s-maxage=60, stale-while-revalidate=300`, zero `Set-Cookie`).
* **Target Metrics (Launch Scale: 30–150 orders/day, 1–5 riders):** Hyderabad cached catalog TTFB **15–40 ms**, checkout p95 **under 800 ms**, and **0 `HTTP 1102` CPU errors** under a 30-concurrent-user k6 Staging load test.

### `PRD-175` — Explicit Timeouts, Retries & Backoff Matrix `[V1-CORE: Phases 1–4]`

| Component / External Call | Hard Timeout | Retry & Backoff Policy |
| --- | --- | --- |
| PostgreSQL `service_role` query (`statement_timeout`) | `15 seconds` | Batched RPCs prevent timeouts |
| Cloudflare Worker -> Supabase RPC / Read | `6 seconds` (mutations) / `4 seconds` (reads) | 0 automatic mutation retries (client retries with `idempotency_key`); 1 retry on idempotent `GET` |
| Payment Gateway `createOrder()` | `8 seconds` | User retries with same `idempotency_key` (`pg_order_id IS NULL`) |
| Synchronous WhatsApp Login OTP | `6 seconds` | **0 automatic retries** (user clicks Resend after 30s; 6/15m hard cap on Meta 5xx) |
| WhatsApp Outbox Drain (Cron Worker) | 8 seconds per Meta API call | Max 3 attempts with exponential backoff 2m -> 10m -> 30m (TRANSACTIONAL stale retry; MARKETING stale fail + Sentry) |
| Worker -> Supabase Storage POD Upload | `8 seconds` | Rider retries cleanly from preserved client blob to deterministic path |
| Client MapLibre OpenFreeMap Tiles | `4 seconds` | Automatic failover to OSM/CARTO raster tiles + GPS button |

### `PRD-176` — Daily `DB_HYGIENE_CLEANUP` Retention Windows `[V1-CORE: Phases 1–4]`

Executed daily at **3:30 AM IST** via `rpc_db_hygiene_cleanup` (batched deletes within `15s` `statement_timeout`) to keep Supabase Free well within its 500 MB database cap:

* `otp_challenges`: delete rows older than **24 hours**.
* `pin_gate_challenges`: delete rows older than **24 hours**.
* `whatsapp_sessions`: delete expired rows older than **24 hours**.
* `user_sessions`: delete expired or revoked rows older than **7 days**.
* `whatsapp_webhook_events`: delete rows older than **14 days**.
* `notification_outbox`: delete terminal rows (`SENT`, `FAILED`, `SKIPPED_OPT_OUT`, `SKIPPED_RESTORE`) older than **30 days**.
* `security_audit_logs`: delete rows older than **366 days**.

### `PRD-177` — Observability, Sentry Alerting & Quota Thresholds `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

Wire **Sentry Free (5,000 events/month)** into both the Web Worker and Standalone Cron Worker, alerting the Proprietor immediately on:

* Any unhandled HTTP 5xx exception or Cron Worker failure.
* Stale `MARKETING` outbox rows (`> 10 min`) or dead-letter `notification_outbox` `FAILED` count exceeding **10**.
* PG webhook HMAC failures, duplicate PG payment wallet credits, or `ORPHANED_PAYMENT_DELETED_USER`.
* Global daily OTP volume exceeding **500/day**.
* Capacity thresholds checked daily: Database size reaching **350 MB (70% of 500 MB Free)** or private `pod-photos` storage reaching **700 MB (70% of 1 GB Free)**.

### `PRD-178` — Target Repository Directory Structure `[V1-CORE: Phases 1–4]`

```text
eggscellent-web/
├── wrangler.jsonc                   # Web Worker config (nodejs_compat, keep_vars: true, R2 + Cron RPC bindings)
├── open-next.config.ts              # @opennextjs/cloudflare adapter config
├── next.config.ts                   # images: { unoptimized: true }, security & CSP headers
├── supabase/
│   └── migrations/                  # Ordered SQL migrations + repeatable lockdown.sql + starter seed
├── scripts/
│   └── bootstrap-super-admin.ts     # One-time CLI script for initial SUPER_ADMIN + encrypted PIN
├── src/
│   ├── middleware.ts                # Cookie-presence Stealth 404 + dynamic 3-state MAINTENANCE_MODE
│   ├── app/
│   │   ├── (storefront)/            # Session-independent SSR storefront, cart, checkout, subs, wallet, /orders/[id]/bill, /policies/[slug]
│   │   ├── admin/                   # Isolated Admin Control Room (7-tab orders, catalog, disputes, cod-shifts, staff, automation, campaigns, cms, deletions)
│   │   ├── delivery/                # Isolated mobile-first Delivery Partner shift & POD portal
│   │   ├── api/                     # All Route Handlers (Auth, Storefront, Delivery, Admin, Webhooks)
│   │   └── not-found.tsx            # Shared stealth 404 view
│   ├── server/                      # Strictly guarded by `import 'server-only'`
│   │   ├── supabase/                # adminClient.ts (service_role HTTPS only)
│   │   ├── auth/                    # sessions.ts, otp.service.ts, pinCrypto.ts, guards.ts (React cache() requireRole), csrf.ts
│   │   ├── domain/                  # geo.service.ts, checkout.service.ts, subscription.service.ts, delivery.service.ts, export.service.ts, audit.service.ts
│   │   └── integrations/            # payment.adapter.ts (IPaymentGateway + stub), messaging.adapter.ts (IMessagingProvider + stub)
│   ├── shared/                      # Safe for Client + Server: schemas/ (Zod .strict()), types/ (generated DB types), utils/ (money.ts, istTime.ts, csv.ts)
│   └── components/                  # ui/ (shadcn), storefront/, map/ (MapLibre client-only), admin/, delivery/
└── cron-worker/                     # Decoupled Standalone Cron Worker (wrangler.jsonc: */2 trigger, workers_dev: false, preview_urls: false, keep_vars: true, WorkerEntrypoint)

```

---

## 13. Acceptance Criteria & Mandatory Pre-Launch Verification Suites

### `PRD-179` — Core Module Exit Acceptance Criteria (`[V1-CORE: Phases 1–4]`)

Development is complete and ready for Phase 5 cutover only when every module meets these verifiable exit criteria:

1. **Auth & Security:** Customers log in via OTP with unbundled Terms + unchecked-by-default WhatsApp Promo boxes; Staff/Admin/Riders pass OTP + 6-digit PIN (`Path=/` cookies, claim-first lockout at 5, audited `/reveal-pin`, 0s session revocation on edits); `/admin` and `/delivery` return stealth HTTP `404`; `NEXT_PUBLIC_SUPABASE_*` is absent from client JS bundles.
2. **Storefront, Geo & Checkout:** Product pages render the Legal Metrology accordion; MapLibre falls back to OSM/CARTO + GPS button; out-of-zone pins reject (`422`); single Postgres quote RPC matches cart, checkout, and cutoff; One-Time checkout enforces stock locks, `today..today+7` dates, today-only slot cutoff, and COD/PG abuse caps.
3. **Subscriptions, Wallet & Cutoff:** 1 active/paused sub per parent product and Single Canonical Subscription Address enforced; Calendar hides scheduled variants from Add-On picker and locks `D+1` post-cutoff; pausing/cancelling last active sub triggers the Orphaned Add-On modal (One-Time item price + Subscription delivery fee); nightly cutoff runs via batched Cron Worker with All-or-Nothing skip, 3-skip auto-pause, and 0-penalty all-OOS/unserviceable skips.
4. **Admin, Delivery, GST & Hygiene:** 7 Admin Order Tabs + All Orders Search + SQL Packing Summary + Force Reassign + 4-mode OOS/Cancel/Dispute resolution + Multi-Wave Shift COD settlement operate cleanly; Rider POD proxies through Worker and stamps sequential `EG/{FY}/{NNNNN}` + `store_legal_profile_id` strictly on `DELIVERED`; on-demand Bill of Supply, 4-line GST/ITR-4 Summary Card, 14-column GSTR-1 CSV, and 7-job Automation Panel pass end-to-end; Account Deletion scrubs all PII while preserving GST State/Pincode and `phone_restriction_hashes`.

### `PRD-180` — Suite 1: Vitest DB, RLS & `lockdown.sql` Penetration Suite `[V1-CORE: Phases 1–4]`

* **Scenarios:** Execute `SELECT`, `INSERT`, `UPDATE`, `DELETE` across all 30 tables and invoke all 25 `public.rpc_*` functions using Supabase `anon` and `authenticated` roles; inspect `pg_tables` and `information_schema.routine_privileges`; execute every `rpc_*` via `service_role`.
* **Pass Gate:** `0` rows / PostgreSQL `42501` denied across 100% of tables and functions for `anon`/`authenticated`; 100% RLS enabled; 100% `service_role` RPC execution success (no `42501` under `SECURITY INVOKER`).

### `PRD-181` — Suite 2: `Promise.all` Concurrency & Race-Condition Suite `[V1-CORE: Phases 1–4]`

* **Scenarios:** (a) 10 parallel `rpc_checkout_one_time` calls on `one_time_stock_count = 1`; (b) simultaneous 9:59:59 PM `rpc_upsert_ledger_override` + `rpc_run_morning_cutoff_batch`; (c) concurrent Admin "Run Cutoff Now" + Cron Worker cutoff lease race; (d) parallel `rpc_expire_pending_pg_orders` + `rpc_confirm_pg_order` webhook; (e) parallel Force Reassign + old rider `rpc_complete_order_delivery`; (f) 10 parallel wrong PIN guesses against `rpc_claim_pin_attempt`.
* **Pass Gate:** Exactly 1 buyer wins stock (`count = 0`), 9 get `409 OUT_OF_STOCK`; zero double-skips, zero duplicate morning orders, zero double stock restorations, zero negative balances; Force Reassign vs. `DELIVERED` strictly serialized; PIN locks cleanly on attempt #5.

### `PRD-182` — Suite 3: Application Security Suite `[V1-CORE: Phases 1–4]`

* **Scenarios:** Unauthenticated & `CUSTOMER` visits to `/admin` and `/delivery`; Customer A requesting Customer B's `/api/orders/{B}/bill`, `/api/addresses/{B}`, `/api/subscriptions/{B}`; pre-PIN staff calling `/api/delivery/shifts`; mutating `POST` with missing or forged `Origin` header; chunked 2 MB body sent to 32 KB JSON route and 1.5 MB / `.svg`-renamed-to-`.jpg` uploaded to POD route; mass-assignment `{ role: "SUPER_ADMIN" }` payload; deactivated staff reusing cookie; `=CMD|...` customer name exported to GSTR-1 CSV; `<script>` / raw HTML saved in CMS policy.
* **Pass Gate:** Stealth HTTP `404` (no redirects); `404` on all IDOR attempts; `401`/`404` pre-PIN; `403 ORIGIN_MISMATCH`; `413 PAYLOAD_TOO_LARGE` & `400` bad magic bytes; `400` Zod `.strict()` rejection; `401` within 0s of deactivation; CSV cells escaped with `'`; CMS HTML stripped.

### `PRD-183` — Suite 4: Financial & Webhook Matrix Suite `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]`

* **Scenarios:** Partial OOS (including sequential Partial -> Total OOS promotion), Total OOS, pre-dispatch cancel, and post-OOS Customer-Fault Dispute Resolution (`0%`, `50%`, `100%` deduction) across all 4 modes (`WALLET`, `ONLINE_PG`, `PAID_OFFLINE`, `COD`); forged HMAC webhook (`401`), replayed PG webhook & WhatsApp `wamid` (3×), PG timeout (`pg_order_id IS NULL`) retry, valid `payment.failed` (`200 OK`), `purpose: ORDER` vs. `WALLET_TOPUP` routing, late payment on anonymized user (`ORPHANED_PAYMENT_DELETED_USER`), and April 1 FY rollover on `invoice_counters`.
* **Pass Gate:** Zero balance drift, zero 0-paise ledger errors, zero wallet credits on COD OOS/cancel, accurate `orders.exempt_total_paise` (incl. delivery fee), exact post-OOS Bill of Supply quantities, and 100% idempotent webhook processing.

### `PRD-184` — Suite 5: Playwright End-to-End Mobile (`375px`) & Desktop Suite `[V1-CORE: Phases 1–4]`

* **Scenarios:** Full storefront One-Time checkout + printable Bill of Supply; Direct Subscribe + Calendar `D+1` cutoff lock + Pause/Cancel Orphaned Add-On modal (verifying One-Time item price + Subscription delivery fee); Delivery Partner mobile (`375px`) shift start -> POD upload -> `DELIVERED` -> sequential `EG/{FY}/00001` -> Multi-Wave Hub Shift COD close; Customer DPDP Account Deletion request (blocked on wallet > ₹0 -> cleared -> Admin approve -> PII scrubbed while preserving GST State/Pincode).
* **Pass Gate:** Zero browser console errors, verified `375px` touch targets, verified `@media print` layout, and 100% accurate rupee formatting.

### `PRD-185` — Suite 6: Abuse Protection & Staging Load Suite `[V1-LAUNCH: Phase 5]`

* **Scenarios:** OTP burst without Turnstile token (`403`) and with WAF burst (`429`); 3rd open COD order (`409 COD_LIMIT_REACHED`); 3rd open `PENDING_PAYMENT` PG order (`409 PENDING_PG_LIMIT`); 30-concurrent-user k6 load test across catalog, quote, and checkout on Staging Cloudflare Worker for 2 minutes.
* **Pass Gate:** All bot and hoarding caps trigger exact error codes; `GET /api/catalog` achieves Cloudflare edge cache HIT with zero `Set-Cookie`; **0 `HTTP 1102` CPU errors**; checkout p95 under `800 ms`.

### `PRD-186` — Suite 7: Full Encrypted R2 Backup Restore Drill `[V1-LAUNCH: Phase 5]`

* **Scenarios:** Trigger daily GitHub Actions `pg_dump` over IPv4 Supavisor -> verify UTC-timestamped `.dump.age` object in `eggscellent-backups-private` -> download and decrypt locally with offline `age` private key -> restore into a blank Staging Supabase project following `PRD-170` step by step.
* **Pass Gate:** Full restore completes in under 2 hours; `lockdown.sql` re-applied and Suite 1 (`PRD-180`) passes 100%; all restored outbox rows marked `SKIPPED_RESTORE` (zero duplicate WhatsApps sent on resume); row counts and logins verified.

---

## 14. Deployment, Phase 5 Launch Gates, Open Decisions & Dependencies

### `PRD-187` — GitHub Actions Ubuntu CI/CD Pipeline & Rollback `[V1-CORE: Phases 1–4]`

* **PR Gate (Protected `main` Branch — No Force Push):** Every pull request executes on Ubuntu Linux: (1) `tsc --noEmit` -> (2) `eslint` -> (3) `vitest` (unit + RPC/concurrency/security tests) -> (4) `npm audit --audit-level=high` -> (5) **SQL Permission Gate** (`PRD-180` against ephemeral/staging DB) -> (6) `opennextjs-cloudflare build`.
* **Deployment & Migrations:** Staging auto-deploys from `main` preview; Production deploy requires manual owner approval via GitHub `production` environment secrets (scoped Cloudflare token). Database schema updates apply strictly via backward-compatible expand-and-contract `supabase db push` migrations followed by `lockdown.sql`.
* **Instant Rollback:** Any faulty Web or Cron Worker release rolls back in **under 2 minutes** via `wrangler rollback` (preserving `"keep_vars": true`).

### `PRD-188` — Phase 5 Production Cutover Checklist `[V1-LAUNCH: Phase 5]`

Before switching `MAINTENANCE_MODE` to `OFF` for public customers:

* [ ] Upgrade Cloudflare account to **Workers Paid ($5/month)** and provision all 3 R2 buckets (`eggscellent-products-public`, `eggscellent-ops-private` with 2-day lifecycle and NO bucket lock, `eggscellent-backups-private` with 30-day Bucket Lock and 31-day lifecycle).
* [ ] Provision Production Supabase Free Project #2 (`ap-south-1` Mumbai), apply all migrations + `lockdown.sql`, run `bootstrap-super-admin.ts`, and replace placeholder `store_legal_profiles` GSTIN/FSSAI/address values.
* [ ] Verify `APP_ENV = 'production'` and `ENABLE_MOCK_OTP` is unset/false on all production Workers.
* [ ] Wire live `IPaymentGateway` and live `IMessagingProvider` adapters, configure Cloudflare Turnstile Free (production keys), configure the 1 Free WAF burst rule on `/api/auth/otp/request`, and configure the Cloudflare Cache Rule strictly on `GET /api/catalog`.
* [ ] Validate CSP in `Report-Only` mode on Staging with MapLibre, Turnstile, and live PG checkout, then switch to enforced `Content-Security-Policy`.
* [ ] Enable DNSSEC, Registrar Lock, Cloudflare Full (Strict) TLS 1.3, 2FA on all vendor accounts, and verify live Sentry alerts from both Web Worker and Standalone Cron Worker.
* [ ] Populate all 6 CMS Legal Policy pages with verified Sahasra Group details and Grievance Officer contact.
* [ ] Pass all 7 Mandatory Verification Suites (`PRD-180` – `PRD-186`), including the Staging encrypted R2 backup restore drill.

### `PRD-189` — Deferred Phase 5 External Vendor Decisions `[V1-LAUNCH: Phase 5]`

Neither decision blocks Phases 1–4 (isolated behind typed stub adapters). Initiate vendor KYC during Phase 3–4 (3–10 business days lead time):

1. **Payment Gateway Vendor:** Evaluate **Cashfree** (~1.95% + GST, lowest launch promo fees) vs. **Razorpay** (~2% + GST, smoothest webhook/payment-link DX and zero-code refund dashboard) vs. **PhonePe PG** (~1.99% + GST). Confirm exact domestic UPI platform fee in writing during merchant KYC.
2. **WhatsApp Business API Provider:** **Meta Cloud API Direct (Recommended)** — ₹0/month fixed cost, ₹0 markup over Meta India INR per-message rates, native HTTPS REST compatible with Cloudflare Workers — vs. Gupshup (~$0.001/message markup). Requires GSTIN verification and a dedicated SIM not active on regular WhatsApp.

### `PRD-190` — Statutory Compliance & Offline Pre-Launch Prerequisites `[V1-LAUNCH: Phase 5]`

* **Confirmed Statutory Enforcement Dates:** **1 January 2027** (Consumer Protection E-Commerce Amendment Rules, 2026) and **13 May 2027** (DPDP Rules, 2025 Phase III).
* **Offline Owner Prerequisites Required Before Public Launch:**
1. Complete **GST non-core registration amendment** adding trade name **`Eggscellent`** under Sahasra Group's existing GSTIN.
2. Upgrade FSSAI Basic Retailer registration on **FoSCoS** to include **E-Commerce** and **Repacker** KoBs.
3. Obtain **Telangana Legal Metrology Packer Registration** (Rule 27) and print compliant Rule 6 statutory declarations and Non-Veg symbols on all physical egg cartons.
4. Obtain or renew the **GHMC Trade License** for the Old Alwal / Kompally hub.
5. Shoot authentic daylight smartphone photos of actual Sahasra Group egg packs.
6. Complete **National Consumer Helpline (NCH)** convergence registration and publish the annual **Dark Patterns Self-Audit** declaration.
7. Obtain one-time legal/CA confirmation on Sole Proprietorship Rule 4(1)(a) disclosures and CGST Composite Supply filing of bundled delivery fees inside exempt totals (factoring full 18% tax-inclusive packaging and PG invoice expenses into unit economics, since Input Tax Credit is ineligible on 0% exempt fresh egg supplies in V1).



### `PRD-191` — Operating Budget & Scale-Up Triggers `[V1-CORE: Phases 1–4]` `[V1-LAUNCH: Phase 5]` `[POST-LAUNCH]`

* **Phases 1–4 Development:** **$0/month** (Local Docker Supabase + Cloudflare Workers Free + GitHub Actions Free + Sentry Free + Turnstile Free + MapLibre/OpenFreeMap).
* **Phase 5 Public Launch:** **~$5/month (~₹420–₹500/month)** for Cloudflare Workers Paid (unlocks 30s HTTP CPU, 5m Cron CPU, and Cloudflare R2 free tiers) + pay-as-you-go PG transaction fees and Meta Cloud API per-message fees (~₹0.115 auth/utility, ~₹0.863 marketing).
* **Post-Launch Scale-Up Trigger:** Upgrade Production database to **Supabase Pro ($25/month)** when daily Sentry quota checks cross **350 MB DB (70% of 500 MB)** or **700 MB private POD storage (70% of 1 GB)**.

---

## Completeness Confirmation

The complete V1 Product Requirements Document (`docs/PRD.md`, Part 1 `PRD-001`–`PRD-138` + Part 2 `PRD-139`–`PRD-191`) is finalized and verified against the locked baseline:

* **Total Requirements:** 191 sequential `PRD-XXX` specifications (`PRD-001` through `PRD-191`).
* **Database Schema:** All **30 physical PostgreSQL tables** across 6 groups, all **25** public.rpc_* **functions** (SECURITY INVOKER), locking discipline, and repeatable lockdown.sql verified.
* **Automation & Operations:** All **7 seeded cron jobs** on the Standalone Cron Worker, **7 Admin Order Tabs** covering all **9 order statuses** plus All Orders Search, and 3-state `MAINTENANCE_MODE` verified.
* **Workflows, Exclusions & Resilience:** All **12 end-to-end user journeys**, **4 explicit state machines**, **22 negative requirements / hard exclusions**, **22 concurrency & failure recovery edge cases**, and **7 mandatory pre-launch verification suites** verified.
* **Zero Internal Jargon Confirmed:** **0** internal planning, decision, or audit reference codes appear anywhere in Part 1 or Part 2; every rule is written in self-contained plain English ready for direct engineering execution and Migration 1 SQL + `lockdown.sql` authoring.