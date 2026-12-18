-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Editable Day-1 Seed Defaults
-- File: supabase/migrations/seed.sql
-- Scope: PRD-016, PRD-035, PRD-112, PRD-113, PRD-138
-- Usage: 100% idempotent; safe to re-run without creating duplicate rows.
--        All values remain editable by SUPER_ADMIN in /admin Settings.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. STORE LEGAL PROFILE (Append-Only ID 1 — replace GSTIN/FSSAI pre-launch)
-- ----------------------------------------------------------------------------
INSERT INTO public.store_legal_profiles (
  id,
  legal_name,
  trade_name,
  gstin,
  fssai_number,
  address_text,
  state_code
)
VALUES (
  1,
  'Sahasra Group',
  'Eggscellent (A unit of Sahasra Group)',
  '36XXXXX0000X1ZX',
  '00000000000000',
  'Old Alwal / Kompally, Secunderabad, Telangana',
  '36'
)
ON CONFLICT (id) DO NOTHING;

SELECT pg_catalog.setval(
  pg_catalog.pg_get_serial_sequence('public.store_legal_profiles', 'id'),
  GREATEST(
    (SELECT COALESCE(MAX(id), 1) FROM public.store_legal_profiles),
    1
  ),
  true
);

-- ----------------------------------------------------------------------------
-- 2. CMS & PLATFORM SETTINGS (Wallet Caps, COD Limits, Care, Banners, 6 Policies)
-- ----------------------------------------------------------------------------
INSERT INTO public.cms_and_settings (key, value_json)
VALUES
  (
    'wallet_caps',
    '{"global_max_wallet_balance_paise": 500000, "type1_low_balance_warning_paise": 15000}'::jsonb
  ),
  (
    'cod_limits',
    '{"max_cod_order_paise": 200000, "max_open_cod_orders": 2, "cod_cooldown_seconds": 60}'::jsonb
  ),
  (
    'consumer_care_profile',
    '{
      "legal_entity": "Sahasra Group",
      "trade_name": "Eggscellent (A unit of Sahasra Group)",
      "customer_care_phone": "+91-90000-00000",
      "customer_care_email": "support@eggscellent.in",
      "support_hours_ist": "7:00 AM - 8:00 PM IST (All Days)",
      "grievance_officer_name": "Proprietor, Sahasra Group (Update Pre-Launch)",
      "grievance_officer_email": "grievance@eggscellent.in",
      "grievance_policy_path": "/policies/grievance",
      "address": "Old Alwal / Kompally, Secunderabad, Telangana - 500010"
    }'::jsonb
  ),
  (
    'cms_banners',
    '{
      "announcement_bar": "Fresh eggs packed daily for Old Alwal & Kompally apartments. Morning subscriptions deliver 6:00-8:00 AM.",
      "hero_headline": "Fresh eggs at your doorstep every morning",
      "hero_subheadline": "Graded and packed daily at our Alwal-Kompally hub. Choose flexible morning subscriptions or same-day one-time slots.",
      "doorstep_rejection_notice": "Perishable delivery notice: Company-fault delivery failures receive a 100% refund. Customer-fault doorstep rejections (wrong address, unreachable after dispatch, or unjustified refusal) are placed in Disputed Hold and may incur up to a 100% deduction upon Admin review."
    }'::jsonb
  ),
  (
    'policy:privacy',
    pg_catalog.jsonb_build_object(
      'slug', 'privacy',
      'title', 'Privacy Policy',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Privacy Policy

**Data Fiduciary:** Sahasra Group, operating as **Eggscellent (A unit of Sahasra Group)**, Old Alwal / Kompally, Secunderabad, Telangana, India.

## 1. Personal Data We Collect
We collect only the personal data strictly necessary to fulfill egg orders, manage morning subscriptions, and comply with Indian law:
- Mobile number (canonical Indian `+91` number for OTP login and order alerts)
- Full name and saved apartment delivery addresses (including map GPS pin coordinates for service-zone validation and navigation)
- Order history, closed-loop wallet ledger records, and statutory GST Bill of Supply details
- Proof-of-Delivery (POD) doorstep photographs captured by our delivery partner upon order handover

## 2. Hosting, Cookies & Tracking
- **Data Residency:** Transactional customer data is hosted in India (`ap-south-1`, Mumbai).
- **Essential Cookies Only:** We use strictly necessary `HttpOnly` authentication session cookies. We do not use third-party advertising trackers, GA4, Meta Pixel, or non-essential cookies.
- **Unbundled Marketing Consent:** Promotional WhatsApp messages are strictly opt-in (unchecked by default) and may be toggled OFF anytime in your Profile.

## 3. Data Retention & Automatic Purges
- **Delivery POD Photos:** Automatically deleted from private storage **30 days** after delivery or dispute resolution (open disputed orders are retained until resolved).
- **GST Billing Records:** Retained for **6 years** under Indian GST statutory requirements.
- **Security Audit Logs:** Retained for **366 days** to meet CERT-In and DPDP audit obligations.

## 4. Account Deletion & Your Rights
Under the Digital Personal Data Protection (DPDP) Act, you may request permanent account deletion from your Profile once all active orders, pending top-ups, open grievances, and wallet balances are cleared. Upon Admin approval, your personal identifiers, saved addresses, and doorstep details are scrubbed while retaining anonymized `{city, pincode, state: "Telangana", state_code: "36"}` metadata required for GST filings.

For privacy questions or grievances, please see our [Grievance Redressal Policy](/policies/grievance) or contact `grievance@eggscellent.in`. You also retain the right to approach the Data Protection Board of India.$md$
    )
  ),
  (
    'policy:terms',
    pg_catalog.jsonb_build_object(
      'slug', 'terms',
      'title', 'Terms & Conditions',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Terms & Conditions

Welcome to **Eggscellent (A unit of Sahasra Group)**. By creating an account, placing an order, or starting a morning subscription, you agree to these terms.

## 1. Eligibility & Seller Identity
- You must be at least **18 years of age** to place orders or maintain a prepaid wallet balance.
- All eggs sold on this platform are own-inventory goods procured, graded, packed, and delivered directly by **Sahasra Group** (Sole Proprietorship, Telangana State Code `36`).

## 2. Service Area & Geo-Fencing
- Deliveries operate strictly within our active geo-fenced apartment coverage zones around **Old Alwal, Alwal, Kompally**, and surrounding Secunderabad / Medchal-Malkajgiri neighborhoods.
- Addresses outside active polygons cannot be scheduled for checkout or morning subscriptions.

## 3. Pricing & Live Market Updates
- Every product displays its statutory Maximum Retail Price (MRP, inclusive of all taxes) alongside our everyday selling price.
- Egg prices fluctuate with farm-gate market rates. Updated prices apply strictly to **future unmaterialized orders and future subscription dates**; already-confirmed orders remain locked at their invoiced snapshot price.

## 4. Acceptable Use & COD Safeguards
- Cash on Delivery (COD) orders are subject to per-order caps, open-order limits, and cooldown controls.
- Accounts with repeated unjustified doorstep refusals may have COD disabled while retaining prepaid ordering options.

## 5. Intellectual Property
All brand names, visual designs, original product photography, and platform content belong to Sahasra Group and may not be copied or reused without written permission.$md$
    )
  ),
  (
    'policy:shipping',
    pg_catalog.jsonb_build_object(
      'slug', 'shipping',
      'title', 'Shipping & Delivery Policy',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Shipping & Delivery Policy

**Eggscellent (A unit of Sahasra Group)** delivers directly via our own local delivery partners from our Old Alwal / Kompally hub.

## 1. Delivery Slots
- **Morning Subscription Slot:** `6:00 AM – 8:00 AM IST` (daily consolidated morning deliveries).
- **One-Time Standard Slots:** Afternoon (`12:00 PM – 3:00 PM IST`, cutoff `11:00 AM IST`) and Evening (`5:00 PM – 8:00 PM IST`, cutoff `4:00 PM IST`).
- **One-Time Express Slot:** Same-Day Express (`90–120 minutes`, cutoff `6:30 PM IST`, subject to Express slot surcharge).

## 2. Dynamic Cutoff Lock
- Morning subscription calendar changes (skips, quantity edits, and morning add-ons) for tomorrow lock automatically at our configured nightly cutoff time (default **10:00 PM IST**, displayed live on the Calendar screen).
- Same-day One-Time slots lock at each slot's published IST cutoff time.

## 3. Handover Modes & Mandatory Photo POD
- Customers choose either **Doorstep Drop** (placed cleanly at your flat door with zero bell ring where requested) or **Hand-to-Hand** handover. When multiple morning items consolidate into one delivery, **Hand-to-Hand** takes priority.
- Every completed delivery requires a **Photo Proof of Delivery (POD)** uploaded by the delivery partner before the order is marked Delivered and your Bill of Supply is issued.$md$
    )
  ),
  (
    'policy:refund-policy',
    pg_catalog.jsonb_build_object(
      'slug', 'refund-policy',
      'title', 'Cancellation, Refund & Doorstep Rejection Policy',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Cancellation, Refund & Doorstep Rejection Policy

Because fresh eggs are fragile and perishable, the following clear and transparent rules govern cancellations, stock shortages, and doorstep failures.

## 1. Morning Cutoff & Pre-Dispatch Cancellations
- You may freely skip or adjust future morning deliveries before the nightly IST cutoff time.
- Once an order is materialized or confirmed, pre-dispatch cancellations are handled by support before rider dispatch. Eligible prepaid refunds are credited instantly back to your Eggscellent Wallet.

## 2. Partial & Total Out-of-Stock (OOS) Refunds
- **Partial OOS:** If a specific pack in your order is unavailable before delivery, we adjust your order for the missing quantity, refund the exact item delta to your wallet (or reduce payable COD), and preserve any free-delivery waiver already earned.
- **Total OOS:** If an entire order cannot be fulfilled, it is cancelled with a **100% refund of items plus delivery fee** (no charge on COD orders).

## 3. Doorstep Delivery Failures & Deductions
- **Company Fault (100% Refund):** If we fail to deliver due to rider breakdown, transit damage, or hub error, prepaid orders receive an automatic **100% refund**.
- **Customer Fault (Disputed Hold):** If delivery fails after dispatch due to an incorrect address, unreachable phone/flat for Hand-to-Hand handover, or unjustified doorstep refusal of a valid perishable order, prepaid orders enter **Disputed Hold** for Super Admin review and may incur **up to a 100% deduction** based on documented doorstep evidence.

## 4. Instant Wallet Refund vs. Original Bank/UPI Source Refund
- All eligible prepaid refunds credit instantly to your **Eggscellent Wallet** for immediate reuse.
- For failed/cancelled **Online Payment Gateway** orders, you may request an original bank/UPI source refund via support. Once verified, Admin debits your wallet credit first and initiates a standard Payment Gateway refund, settling to your bank/UPI account in **5–7 working days**.$md$
    )
  ),
  (
    'policy:wallet-subscriptions',
    pg_catalog.jsonb_build_object(
      'slug', 'wallet-subscriptions',
      'title', 'Subscription & Closed-Loop Wallet Policy',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Subscription & Closed-Loop Wallet Policy

## 1. Morning Subscriptions & Auto-Debit
- Subscriptions run on your chosen cadence (**Daily**, **Alternate Days**, or **Custom Weekdays**) to a single saved morning delivery flat.
- At the nightly IST cutoff (default **10:00 PM IST**), all active items and morning add-ons scheduled for tomorrow consolidate into a single order and lock the exact total from your **Available Wallet Balance**.
- Locked funds settle upon confirmed Photo POD delivery.

## 2. All-or-Nothing Skip & 3-Skip Auto-Pause
- If your available wallet balance at cutoff is below tomorrow's consolidated batch total, the entire morning delivery is skipped at **₹0 charge** and you receive a low-balance alert.
- After **3 consecutive low-balance skips**, your subscription automatically transitions to **Paused** so you are not repeatedly alerted. Top up your wallet and tap Resume anytime.
- Voluntary calendar skips, out-of-stock skips, and service-zone skips never count toward auto-pause.

## 3. Orphaned Morning Add-Ons
- If you pause or cancel your last active subscription while future morning add-ons are scheduled, you will be prompted to either **Cancel** those add-ons or **Keep** them at One-Time item prices (governed by Subscription delivery fee rules).

## 4. Closed-Loop Prepaid Wallet Terms
- The Eggscellent Wallet is a **closed-loop store credit balance** usable strictly for purchasing Sahasra Group egg inventory on this platform.
- Wallet balances carry no interest, cannot be transferred peer-to-peer, and do not offer self-serve cash withdrawals.
- If you permanently relocate outside our delivery zone or close your account, contact Customer Care for Admin-verified manual balance settlement prior to account deletion.$md$
    )
  ),
  (
    'policy:grievance',
    pg_catalog.jsonb_build_object(
      'slug', 'grievance',
      'title', 'Grievance Redressal & Statutory Disclosures',
      'version', '1.0',
      'effective_date', '2026-12-18',
      'markdown', $md$# Grievance Redressal & Statutory Disclosures

## 1. Legal Entity & Statutory Particulars
- **Legal Entity Name:** Sahasra Group (Sole Proprietorship)
- **Trade Name:** Eggscellent (A unit of Sahasra Group)
- **Principal Place of Business:** Old Alwal / Kompally, Secunderabad, Telangana - 500010, India
- **GSTIN (Telangana, State Code 36):** `36XXXXX0000X1ZX` *(Placeholder — updated prior to public launch)*
- **FSSAI License / Registration No.:** `00000000000000` *(Placeholder — updated prior to public launch)*

## 2. Customer Care & Grievance Officer
- **Customer Care Phone:** `+91-90000-00000` (7:00 AM – 8:00 PM IST, All Days)
- **Customer Care Email:** `support@eggscellent.in`
- **Designated Grievance Officer:** Proprietor, Sahasra Group *(Name & direct contact verified pre-launch)*
- **Grievance Email:** `grievance@eggscellent.in`

## 3. Statutory SLA & Ticket Tracking
- Every complaint submitted through our Help & Grievance desk receives an immediate unique tracking reference (`GRV-YYMNNN`) with an immutable timestamped copy, satisfying the **48-hour acknowledgment** requirement.
- All grievances are investigated and resolved with a written resolution note within **30 days** of submission.

## 4. Consumer Protection & Dark Patterns Declaration
- **National Consumer Helpline (NCH):** Sahasra Group commits to NCH convergence registration prior to public launch (`https://consumerhelpline.gov.in`).
- **Dark Patterns Self-Audit Declaration:** This platform is designed with neutral MRP/selling price displays, zero pre-ticked promotional boxes, clear upfront perishable rejection terms, and transparent one-tap subscription pause/cancel flows, subject to annual self-audit certification prior to launch.$md$
    )
  )
