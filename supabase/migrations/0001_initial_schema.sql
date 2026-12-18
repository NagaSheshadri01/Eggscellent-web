-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 1 Initial Schema
-- File: supabase/migrations/0001_initial_schema.sql
-- Scope: All 16 enums, grievance_ref_seq, 30 physical tables, FK-safe ordering,
--        monetary/sum/regex CHECK constraints, and operational/partial indexes.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ENUM TYPES (16)
-- ----------------------------------------------------------------------------

CREATE TYPE public.user_role_enum AS ENUM (
  'CUSTOMER',
  'OPERATIONS_STAFF',
  'SUPER_ADMIN',
  'DELIVERY_PARTNER'
);

CREATE TYPE public.slot_type_enum AS ENUM (
  'MORNING_SUB',
  'ONE_TIME'
);

CREATE TYPE public.express_mod_enum AS ENUM (
  'NONE',
  'SURCHARGE',
  'MIN_FLOOR'
);

CREATE TYPE public.fee_scope_enum AS ENUM (
  'SUBSCRIPTION',
  'ONE_TIME'
);

CREATE TYPE public.fee_mode_enum AS ENUM (
  'SLABS',
  'BASE_PLUS_KM'
);

CREATE TYPE public.sub_freq_enum AS ENUM (
  'DAILY',
  'ALTERNATE_DAYS',
  'CUSTOM_WEEKDAYS'
);

CREATE TYPE public.handover_enum AS ENUM (
  'DOORSTEP_DROP',
  'HAND_TO_HAND'
);

CREATE TYPE public.sub_status_enum AS ENUM (
  'ACTIVE',
  'PAUSED',
  'CANCELLED'
);

CREATE TYPE public.override_enum AS ENUM (
  'SKIP',
  'QTY_CHANGE',
  'ONE_TIME_ADDON'
);

CREATE TYPE public.pricing_tier_enum AS ENUM (
  'SUBSCRIPTION',
  'ONE_TIME'
);

CREATE TYPE public.wallet_txn_enum AS ENUM (
  'TOPUP',
  'LOCK',
  'RELEASE',
  'SETTLE_DEBIT',
  'REFUND_CREDIT',
  'DISPUTE_DEDUCT',
  'ADMIN_CREDIT',
  'ADMIN_DEBIT'
);

CREATE TYPE public.order_source_enum AS ENUM (
  'WEB',
  'WHATSAPP',
  'SUBSCRIPTION_CRON',
  'ADMIN_MANUAL'
);

CREATE TYPE public.order_type_enum AS ENUM (
  'MORNING_SUBSCRIPTION',
  'ONE_TIME'
);

CREATE TYPE public.payment_mode_enum AS ENUM (
  'WALLET',
  'ONLINE_PG',
  'COD',
  'PAID_OFFLINE'
);

CREATE TYPE public.payment_status_enum AS ENUM (
  'PENDING_PAYMENT',
  'PENDING_COD',
  'LOCKED',
  'PAID',
  'PAID_COD',
  'DISPUTED_HOLD',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'FAILED'
);

CREATE TYPE public.order_status_enum AS ENUM (
  'PENDING_PAYMENT',
  'CONFIRMED',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DISPUTED_HOLD',
  'CANCELLED',
  'FAILED_UNDELIVERED',
  'EXPIRED'
);

-- ----------------------------------------------------------------------------
-- 2. SEQUENCES
-- ----------------------------------------------------------------------------

CREATE SEQUENCE public.grievance_ref_seq
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

-- ----------------------------------------------------------------------------
-- 3. GROUP 1: IDENTITY, SESSIONS & RESTRICTIONS (Tables 1–5)
-- ----------------------------------------------------------------------------

-- Table 1: users (composite FK to addresses attached after addresses creation)
CREATE TABLE public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  role public.user_role_enum NOT NULL DEFAULT 'CUSTOMER',
  pin_encrypted TEXT NULL,
  pin_failed_attempts SMALLINT NOT NULL DEFAULT 0,
  pin_locked_until TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  subscription_address_id UUID NULL,
  cod_blocked BOOLEAN NOT NULL DEFAULT false,
  whatsapp_bsuid TEXT NULL,
  terms_accepted_at TIMESTAMPTZ NULL,
  policy_version_accepted TEXT NULL,
  marketing_whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false,
  deletion_requested_at TIMESTAMPTZ NULL,
  anonymized_at TIMESTAMPTZ NULL,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_phone_key UNIQUE (phone),
  CONSTRAINT users_whatsapp_bsuid_key UNIQUE (whatsapp_bsuid),
  CONSTRAINT chk_users_phone_format CHECK (
    phone ~ '^(\+91[6-9][0-9]{9}|DEL_[0-9a-f]{16})$'
  ),
  CONSTRAINT chk_users_staff_pin_required CHECK (
    role = 'CUSTOMER' OR pin_encrypted IS NOT NULL
  ),
  CONSTRAINT chk_users_pin_failed_attempts CHECK (pin_failed_attempts >= 0)
);

CREATE INDEX idx_users_role_active
  ON public.users (role, is_active);

CREATE INDEX idx_users_deletion_req
  ON public.users (deletion_requested_at)
  WHERE deletion_requested_at IS NOT NULL AND anonymized_at IS NULL;

-- Table 2: user_sessions
CREATE TABLE public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  token_hash TEXT NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_sessions_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX idx_user_sessions_user_active
  ON public.user_sessions (user_id)
  WHERE revoked_at IS NULL;

-- Table 3: otp_challenges
CREATE TABLE public.otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  request_ip TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_otp_challenges_attempts CHECK (attempts >= 0 AND attempts <= 3)
);

CREATE INDEX idx_otp_phone_created
  ON public.otp_challenges (phone, created_at DESC);

CREATE INDEX idx_otp_ip_created
  ON public.otp_challenges (request_ip, created_at DESC);

-- Table 4: pin_gate_challenges
CREATE TABLE public.pin_gate_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  nonce_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pin_gate_challenges_nonce_hash_key UNIQUE (nonce_hash)
);

CREATE INDEX idx_pin_gate_user_open
  ON public.pin_gate_challenges (user_id)
  WHERE consumed_at IS NULL;

-- Table 5: phone_restriction_hashes
CREATE TABLE public.phone_restriction_hashes (
  phone_hash TEXT PRIMARY KEY,
  cod_blocked BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. GROUP 2: SERVICE ZONES, ADDRESSES, SLOTS & FEES (Tables 6–9)
-- ----------------------------------------------------------------------------

-- Table 6: service_zones (created before addresses for FK resolution)
CREATE TABLE public.service_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  hub_lat DOUBLE PRECISION NOT NULL,
  hub_lng DOUBLE PRECISION NOT NULL,
  polygon_geojson JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT service_zones_name_key UNIQUE (name)
);

CREATE INDEX idx_service_zones_active
  ON public.service_zones (is_active)
  WHERE is_active = true;

-- Table 7: addresses
CREATE TABLE public.addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  tag TEXT NOT NULL DEFAULT 'Home',
  recipient_name TEXT NOT NULL,
  flat_floor TEXT NOT NULL,
  building_street TEXT NOT NULL,
  landmark TEXT NULL,
  pincode TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  distance_km NUMERIC(6, 2) NOT NULL,
  is_serviceable BOOLEAN NOT NULL DEFAULT true,
  service_zone_id UUID NULL REFERENCES public.service_zones (id),
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_addresses_user_id_id UNIQUE (user_id, id),
  CONSTRAINT chk_addresses_pincode CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT chk_addresses_distance_km CHECK (distance_km >= 0)
);

CREATE INDEX idx_addresses_active
  ON public.addresses (id)
  WHERE is_deleted = false;

CREATE INDEX idx_addresses_user_active
  ON public.addresses (user_id)
  WHERE is_deleted = false;

CREATE UNIQUE INDEX uidx_addresses_one_default
  ON public.addresses (user_id)
  WHERE is_default = true AND is_deleted = false;

-- Attach deferred composite FK from users -> addresses(user_id, id)
ALTER TABLE public.users
  ADD CONSTRAINT fk_users_subscription_address
  FOREIGN KEY (id, subscription_address_id)
  REFERENCES public.addresses (user_id, id);