ON CONFLICT (key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. DELIVERY SLOTS (4 Seeded Rows — 1 Active MORNING_SUB + 3 ONE_TIME)
-- ----------------------------------------------------------------------------
INSERT INTO public.delivery_slots (
  id,
  name,
  slot_type,
  window_start,
  window_end,
  cutoff_time,
  is_express,
  express_modifier_type,
  express_modifier_paise,
  is_active,
  sort_order
)
VALUES
  (
    '10000000-0000-4000-8000-000000000001'::UUID,
    'Morning Subscription (6:00 AM – 8:00 AM)',
    'MORNING_SUB'::public.slot_type_enum,
    '06:00:00'::TIME,
    '08:00:00'::TIME,
    NULL,
    false,
    'NONE'::public.express_mod_enum,
    0,
    true,
    1
  ),
  (
    '10000000-0000-4000-8000-000000000002'::UUID,
    'Afternoon Standard (12:00 PM – 3:00 PM)',
    'ONE_TIME'::public.slot_type_enum,
    '12:00:00'::TIME,
    '15:00:00'::TIME,
    '11:00:00'::TIME,
    false,
    'NONE'::public.express_mod_enum,
    0,
    true,
    2
  ),
  (
    '10000000-0000-4000-8000-000000000003'::UUID,
    'Evening Standard (5:00 PM – 8:00 PM)',
    'ONE_TIME'::public.slot_type_enum,
    '17:00:00'::TIME,
    '20:00:00'::TIME,
    '16:00:00'::TIME,
    false,
    'NONE'::public.express_mod_enum,
    0,
    true,
    3
  ),
  (
    '10000000-0000-4000-8000-000000000004'::UUID,
    'Same-Day Express (90–120 Min)',
    'ONE_TIME'::public.slot_type_enum,
    '09:00:00'::TIME,
    '20:30:00'::TIME,
    '18:30:00'::TIME,
    true,
    'SURCHARGE'::public.express_mod_enum,
    2500,
    true,
    4
  )
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. DELIVERY FEE CONFIGS (2 Rows: SUBSCRIPTION & ONE_TIME — Alwal/Kompally)
-- ----------------------------------------------------------------------------
INSERT INTO public.delivery_fee_configs (
  applies_to,
  mov_free_above_paise,
  grace_buffer_km,
  pricing_mode,
  slabs_json,
  base_fee_paise,
  per_km_fee_paise
)
VALUES
  (
    'SUBSCRIPTION'::public.fee_scope_enum,
    15000,
    0.20,
    'SLABS'::public.fee_mode_enum,
    '[
      {"min_km": 0, "max_km": 3, "fee_paise": 0},
      {"min_km": 3, "max_km": 6, "fee_paise": 1500},
      {"min_km": 6, "max_km": null, "fee_paise": 2500}
    ]'::jsonb,
    0,
    0
  ),
  (
    'ONE_TIME'::public.fee_scope_enum,
    25000,
    0.20,
    'SLABS'::public.fee_mode_enum,
    '[
      {"min_km": 0, "max_km": 3, "fee_paise": 1500},
      {"min_km": 3, "max_km": 6, "fee_paise": 2500},
      {"min_km": 6, "max_km": null, "fee_paise": 4000}
    ]'::jsonb,
    0,
    0
  )