-- Table 8: delivery_slots
CREATE TABLE public.delivery_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slot_type public.slot_type_enum NOT NULL,
  window_start TIME NOT NULL,
  window_end TIME NOT NULL,
  cutoff_time TIME NULL,
  is_express BOOLEAN NOT NULL DEFAULT false,
  express_modifier_type public.express_mod_enum NOT NULL DEFAULT 'NONE',
  express_modifier_paise BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_delivery_slots_express_modifier CHECK (express_modifier_paise >= 0),
  CONSTRAINT chk_delivery_slots_cutoff_by_type CHECK (
    (slot_type = 'MORNING_SUB' AND cutoff_time IS NULL)
    OR (slot_type = 'ONE_TIME' AND cutoff_time IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uidx_one_active_morning_slot
  ON public.delivery_slots (slot_type)
  WHERE slot_type = 'MORNING_SUB' AND is_active = true;

-- Table 9: delivery_fee_configs
CREATE TABLE public.delivery_fee_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  applies_to public.fee_scope_enum NOT NULL,
  mov_free_above_paise BIGINT NOT NULL,
  grace_buffer_km NUMERIC(4, 2) NOT NULL DEFAULT 0.20,
  pricing_mode public.fee_mode_enum NOT NULL,
  slabs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_fee_paise BIGINT NOT NULL DEFAULT 0,
  per_km_fee_paise BIGINT NOT NULL DEFAULT 0,
  updated_by UUID NULL REFERENCES public.users (id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_fee_configs_applies_to_key UNIQUE (applies_to),
  CONSTRAINT chk_delivery_fee_mov CHECK (mov_free_above_paise >= 0),
  CONSTRAINT chk_delivery_fee_grace CHECK (grace_buffer_km >= 0),
  CONSTRAINT chk_delivery_fee_base CHECK (base_fee_paise >= 0),
  CONSTRAINT chk_delivery_fee_per_km CHECK (per_km_fee_paise >= 0)
);

-- ----------------------------------------------------------------------------
-- 5. GROUP 3: CATALOG & SUBSCRIPTIONS (Tables 10–13)
-- ----------------------------------------------------------------------------

-- Table 10: parent_products
CREATE TABLE public.parent_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  batch_number TEXT NOT NULL,
  food_type_symbol TEXT NOT NULL DEFAULT 'NON_VEG',
  shelf_life_text TEXT NOT NULL,
  storage_instructions TEXT NOT NULL,
  packer_details TEXT NOT NULL,
  country_of_origin TEXT NOT NULL DEFAULT 'India',
  compliance_notes TEXT NULL,
  image_url TEXT NOT NULL,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT parent_products_slug_key UNIQUE (slug),
  CONSTRAINT chk_parent_products_food_type CHECK (food_type_symbol IN ('NON_VEG', 'VEG'))
);

CREATE INDEX idx_parent_products_active
  ON public.parent_products (sort_order)
  WHERE is_archived = false;

-- Table 11: product_variants
CREATE TABLE public.product_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_product_id UUID NOT NULL REFERENCES public.parent_products (id),
  label TEXT NOT NULL,
  net_quantity TEXT NOT NULL,
  mrp_paise BIGINT NOT NULL,
  one_time_price_paise BIGINT NOT NULL,
  subscription_price_paise BIGINT NOT NULL,
  hsn_code TEXT NOT NULL DEFAULT '0407',
  gst_rate_bps SMALLINT NOT NULL DEFAULT 0,
  one_time_stock_count INT NULL,
  one_time_in_stock BOOLEAN NOT NULL DEFAULT true,
  subscription_in_stock BOOLEAN NOT NULL DEFAULT true,
  allow_one_time BOOLEAN NOT NULL DEFAULT true,
  allow_subscription BOOLEAN NOT NULL DEFAULT true,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_variants_id_parent UNIQUE (id, parent_product_id),
  CONSTRAINT chk_variants_mrp CHECK (mrp_paise > 0),
  CONSTRAINT chk_variants_one_time_price CHECK (
    one_time_price_paise > 0 AND one_time_price_paise <= mrp_paise
  ),
  CONSTRAINT chk_variants_sub_price CHECK (
    subscription_price_paise > 0 AND subscription_price_paise <= mrp_paise
  ),
  CONSTRAINT chk_variants_gst_rate CHECK (gst_rate_bps >= 0 AND gst_rate_bps <= 2800),
  CONSTRAINT chk_variants_stock_count CHECK (
    one_time_stock_count IS NULL OR one_time_stock_count >= 0
  )
);

CREATE INDEX idx_variants_parent_active
  ON public.product_variants (parent_product_id)
  WHERE is_archived = false;

-- Table 12: subscriptions (NO address_id column; uses users.subscription_address_id)
CREATE TABLE public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  parent_product_id UUID NOT NULL,
  variant_id UUID NOT NULL,
  frequency public.sub_freq_enum NOT NULL,
  weekdays_mask SMALLINT[] NULL,
  quantity SMALLINT NOT NULL,
  handover_mode public.handover_enum NOT NULL DEFAULT 'DOORSTEP_DROP',
  start_date DATE NOT NULL,
  status public.sub_status_enum NOT NULL DEFAULT 'ACTIVE',
  consecutive_skips SMALLINT NOT NULL DEFAULT 0,
  last_skip_date DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_subscriptions_variant_parent
    FOREIGN KEY (variant_id, parent_product_id)
    REFERENCES public.product_variants (id, parent_product_id),
  CONSTRAINT chk_subscriptions_quantity CHECK (quantity >= 1 AND quantity <= 50),
  CONSTRAINT chk_subscriptions_consecutive_skips CHECK (consecutive_skips >= 0),
  CONSTRAINT chk_subscriptions_custom_weekdays CHECK (
    frequency <> 'CUSTOM_WEEKDAYS'
    OR (weekdays_mask IS NOT NULL AND cardinality(weekdays_mask) > 0)
  ),
  CONSTRAINT chk_subscriptions_weekdays_mask_domain CHECK (
    weekdays_mask IS NULL OR weekdays_mask <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]
  )
);

CREATE UNIQUE INDEX uidx_one_sub_per_parent
  ON public.subscriptions (user_id, parent_product_id)
  WHERE status IN ('ACTIVE', 'PAUSED');

CREATE INDEX idx_subs_active_cutoff
  ON public.subscriptions (user_id, start_date)
  WHERE status = 'ACTIVE';

-- Table 13: subscription_ledger_overrides (NO address_id column)
CREATE TABLE public.subscription_ledger_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  delivery_date DATE NOT NULL,
  subscription_id UUID NULL REFERENCES public.subscriptions (id),
  variant_id UUID NOT NULL REFERENCES public.product_variants (id),
  handover_mode public.handover_enum NOT NULL DEFAULT 'DOORSTEP_DROP',
  override_type public.override_enum NOT NULL,
  pricing_tier public.pricing_tier_enum NOT NULL DEFAULT 'SUBSCRIPTION',
  quantity SMALLINT NOT NULL,
  is_materialized BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_overrides_quantity CHECK (quantity >= 0 AND quantity <= 50),
  CONSTRAINT chk_overrides_type_semantics CHECK (
    (override_type = 'SKIP' AND subscription_id IS NOT NULL AND quantity = 0)
    OR (override_type = 'QTY_CHANGE' AND subscription_id IS NOT NULL AND quantity >= 1)
    OR (override_type = 'ONE_TIME_ADDON' AND subscription_id IS NULL AND quantity >= 1)
  )
);

CREATE UNIQUE INDEX uidx_override_sub_date
  ON public.subscription_ledger_overrides (subscription_id, delivery_date)
  WHERE subscription_id IS NOT NULL AND is_materialized = false;

CREATE UNIQUE INDEX uidx_override_addon_date
  ON public.subscription_ledger_overrides (user_id, delivery_date, variant_id)
  WHERE subscription_id IS NULL AND is_materialized = false;

CREATE INDEX idx_overrides_date_unmat
  ON public.subscription_ledger_overrides (delivery_date, user_id)
  WHERE is_materialized = false;

-- ----------------------------------------------------------------------------
-- 6. GROUPS 4 & 5: WALLET, LEGAL PROFILES, COD SETTLEMENTS & ORDERS (Tables 14–21)
--    Ordered FK-safely: store_legal_profiles & shift_cod_settlements -> orders
--    -> order_items & wallet_transactions.
-- ----------------------------------------------------------------------------

-- Table 14: wallets
CREATE TABLE public.wallets (
  user_id UUID PRIMARY KEY REFERENCES public.users (id),
  available_balance_paise BIGINT NOT NULL DEFAULT 0,
  locked_balance_paise BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_wallets_available CHECK (available_balance_paise >= 0),
  CONSTRAINT chk_wallets_locked CHECK (locked_balance_paise >= 0)
);