ON CONFLICT (applies_to) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. AUTOMATION SCHEDULES (All 7 Seeded Cron Jobs — PRD-138)
-- ----------------------------------------------------------------------------
INSERT INTO public.automation_schedules (
  job_key,
  is_enabled,
  run_time_ist,
  interval_minutes,
  config_json
)
VALUES
  (
    'MORNING_CUTOFF',
    true,
    '22:00:00'::TIME,
    NULL,
    '{"batch_size_free": 10, "batch_size_paid": 25, "lease_minutes": 5}'::jsonb
  ),
  (
    'PG_EXPIRY',
    true,
    NULL,
    5,
    '{"timeout_minutes": 15, "batch_limit": 100}'::jsonb
  ),
  (
    'POD_CLEANUP',
    true,
    '03:00:00'::TIME,
    NULL,
    '{"retention_days": 30, "max_deletes_per_tick": 50}'::jsonb
  ),
  (
    'WHATSAPP_OUTBOX',
    true,
    NULL,
    2,
    '{"batch_limit_free": 10, "batch_limit_paid": 25, "max_parallel_fetches": 4, "stale_minutes": 10}'::jsonb
  ),
  (
    'SHIFT_SHEET_EXPORT',
    true,
    '05:30:00'::TIME,
    NULL,
    '{"also_run_post_cutoff": true, "page_size": 500}'::jsonb
  ),
  (
    'DB_HYGIENE_CLEANUP',
    true,
    '03:30:00'::TIME,
    NULL,
    '{"batch_limit": 1000, "alert_threshold_mb": 350}'::jsonb
  ),
  (
    'CAMPAIGN_DISPATCHER',
    true,
    NULL,
    2,
    '{"poll_enabled": true}'::jsonb
  )