-- Table 15: wallet_topups
CREATE TABLE public.wallet_topups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  amount_paise BIGINT NOT NULL,
  pg_order_id TEXT NULL,
  pg_payment_id TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  idempotency_key TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT wallet_topups_pg_order_id_key UNIQUE (pg_order_id),
  CONSTRAINT wallet_topups_pg_payment_id_key UNIQUE (pg_payment_id),
  CONSTRAINT wallet_topups_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT chk_wallet_topups_amount CHECK (amount_paise > 0),
  CONSTRAINT chk_wallet_topups_status CHECK (
    status IN ('PENDING', 'COMPLETED', 'EXPIRED', 'FAILED')
  )
);

CREATE INDEX idx_wallet_topups_pending_expiry
  ON public.wallet_topups (expires_at)
  WHERE status = 'PENDING';

CREATE INDEX idx_wallet_topups_user_pending
  ON public.wallet_topups (user_id)
  WHERE status = 'PENDING';

-- Table 16: store_legal_profiles (append-only legal versioning)
CREATE TABLE public.store_legal_profiles (
  id SMALLSERIAL PRIMARY KEY,
  legal_name TEXT NOT NULL,
  trade_name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  fssai_number TEXT NOT NULL,
  address_text TEXT NOT NULL,
  state_code TEXT NOT NULL DEFAULT '36',
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID NULL REFERENCES public.users (id)
);

-- Table 17: invoice_counters
CREATE TABLE public.invoice_counters (
  fy_code TEXT PRIMARY KEY,
  last_number INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_invoice_counters_last_number CHECK (last_number >= 0)
);

-- Table 18: shift_cod_settlements (created before orders; multi-wave, no UNIQUE on shift, no UUID[])
CREATE TABLE public.shift_cod_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.users (id),
  shift_date DATE NOT NULL,
  slot_id UUID NOT NULL REFERENCES public.delivery_slots (id),
  calculated_cod_paise BIGINT NOT NULL,
  collected_cod_paise BIGINT NOT NULL,
  status TEXT NOT NULL,
  shortfall_note TEXT NULL,
  settled_by UUID NOT NULL REFERENCES public.users (id),
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_cod_settlements_calc CHECK (calculated_cod_paise >= 0),
  CONSTRAINT chk_cod_settlements_coll CHECK (collected_cod_paise >= 0),
  CONSTRAINT chk_cod_settlements_status CHECK (status IN ('RECONCILED', 'SHORTFALL'))
);

CREATE INDEX idx_cod_settlements_shift
  ON public.shift_cod_settlements (partner_id, shift_date, slot_id);

-- Table 19: orders
CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT NOT NULL,
  invoice_number TEXT NULL,
  store_legal_profile_id SMALLINT NULL REFERENCES public.store_legal_profiles (id),
  user_id UUID NOT NULL REFERENCES public.users (id),
  source public.order_source_enum NOT NULL,
  order_type public.order_type_enum NOT NULL,
  delivery_date DATE NOT NULL,
  slot_id UUID NOT NULL REFERENCES public.delivery_slots (id),
  assigned_partner_id UUID NULL REFERENCES public.users (id),
  route_sequence SMALLINT NULL,
  handover_mode public.handover_enum NOT NULL,
  payment_mode public.payment_mode_enum NOT NULL,
  payment_status public.payment_status_enum NOT NULL,
  status public.order_status_enum NOT NULL,
  address_snapshot JSONB NOT NULL,
  subtotal_paise BIGINT NOT NULL,
  delivery_fee_paise BIGINT NOT NULL,
  exempt_total_paise BIGINT NOT NULL,
  taxable_total_paise BIGINT NOT NULL DEFAULT 0,
  cgst_total_paise BIGINT NOT NULL DEFAULT 0,
  sgst_total_paise BIGINT NOT NULL DEFAULT 0,
  total_amount_paise BIGINT NOT NULL,
  locked_amount_paise BIGINT NOT NULL DEFAULT 0,
  pg_order_id TEXT NULL,
  pg_payment_id TEXT NULL,
  expires_at TIMESTAMPTZ NULL,
  stock_deducted_at TIMESTAMPTZ NULL,
  stock_restored_at TIMESTAMPTZ NULL,
  pod_storage_path TEXT NULL,
  pod_uploaded_at TIMESTAMPTZ NULL,
  pod_source TEXT NULL,
  pod_gps_distance_m INT NULL,
  pod_purged_at TIMESTAMPTZ NULL,
  failure_fault TEXT NULL,
  failure_reason TEXT NULL,
  dispute_deducted_paise BIGINT NOT NULL DEFAULT 0,
  dispute_resolved_at TIMESTAMPTZ NULL,
  cod_settlement_id UUID NULL REFERENCES public.shift_cod_settlements (id),
  version INT NOT NULL DEFAULT 1,
  idempotency_key TEXT NOT NULL,
  delivered_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT orders_order_number_key UNIQUE (order_number),
  CONSTRAINT orders_invoice_number_key UNIQUE (invoice_number),
  CONSTRAINT orders_pg_order_id_key UNIQUE (pg_order_id),
  CONSTRAINT orders_pg_payment_id_key UNIQUE (pg_payment_id),
  CONSTRAINT orders_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT chk_orders_order_number_format CHECK (
    order_number ~ '^EG-[0-9]{2}[A-L][2-9A-HJ-KM-NP-Z]{4}$'
  ),
  CONSTRAINT chk_orders_subtotal CHECK (subtotal_paise >= 0),
  CONSTRAINT chk_orders_delivery_fee CHECK (delivery_fee_paise >= 0),
  CONSTRAINT chk_orders_exempt_total CHECK (exempt_total_paise >= 0),
  CONSTRAINT chk_orders_taxable_total CHECK (taxable_total_paise >= 0),
  CONSTRAINT chk_orders_cgst_total CHECK (cgst_total_paise >= 0),
  CONSTRAINT chk_orders_sgst_total CHECK (sgst_total_paise >= 0),
  CONSTRAINT chk_orders_total_amount CHECK (total_amount_paise >= 0),
  CONSTRAINT chk_orders_locked_amount CHECK (locked_amount_paise >= 0),
  CONSTRAINT chk_orders_pod_source CHECK (
    pod_source IS NULL OR pod_source IN ('CAMERA', 'GALLERY')
  ),
  CONSTRAINT chk_orders_pod_gps_distance CHECK (
    pod_gps_distance_m IS NULL OR pod_gps_distance_m >= 0
  ),
  CONSTRAINT chk_orders_failure_fault CHECK (
    failure_fault IS NULL OR failure_fault IN ('COMPANY', 'CUSTOMER')
  ),
  CONSTRAINT chk_orders_dispute_deducted CHECK (dispute_deducted_paise >= 0),
  CONSTRAINT chk_orders_version CHECK (version >= 1),
  CONSTRAINT chk_orders_total_equals_sub_plus_fee CHECK (
    total_amount_paise = subtotal_paise + delivery_fee_paise
  ),
  CONSTRAINT chk_orders_total_equals_tax_buckets CHECK (
    total_amount_paise = exempt_total_paise + taxable_total_paise + cgst_total_paise + sgst_total_paise
  )
);

CREATE INDEX idx_orders_ops_queue
  ON public.orders (delivery_date, slot_id, status);

CREATE INDEX idx_orders_partner_shift
  ON public.orders (assigned_partner_id, delivery_date, slot_id)
  WHERE assigned_partner_id IS NOT NULL;

CREATE INDEX idx_orders_user_history
  ON public.orders (user_id, created_at DESC);

CREATE INDEX idx_orders_pending_expiry
  ON public.orders (expires_at)
  WHERE status = 'PENDING_PAYMENT';

CREATE INDEX idx_orders_pod_purge
  ON public.orders (COALESCE(dispute_resolved_at, delivered_at, pod_uploaded_at))
  WHERE pod_storage_path IS NOT NULL
    AND pod_purged_at IS NULL
    AND status <> 'DISPUTED_HOLD';

CREATE INDEX idx_orders_gst_export
  ON public.orders (delivered_at, id)
  WHERE invoice_number IS NOT NULL;

CREATE INDEX idx_orders_cod_unsettled
  ON public.orders (assigned_partner_id, delivery_date, slot_id)
  WHERE payment_mode = 'COD'
    AND status = 'DELIVERED'
    AND cod_settlement_id IS NULL;