ON CONFLICT (job_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 6. SERVICE ZONES (Active Alwal & Kompally Starter Polygon — Closed GeoJSON)
-- ----------------------------------------------------------------------------
INSERT INTO public.service_zones (
  id,
  name,
  hub_lat,
  hub_lng,
  polygon_geojson,
  is_active
)
VALUES (
  '20000000-0000-4000-8000-000000000001'::UUID,
  'Alwal & Kompally',
  17.5160,
  78.4950,
  '{
    "type": "Polygon",
    "coordinates": [[
      [78.4550, 17.4850],
      [78.5350, 17.4850],
      [78.5450, 17.5200],
      [78.5350, 17.5600],
      [78.4650, 17.5600],
      [78.4500, 17.5200],
      [78.4550, 17.4850]
    ]]
  }'::jsonb,
  true
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 7. STARTER EGGS-ONLY CATALOG (PRD-016, PRD-112, PRD-113)
--    Strictly factual copy, local /assets/*.webp paths, HSN 0407, 0% GST,
--    complete Legal Metrology declarations, and verified price hierarchy.
-- ----------------------------------------------------------------------------
INSERT INTO public.parent_products (
  id,
  slug,
  name,
  category,
  description,
  batch_number,
  food_type_symbol,
  shelf_life_text,
  storage_instructions,
  packer_details,
  country_of_origin,
  compliance_notes,
  image_url,
  is_archived,
  sort_order
)
VALUES
  (
    '30000000-0000-4000-8000-000000000001'::UUID,
    'natukodi-country-eggs',
    'Natukodi Country Eggs',
    'Country Eggs',
    'Fresh country-breed hen eggs, cleaned, graded by size, and packed daily in protective pulp cartons at our Alwal-Kompally hub.',
    'SG-NK-2026-01',
    'NON_VEG',
    'Best before 14 days from date of packing when stored under refrigeration.',
    'Store in a cool, dry place or refrigerate at 4°C to 8°C. Wash gently before cooking.',
    'Packed & Marketed by Sahasra Group, Old Alwal / Kompally, Secunderabad, Telangana - 500010.',
    'India',
    'Starter seed batch. Replace placeholder photo with authentic Sahasra Group pack photo before launch.',
    '/assets/5-2377.webp',
    false,
    1
  ),
  (
    '30000000-0000-4000-8000-000000000002'::UUID,
    'brown-shell-eggs',
    'Brown Shell Eggs',
    'Brown Eggs',
    'Fresh brown-shell table eggs inspected for shell integrity and packed daily for apartment doorstep delivery.',
    'SG-BR-2026-01',
    'NON_VEG',
    'Best before 14 days from date of packing when stored under refrigeration.',
    'Store in a cool, dry place or refrigerate at 4°C to 8°C. Keep away from strong odors.',
    'Packed & Marketed by Sahasra Group, Old Alwal / Kompally, Secunderabad, Telangana - 500010.',
    'India',
    'Starter seed batch. Replace placeholder photo with authentic Sahasra Group pack photo before launch.',
    '/assets/5-2397.webp',
    false,
    2
  ),
  (
    '30000000-0000-4000-8000-000000000003'::UUID,
    'farm-white-eggs',
    'Farm White Eggs',
    'White Eggs',
    'Everyday fresh white-shell hen eggs, sorted, candle-checked, and packed daily in sturdy cartons and family trays.',
    'SG-WH-2026-01',
    'NON_VEG',
    'Best before 14 days from date of packing when stored under refrigeration.',
    'Store in a cool, dry place or refrigerate at 4°C to 8°C. Consume thoroughly cooked.',
    'Packed & Marketed by Sahasra Group, Old Alwal / Kompally, Secunderabad, Telangana - 500010.',
    'India',
    'Starter seed batch. Replace placeholder photo with authentic Sahasra Group pack photo before launch.',
    '/assets/5-2410.webp',
    false,
    3
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.product_variants (
  id,
  parent_product_id,
  label,
  net_quantity,
  mrp_paise,
  one_time_price_paise,
  subscription_price_paise,
  hsn_code,
  gst_rate_bps,
  one_time_stock_count,
  one_time_in_stock,
  subscription_in_stock,
  allow_one_time,
  allow_subscription,
  is_archived
)
VALUES
  -- Natukodi Country Eggs
  (
    '40000000-0000-4000-8000-000000000001'::UUID,
    '30000000-0000-4000-8000-000000000001'::UUID,
    'Pack of 6',
    '6 Units',
    12000,
    11400,
    10800,
    '0407',
    0,
    60,
    true,
    true,
    true,
    true,
    false
  ),
  (
    '40000000-0000-4000-8000-000000000002'::UUID,
    '30000000-0000-4000-8000-000000000001'::UUID,
    'Pack of 12',
    '12 Units',
    23500,
    22200,
    21000,
    '0407',
    0,
    40,
    true,
    true,
    true,
    true,
    false
  ),
  -- Brown Shell Eggs
  (
    '40000000-0000-4000-8000-000000000003'::UUID,
    '30000000-0000-4000-8000-000000000002'::UUID,
    'Pack of 6',
    '6 Units',
    8500,
    7800,
    7200,
    '0407',
    0,
    80,
    true,
    true,
    true,
    true,
    false
  ),
  (
    '40000000-0000-4000-8000-000000000004'::UUID,
    '30000000-0000-4000-8000-000000000002'::UUID,
    'Pack of 12',
    '12 Units',
    16500,
    15000,
    14000,
    '0407',
    0,
    60,
    true,
    true,
    true,
    true,
    false
  ),
  (
    '40000000-0000-4000-8000-000000000005'::UUID,
    '30000000-0000-4000-8000-000000000002'::UUID,
    'Tray of 30',
    '30 Units',
    39000,
    36000,
    34000,
    '0407',
    0,
    25,
    true,
    true,
    true,
    true,
    false
  ),
  -- Farm White Eggs
  (
    '40000000-0000-4000-8000-000000000006'::UUID,
    '30000000-0000-4000-8000-000000000003'::UUID,
    'Pack of 6',
    '6 Units',
    5500,
    5000,
    4600,
    '0407',
    0,
    100,
    true,
    true,
    true,
    true,
    false
  ),
  (
    '40000000-0000-4000-8000-000000000007'::UUID,
    '30000000-0000-4000-8000-000000000003'::UUID,
    'Pack of 12',
    '12 Units',
    10500,
    9600,
    9000,
    '0407',
    0,
    100,
    true,
    true,
    true,
    true,
    false
  ),
  (
    '40000000-0000-4000-8000-000000000008'::UUID,
    '30000000-0000-4000-8000-000000000003'::UUID,
    'Tray of 30',
    '30 Units',
    24000,
    22000,
    20500,
    '0407',
    0,
    50,
    true,
    true,
    true,
    true,
    false
  )
ON CONFLICT (id) DO NOTHING;