-- Table 20: order_items
CREATE TABLE public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders (id),
  variant_id UUID NOT NULL REFERENCES public.product_variants (id),
  product_name_snapshot TEXT NOT NULL,
  variant_label_snapshot TEXT NOT NULL,
  net_quantity_snapshot TEXT NOT NULL,
  hsn_code_snapshot TEXT NOT NULL,
  gst_rate_bps_snapshot SMALLINT NOT NULL,
  batch_number_snapshot TEXT NOT NULL,
  mrp_paise_snapshot BIGINT NOT NULL,
  unit_price_paise BIGINT NOT NULL,
  quantity SMALLINT NOT NULL,
  oos_refunded_qty SMALLINT NOT NULL DEFAULT 0,
  exempt_amount_paise BIGINT NOT NULL,
  taxable_amount_paise BIGINT NOT NULL DEFAULT 0,
  cgst_amount_paise BIGINT NOT NULL DEFAULT 0,
  sgst_amount_paise BIGINT NOT NULL DEFAULT 0,
  line_total_paise BIGINT NOT NULL,
  CONSTRAINT uq_order_items_order_variant UNIQUE (order_id, variant_id),
  CONSTRAINT chk_order_items_gst_rate CHECK (gst_rate_bps_snapshot >= 0),
  CONSTRAINT chk_order_items_mrp CHECK (mrp_paise_snapshot > 0),
  CONSTRAINT chk_order_items_unit_price CHECK (unit_price_paise > 0),
  CONSTRAINT chk_order_items_quantity CHECK (quantity >= 1),
  CONSTRAINT chk_order_items_oos_qty CHECK (
    oos_refunded_qty >= 0 AND oos_refunded_qty <= quantity
  ),
  CONSTRAINT chk_order_items_exempt CHECK (exempt_amount_paise >= 0),
  CONSTRAINT chk_order_items_taxable CHECK (taxable_amount_paise >= 0),
  CONSTRAINT chk_order_items_cgst CHECK (cgst_amount_paise >= 0),
  CONSTRAINT chk_order_items_sgst CHECK (sgst_amount_paise >= 0),
  CONSTRAINT chk_order_items_line_total CHECK (line_total_paise >= 0),
  CONSTRAINT chk_order_items_line_tax_sum CHECK (
    line_total_paise = exempt_amount_paise + taxable_amount_paise + cgst_amount_paise + sgst_amount_paise
  )
);

CREATE INDEX idx_order_items_order
  ON public.order_items (order_id);

-- Table 21: wallet_transactions (append-only double-entry ledger)
CREATE TABLE public.wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  order_id UUID NULL REFERENCES public.orders (id),
  txn_type public.wallet_txn_enum NOT NULL,
  amount_paise BIGINT NOT NULL,
  available_after_paise BIGINT NOT NULL,
  locked_after_paise BIGINT NOT NULL,
  reason TEXT NOT NULL,
  external_ref TEXT NULL,
  actor_user_id UUID NULL REFERENCES public.users (id),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT wallet_transactions_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT chk_wtxn_amount CHECK (amount_paise > 0),
  CONSTRAINT chk_wtxn_available_after CHECK (available_after_paise >= 0),
  CONSTRAINT chk_wtxn_locked_after CHECK (locked_after_paise >= 0)
);

CREATE INDEX idx_wtxn_user_created
  ON public.wallet_transactions (user_id, created_at DESC);

CREATE INDEX idx_wtxn_order
  ON public.wallet_transactions (order_id)
  WHERE order_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 7. GROUP 6: AUTOMATION, NOTIFICATIONS, GRIEVANCES, CMS, AUDIT & WA (Tables 22–30)
-- ----------------------------------------------------------------------------

-- Table 22: grievances
CREATE TABLE public.grievances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES public.users (id),
  order_id UUID NULL REFERENCES public.orders (id),
  issue_category TEXT NOT NULL,
  customer_note TEXT NOT NULL,
  recorded_copy_snapshot JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  resolution_note TEXT NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ NULL,
  resolved_by UUID NULL REFERENCES public.users (id),
  CONSTRAINT grievances_reference_number_key UNIQUE (reference_number),
  CONSTRAINT chk_grievances_ref_format CHECK (
    reference_number ~ '^GRV-[0-9]{2}[A-L][0-9]{3,}$'
  ),
  CONSTRAINT chk_grievances_status CHECK (status IN ('OPEN', 'RESOLVED'))
);

CREATE INDEX idx_grievances_user_status
  ON public.grievances (user_id, status);

-- Table 23: automation_schedules
CREATE TABLE public.automation_schedules (
  job_key TEXT PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  run_time_ist TIME NULL,
  interval_minutes SMALLINT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  locked_until TIMESTAMPTZ NULL,
  lock_token UUID NULL,
  last_run_at TIMESTAMPTZ NULL,
  last_completed_delivery_date DATE NULL,
  last_status TEXT NULL,
  last_error TEXT NULL,
  updated_by UUID NULL REFERENCES public.users (id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_automation_last_status CHECK (
    last_status IS NULL OR last_status IN ('SUCCEEDED', 'FAILED', 'RUNNING')
  )
);

-- Table 24: notification_campaigns
CREATE TABLE public.notification_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  channel TEXT NOT NULL,
  template_name TEXT NULL,
  message_body TEXT NOT NULL,
  filter_json JSONB NOT NULL,
  schedule_type TEXT NOT NULL,
  scheduled_date DATE NULL,
  run_time_ist TIME NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  last_run_ist_date DATE NULL,
  created_by UUID NOT NULL REFERENCES public.users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_campaigns_channel CHECK (channel IN ('IN_APP', 'WHATSAPP', 'BOTH')),
  CONSTRAINT chk_campaigns_schedule_type CHECK (
    schedule_type IN ('INSTANT', 'ONCE', 'RECURRING_DAILY')
  ),
  CONSTRAINT chk_campaigns_once_date CHECK (
    schedule_type <> 'ONCE' OR scheduled_date IS NOT NULL
  )
);

CREATE INDEX idx_campaigns_enabled
  ON public.notification_campaigns (is_enabled, schedule_type)
  WHERE is_enabled = true;

-- Table 25: notification_outbox
CREATE TABLE public.notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  phone TEXT NOT NULL,
  category TEXT NOT NULL,
  template_name TEXT NOT NULL,
  template_vars JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  processing_started_at TIMESTAMPTZ NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider_msg_id TEXT NULL,
  last_error TEXT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notification_outbox_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT chk_outbox_category CHECK (category IN ('TRANSACTIONAL', 'MARKETING')),
  CONSTRAINT chk_outbox_status CHECK (
    status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'SKIPPED_OPT_OUT', 'SKIPPED_RESTORE')
  ),
  CONSTRAINT chk_outbox_attempts CHECK (attempts >= 0)
);

CREATE INDEX idx_outbox_pending
  ON public.notification_outbox (next_retry_at, created_at)
  WHERE status = 'PENDING';

CREATE INDEX idx_outbox_stale
  ON public.notification_outbox (processing_started_at)
  WHERE status = 'PROCESSING';

-- Table 26: user_notifications
CREATE TABLE public.user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users (id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_url TEXT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_notifs_unread
  ON public.user_notifications (user_id, created_at DESC)
  WHERE is_read = false;

-- Table 27: cms_and_settings
CREATE TABLE public.cms_and_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by UUID NULL REFERENCES public.users (id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Table 28: security_audit_logs (append-only, 366-day retention)
CREATE TABLE public.security_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id UUID NULL REFERENCES public.users (id),
  actor_role TEXT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_created
  ON public.security_audit_logs (created_at DESC);

CREATE INDEX idx_audit_target
  ON public.security_audit_logs (target_type, target_id);

-- Table 29: whatsapp_sessions
CREATE TABLE public.whatsapp_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NULL,
  whatsapp_bsuid TEXT NULL,
  user_id UUID NULL REFERENCES public.users (id),
  step TEXT NOT NULL,
  state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT whatsapp_sessions_whatsapp_bsuid_key UNIQUE (whatsapp_bsuid)
);

CREATE INDEX idx_wa_sessions_phone
  ON public.whatsapp_sessions (phone)
  WHERE phone IS NOT NULL;

-- Table 30: whatsapp_webhook_events
CREATE TABLE public.whatsapp_webhook_events (
  wamid TEXT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);