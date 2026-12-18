-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 1 Quote, Checkout & Wallet RPCs
-- File: supabase/migrations/0003_rpc_quote_checkout_wallet.sql
-- Scope: RPCs #1 (rpc_calculate_order_quote), #5 (rpc_checkout_one_time),
--        #6 (rpc_confirm_pg_order), #7 (rpc_expire_pending_pg_orders),
--        #18 (rpc_admin_adjust_wallet)
-- Security: Strictly SECURITY INVOKER + SET search_path = '' (service_role only)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC #1: public.rpc_calculate_order_quote
-- Single authoritative quote engine (PRD-075, PRD-077, PRD-078, PRD-103).
-- Computes live item totals, 4-step delivery fee (grace buffer -> slabs /
-- base+km -> MOV waiver -> Express modifier AFTER MOV), and CGST composite
-- supply tax splits (bundling delivery fee inside exempt_total_paise).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_calculate_order_quote(
  p_items JSONB,
  p_distance_km NUMERIC,
  p_slot_id UUID,
  p_fee_scope public.fee_scope_enum DEFAULT 'ONE_TIME'::public.fee_scope_enum,
  p_delivery_fee_override_paise BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_slot public.delivery_slots%ROWTYPE;
  v_fee_cfg public.delivery_fee_configs%ROWTYPE;
  v_item_count INT;
  v_distinct_count INT;
  v_rec RECORD;
  v_variant public.product_variants%ROWTYPE;
  v_parent public.parent_products%ROWTYPE;
  v_unit_price BIGINT;
  v_line_total BIGINT;
  v_line_exempt BIGINT;
  v_line_taxable BIGINT;
  v_line_tax_total BIGINT;
  v_line_cgst BIGINT;
  v_line_sgst BIGINT;
  v_subtotal_paise BIGINT := 0;
  v_items_exempt_paise BIGINT := 0;
  v_items_taxable_paise BIGINT := 0;
  v_items_cgst_paise BIGINT := 0;
  v_items_sgst_paise BIGINT := 0;
  v_effective_km NUMERIC;
  v_base_fee_paise BIGINT := 0;
  v_post_mov_fee_paise BIGINT := 0;
  v_delivery_fee_paise BIGINT := 0;
  v_mov_waived BOOLEAN := false;
  v_exempt_total_paise BIGINT;
  v_total_amount_paise BIGINT;
  v_quoted_items JSONB := '[]'::jsonb;
BEGIN
  -- 1. Validate inputs & cart cardinality (PRD-091: 1..20 distinct variants)
  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_items must be a non-empty JSON array'
      USING ERRCODE = 'P0001';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 20 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cart must contain between 1 and 20 line items'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_distance_km IS NULL OR p_distance_km < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_distance_km must be >= 0'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_delivery_fee_override_paise IS NOT NULL AND p_delivery_fee_override_paise < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_delivery_fee_override_paise must be >= 0'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(DISTINCT (elem->>'variant_id')::UUID)
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_items) AS elem;

  IF v_distinct_count <> v_item_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate variant_id entries in cart payload'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Validate active delivery slot & fee configuration
  SELECT *
  INTO v_slot
  FROM public.delivery_slots
  WHERE id = p_slot_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery slot not found or inactive'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_fee_cfg
  FROM public.delivery_fee_configs
  WHERE applies_to = p_fee_scope;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery fee config missing for scope %', p_fee_scope::text
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Evaluate each line item in deterministic variant_id order
  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'quantity')::INT AS quantity,
      COALESCE(NULLIF(elem->>'pricing_tier', ''), p_fee_scope::text) AS pricing_tier
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    ORDER BY (elem->>'variant_id')::UUID ASC
  LOOP
    IF v_rec.variant_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each item must specify a valid variant_id'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.quantity IS NULL OR v_rec.quantity < 1 OR v_rec.quantity > 50 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be between 1 and 50'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.pricing_tier NOT IN ('ONE_TIME', 'SUBSCRIPTION') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invalid pricing_tier %', v_rec.pricing_tier
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_variant
    FROM public.product_variants
    WHERE id = v_rec.variant_id;

    IF NOT FOUND OR v_variant.is_archived THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Product variant % is unavailable or archived', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_parent
    FROM public.parent_products
    WHERE id = v_variant.parent_product_id;

    IF NOT FOUND OR v_parent.is_archived THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Parent product for variant % is archived', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.pricing_tier = 'SUBSCRIPTION' AND NOT v_variant.allow_subscription THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Variant % does not allow subscription ordering', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.pricing_tier = 'ONE_TIME' AND NOT v_variant.allow_one_time THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Variant % does not allow one-time ordering', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    v_unit_price := CASE
      WHEN v_rec.pricing_tier = 'SUBSCRIPTION' THEN v_variant.subscription_price_paise
      ELSE v_variant.one_time_price_paise
    END;

    v_line_total := v_unit_price * v_rec.quantity;

    IF v_variant.gst_rate_bps = 0 THEN
      v_line_exempt := v_line_total;
      v_line_taxable := 0;
      v_line_cgst := 0;
      v_line_sgst := 0;
    ELSE
      v_line_exempt := 0;
      v_line_taxable := pg_catalog.round(
        (v_line_total::NUMERIC * 10000::NUMERIC) / (10000 + v_variant.gst_rate_bps)::NUMERIC
      )::BIGINT;
      v_line_tax_total := v_line_total - v_line_taxable;
      v_line_cgst := v_line_tax_total / 2;
      v_line_sgst := v_line_tax_total - v_line_cgst;
    END IF;

    v_subtotal_paise := v_subtotal_paise + v_line_total;
    v_items_exempt_paise := v_items_exempt_paise + v_line_exempt;
    v_items_taxable_paise := v_items_taxable_paise + v_line_taxable;
    v_items_cgst_paise := v_items_cgst_paise + v_line_cgst;
    v_items_sgst_paise := v_items_sgst_paise + v_line_sgst;

    v_quoted_items := v_quoted_items || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'variant_id', v_variant.id,
        'parent_product_id', v_parent.id,
        'pricing_tier', v_rec.pricing_tier,
        'product_name_snapshot', v_parent.name,
        'variant_label_snapshot', v_variant.label,
        'net_quantity_snapshot', v_variant.net_quantity,
        'hsn_code_snapshot', v_variant.hsn_code,
        'gst_rate_bps_snapshot', v_variant.gst_rate_bps,
        'batch_number_snapshot', v_parent.batch_number,
        'mrp_paise_snapshot', v_variant.mrp_paise,
        'unit_price_paise', v_unit_price,
        'quantity', v_rec.quantity,
        'exempt_amount_paise', v_line_exempt,
        'taxable_amount_paise', v_line_taxable,
        'cgst_amount_paise', v_line_cgst,
        'sgst_amount_paise', v_line_sgst,
        'line_total_paise', v_line_total
      )
    );
  END LOOP;

  -- 4. Exact 4-Step Delivery Fee Calculation Order (PRD-078)
  -- Step 1: Grace Buffer
  v_effective_km := GREATEST(0::NUMERIC, p_distance_km - v_fee_cfg.grace_buffer_km);

  -- Step 2: Base Fee (SLABS or BASE_PLUS_KM)
  IF v_fee_cfg.pricing_mode = 'SLABS'::public.fee_mode_enum THEN
    SELECT (slab->>'fee_paise')::BIGINT
    INTO v_base_fee_paise
    FROM pg_catalog.jsonb_array_elements(v_fee_cfg.slabs_json) AS slab
    WHERE v_effective_km >= (slab->>'min_km')::NUMERIC
      AND (slab->>'max_km' IS NULL OR v_effective_km <= (slab->>'max_km')::NUMERIC)
    ORDER BY (slab->>'min_km')::NUMERIC ASC
    LIMIT 1;

    IF v_base_fee_paise IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: No delivery fee slab matched effective_km %', v_effective_km
        USING ERRCODE = 'P0001';
    END IF;
  ELSE
    v_base_fee_paise := v_fee_cfg.base_fee_paise
      + (pg_catalog.ceil(v_effective_km)::BIGINT * v_fee_cfg.per_km_fee_paise);
  END IF;

  -- Step 3: MOV Free-Delivery Waiver
  IF v_subtotal_paise >= v_fee_cfg.mov_free_above_paise THEN
    v_post_mov_fee_paise := 0;
    v_mov_waived := true;
  ELSE
    v_post_mov_fee_paise := v_base_fee_paise;
    v_mov_waived := false;
  END IF;

  -- Step 4: Express Slot Modifier (strictly AFTER MOV waiver)
  IF v_slot.express_modifier_type = 'SURCHARGE'::public.express_mod_enum THEN
    v_delivery_fee_paise := v_post_mov_fee_paise + v_slot.express_modifier_paise;
  ELSIF v_slot.express_modifier_type = 'MIN_FLOOR'::public.express_mod_enum THEN
    v_delivery_fee_paise := GREATEST(v_post_mov_fee_paise, v_slot.express_modifier_paise);
  ELSE
    v_delivery_fee_paise := v_post_mov_fee_paise;
  END IF;

  -- Optional SUPER_ADMIN ₹0 / custom delivery fee override (ADMIN_MANUAL only)
  IF p_delivery_fee_override_paise IS NOT NULL THEN
    v_delivery_fee_paise := p_delivery_fee_override_paise;
  END IF;

  -- 5. CGST Composite Supply bundling (PRD-103): delivery fee inside exempt_total_paise
  v_exempt_total_paise := v_items_exempt_paise + v_delivery_fee_paise;
  v_total_amount_paise := v_subtotal_paise + v_delivery_fee_paise;

  RETURN pg_catalog.jsonb_build_object(
    'fee_scope', p_fee_scope::text,
    'slot_id', v_slot.id,
    'distance_km', p_distance_km,
    'effective_km', v_effective_km,
    'base_fee_paise', v_base_fee_paise,
    'mov_free_above_paise', v_fee_cfg.mov_free_above_paise,
    'mov_waived', v_mov_waived,
    'express_modifier_type', v_slot.express_modifier_type::text,
    'express_modifier_paise', v_slot.express_modifier_paise,
    'subtotal_paise', v_subtotal_paise,
    'delivery_fee_paise', v_delivery_fee_paise,
    'exempt_total_paise', v_exempt_total_paise,
    'taxable_total_paise', v_items_taxable_paise,
    'cgst_total_paise', v_items_cgst_paise,
    'sgst_total_paise', v_items_sgst_paise,
    'total_amount_paise', v_total_amount_paise,
    'items', v_quoted_items
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #5: public.rpc_checkout_one_time
-- Unified Web + WhatsApp One-Time checkout (PRD-070, PRD-075, PRD-080,
-- PRD-090, PRD-091, PRD-092, PRD-101, PRD-147, PRD-166).
-- Lock order: product_variants (ORDER BY id ASC) -> wallets (FOR UPDATE).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_checkout_one_time(
  p_user_id UUID,
  p_source public.order_source_enum,
  p_items JSONB,
  p_address_id UUID,
  p_slot_id UUID,
  p_delivery_date DATE,
  p_handover_mode public.handover_enum,
  p_payment_mode public.payment_mode_enum,
  p_expected_total_paise BIGINT,
  p_idempotency_key TEXT,
  p_whatsapp_address_snapshot JSONB DEFAULT NULL,
  p_whatsapp_distance_km NUMERIC DEFAULT NULL,
  p_whatsapp_is_serviceable BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing public.orders%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_addr public.addresses%ROWTYPE;
  v_slot public.delivery_slots%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_distance_km NUMERIC;
  v_address_snapshot JSONB;
  v_ist_now TIMESTAMP;
  v_today_ist DATE;
  v_ist_time TIME;
  v_item_count INT;
  v_distinct_count INT;
  v_rec RECORD;
  v_variant public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_clean_items JSONB;
  v_quote JSONB;
  v_subtotal_paise BIGINT;
  v_delivery_fee_paise BIGINT;
  v_exempt_total_paise BIGINT;
  v_taxable_total_paise BIGINT;
  v_cgst_total_paise BIGINT;
  v_sgst_total_paise BIGINT;
  v_total_amount_paise BIGINT;
  v_cod_cfg JSONB;
  v_max_cod_order_paise BIGINT := 200000;
  v_max_open_cod_orders INT := 2;
  v_cod_cooldown_seconds INT := 60;
  v_open_cod_count INT;
  v_recent_cod_exists BOOLEAN;
  v_open_pg_count INT;
  v_any_stock_deducted BOOLEAN := false;
  v_order_status public.order_status_enum;
  v_payment_status public.payment_status_enum;
  v_locked_amount_paise BIGINT := 0;
  v_expires_at TIMESTAMPTZ := NULL;
  v_order_id UUID;
  v_order_number TEXT;
  v_alphabet CONSTANT TEXT := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_months CONSTANT TEXT := 'ABCDEFGHIJKL';
  v_rand_bytes BYTEA;
  v_attempt INT;
  v_constraint_name TEXT;
  v_q_item JSONB;
  v_new_available BIGINT;
  v_new_locked BIGINT;
  
BEGIN
  -- 1. Validate core arguments
  IF p_user_id IS NULL
     OR p_idempotency_key IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id and idempotency_key are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_source NOT IN ('WEB'::public.order_source_enum, 'WHATSAPP'::public.order_source_enum) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rpc_checkout_one_time supports WEB or WHATSAPP source only'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_payment_mode NOT IN (
    'WALLET'::public.payment_mode_enum,
    'ONLINE_PG'::public.payment_mode_enum,
    'COD'::public.payment_mode_enum
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid payment_mode for customer checkout'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_items must be a non-empty JSON array'
      USING ERRCODE = 'P0001';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 20 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cart must contain between 1 and 20 line items'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(DISTINCT (elem->>'variant_id')::UUID)
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_items) AS elem;

  IF v_distinct_count <> v_item_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate variant_id entries in cart payload'
      USING ERRCODE = 'P0001';
  END IF;

 -- 2. Serialize identical idempotency_key retries, then check replay (PRD-166 #2 & #5)
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('idem_checkout:' || p_idempotency_key)
  );

  SELECT *
  INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.user_id <> p_user_id THEN
      RAISE EXCEPTION 'FORBIDDEN: Idempotency key belongs to another user'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'order_id', v_existing.id,
      'order_number', v_existing.order_number,
      'status', v_existing.status::text,
      'payment_status', v_existing.payment_status::text,
      'subtotal_paise', v_existing.subtotal_paise,
      'delivery_fee_paise', v_existing.delivery_fee_paise,
      'total_amount_paise', v_existing.total_amount_paise,
      'pg_order_id', v_existing.pg_order_id,
      'expires_at', v_existing.expires_at
    );
  END IF;

  -- 3. Verify active customer & deletion freeze (PRD-110)
  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = p_user_id;

  IF NOT FOUND
     OR NOT v_user.is_active
     OR v_user.anonymized_at IS NOT NULL
     OR v_user.role <> 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Customer account is inactive or ineligible'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_user.deletion_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel your account deletion request before placing orders'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Resolve & verify serviceable delivery address
  IF p_address_id IS NOT NULL THEN
    SELECT *
    INTO v_addr
    FROM public.addresses
    WHERE id = p_address_id
      AND user_id = p_user_id
      AND is_deleted = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Delivery address not found'
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_addr.is_serviceable THEN
      RAISE EXCEPTION 'OUT_OF_SERVICE_AREA: Selected address is outside active delivery zones'
        USING ERRCODE = 'P0001';
    END IF;

    v_distance_km := v_addr.distance_km;
    v_address_snapshot := pg_catalog.jsonb_build_object(
      'address_id', v_addr.id,
      'tag', v_addr.tag,
      'recipient_name', v_addr.recipient_name,
      'phone', v_user.phone,
      'flat_floor', v_addr.flat_floor,
      'building_street', v_addr.building_street,
      'landmark', v_addr.landmark,
      'city', 'Hyderabad',
      'pincode', v_addr.pincode,
      'state', 'Telangana',
      'state_code', '36',
      'lat', v_addr.lat,
      'lng', v_addr.lng,
      'distance_km', v_addr.distance_km
    );
  ELSIF p_source = 'WHATSAPP'::public.order_source_enum THEN
    IF NOT COALESCE(p_whatsapp_is_serviceable, false) THEN
      RAISE EXCEPTION 'OUT_OF_SERVICE_AREA: WhatsApp GPS location is outside active delivery zones'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_whatsapp_address_snapshot IS NULL
       OR p_whatsapp_distance_km IS NULL
       OR p_whatsapp_distance_km < 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: WhatsApp checkout requires valid location snapshot and distance_km'
        USING ERRCODE = 'P0001';
    END IF;

    v_distance_km := p_whatsapp_distance_km;
    v_address_snapshot := p_whatsapp_address_snapshot
      || pg_catalog.jsonb_build_object(
           'state', 'Telangana',
           'state_code', '36',
           'distance_km', p_whatsapp_distance_km
         );
  ELSE
    RAISE EXCEPTION 'VALIDATION_ERROR: address_id is required for Web checkout'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Delivery date bounds (today..today+7 IST) & today-only slot cutoff (PRD-090)
  v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';
  v_today_ist := v_ist_now::DATE;
  v_ist_time := v_ist_now::TIME;

  IF p_delivery_date IS NULL
     OR p_delivery_date < v_today_ist
     OR p_delivery_date > (v_today_ist + 7) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery date must be between today and today + 7 days (IST)'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_slot
  FROM public.delivery_slots
  WHERE id = p_slot_id
    AND is_active = true
    AND slot_type = 'ONE_TIME'::public.slot_type_enum;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid or inactive One-Time delivery slot'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_delivery_date = v_today_ist AND v_ist_time >= v_slot.cutoff_time THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Delivery slot cutoff time has passed for today'
      USING ERRCODE = 'P0001';
  END IF;

  -- 6. MANDATORY LOCKING ORDER (PRD-147 #1):
  --    (a) Lock requested product_variants in ascending id order FOR UPDATE
  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'quantity')::INT AS quantity
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    ORDER BY (elem->>'variant_id')::UUID ASC
  LOOP
    IF v_rec.quantity IS NULL OR v_rec.quantity < 1 OR v_rec.quantity > 50 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Line item quantity must be between 1 and 50'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_variant
    FROM public.product_variants
    WHERE id = v_rec.variant_id
    FOR UPDATE;

    IF NOT FOUND OR v_variant.is_archived THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Variant % is unavailable or archived', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    SELECT is_archived
    INTO v_parent_archived
    FROM public.parent_products
    WHERE id = v_variant.parent_product_id;

    IF COALESCE(v_parent_archived, true) THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Parent product for variant % is archived', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_variant.allow_one_time THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Variant % does not allow One-Time orders', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_variant.one_time_in_stock THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Variant % is currently out of stock', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    IF v_variant.one_time_stock_count IS NOT NULL
       AND v_variant.one_time_stock_count < v_rec.quantity THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Insufficient stock for variant %', v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  --    (b) Lock wallets FOR UPDATE (serializes balance & per-user COD/PG cap checks)
  SELECT *
  INTO v_wallet
  FROM public.wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.wallets (user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT *
    INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;
  END IF;

  -- 7. Compute authoritative quote (force ONE_TIME pricing tier) & enforce expected_total_paise (PRD-075)
  SELECT pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'variant_id', (elem->>'variant_id')::UUID,
      'quantity', (elem->>'quantity')::INT,
      'pricing_tier', 'ONE_TIME'
    )
    ORDER BY (elem->>'variant_id')::UUID ASC
  )
  INTO v_clean_items
  FROM pg_catalog.jsonb_array_elements(p_items) AS elem;

  v_quote := public.rpc_calculate_order_quote(
    v_clean_items,
    v_distance_km,
    p_slot_id,
    'ONE_TIME'::public.fee_scope_enum,
    NULL
  );

  v_subtotal_paise := (v_quote->>'subtotal_paise')::BIGINT;
  v_delivery_fee_paise := (v_quote->>'delivery_fee_paise')::BIGINT;
  v_exempt_total_paise := (v_quote->>'exempt_total_paise')::BIGINT;
  v_taxable_total_paise := (v_quote->>'taxable_total_paise')::BIGINT;
  v_cgst_total_paise := (v_quote->>'cgst_total_paise')::BIGINT;
  v_sgst_total_paise := (v_quote->>'sgst_total_paise')::BIGINT;
  v_total_amount_paise := (v_quote->>'total_amount_paise')::BIGINT;

  IF p_expected_total_paise IS NOT NULL AND p_expected_total_paise <> v_total_amount_paise THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'PRICE_CHANGED',
      'fresh_quote', v_quote
    );
  END IF;

  -- 8. Payment-mode guards, COD & pending-PG hoarding caps (PRD-092)
  IF p_payment_mode = 'COD'::public.payment_mode_enum THEN
    IF v_user.cod_blocked THEN
      RAISE EXCEPTION 'COD_BLOCKED: Cash on Delivery is disabled for this account'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT value_json
    INTO v_cod_cfg
    FROM public.cms_and_settings
    WHERE key = 'cod_limits';

    IF v_cod_cfg IS NOT NULL THEN
      v_max_cod_order_paise := COALESCE((v_cod_cfg->>'max_cod_order_paise')::BIGINT, 200000);
      v_max_open_cod_orders := COALESCE((v_cod_cfg->>'max_open_cod_orders')::INT, 2);
      v_cod_cooldown_seconds := COALESCE((v_cod_cfg->>'cod_cooldown_seconds')::INT, 60);
    END IF;

    IF v_total_amount_paise > v_max_cod_order_paise THEN
      RAISE EXCEPTION 'COD_MAX_EXCEEDED: Order total exceeds maximum COD limit'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT COUNT(*)
    INTO v_open_cod_count
    FROM public.orders
    WHERE user_id = p_user_id
      AND payment_mode = 'COD'::public.payment_mode_enum
      AND status IN (
        'CONFIRMED'::public.order_status_enum,
        'ASSIGNED'::public.order_status_enum,
        'OUT_FOR_DELIVERY'::public.order_status_enum
      );

    IF v_open_cod_count >= v_max_open_cod_orders THEN
      RAISE EXCEPTION 'COD_LIMIT_REACHED: Maximum open COD orders reached'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.orders
      WHERE user_id = p_user_id
        AND payment_mode = 'COD'::public.payment_mode_enum
        AND created_at > NOW() - (v_cod_cooldown_seconds * INTERVAL '1 second')
    )
    INTO v_recent_cod_exists;

    IF v_recent_cod_exists THEN
      RAISE EXCEPTION 'RATE_LIMITED: Please wait % seconds between COD orders', v_cod_cooldown_seconds
        USING ERRCODE = 'P0001';
    END IF;

    v_order_status := 'CONFIRMED'::public.order_status_enum;
    v_payment_status := 'PENDING_COD'::public.payment_status_enum;
    v_locked_amount_paise := 0;
    v_expires_at := NULL;

  ELSIF p_payment_mode = 'ONLINE_PG'::public.payment_mode_enum THEN
    SELECT COUNT(*)
    INTO v_open_pg_count
    FROM public.orders
    WHERE user_id = p_user_id
      AND status = 'PENDING_PAYMENT'::public.order_status_enum;

    IF v_open_pg_count >= 2 THEN
      RAISE EXCEPTION 'PENDING_PG_LIMIT: Maximum 2 open pending online payment orders allowed'
        USING ERRCODE = 'P0001';
    END IF;

    v_order_status := 'PENDING_PAYMENT'::public.order_status_enum;
    v_payment_status := 'PENDING_PAYMENT'::public.payment_status_enum;
    v_locked_amount_paise := 0;
    v_expires_at := NOW() + INTERVAL '15 minutes';

  ELSE
    -- WALLET
    IF v_wallet.available_balance_paise < v_total_amount_paise THEN
      RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE: Insufficient available wallet balance'
        USING ERRCODE = 'P0001';
    END IF;

    v_order_status := 'CONFIRMED'::public.order_status_enum;
    v_payment_status := 'LOCKED'::public.payment_status_enum;
    v_locked_amount_paise := v_total_amount_paise;
    v_expires_at := NULL;
  END IF;

  -- 9. Decrement finite One-Time stock counters (already locked FOR UPDATE)
  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'quantity')::INT AS quantity
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    ORDER BY (elem->>'variant_id')::UUID ASC
  LOOP
    UPDATE public.product_variants
    SET one_time_stock_count = one_time_stock_count - v_rec.quantity,
        updated_at = NOW()
    WHERE id = v_rec.variant_id
      AND one_time_stock_count IS NOT NULL;

    IF FOUND THEN
      v_any_stock_deducted := true;
    END IF;
  END LOOP;

  -- 10. Insert order with 5-attempt 23505 retry strictly on orders_order_number_key
  FOR v_attempt IN 1..5 LOOP
    v_rand_bytes := pg_catalog.sha256(pg_catalog.gen_random_uuid()::text::bytea);
    v_order_number := 'EG-'
      || pg_catalog.to_char(v_ist_now, 'YY')
      || pg_catalog.substr(v_months, EXTRACT(MONTH FROM v_ist_now)::INT, 1)
      || pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(v_rand_bytes, 0) % 31) + 1, 1)
      || pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(v_rand_bytes, 1) % 31) + 1, 1)
      || pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(v_rand_bytes, 2) % 31) + 1, 1)
      || pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(v_rand_bytes, 3) % 31) + 1, 1);

    BEGIN
      INSERT INTO public.orders (
        order_number,
        user_id,
        source,
        order_type,
        delivery_date,
        slot_id,
        handover_mode,
        payment_mode,
        payment_status,
        status,
        address_snapshot,
        subtotal_paise,
        delivery_fee_paise,
        exempt_total_paise,
        taxable_total_paise,
        cgst_total_paise,
        sgst_total_paise,
        total_amount_paise,
        locked_amount_paise,
        expires_at,
        stock_deducted_at,
        idempotency_key
      )
      VALUES (
        v_order_number,
        p_user_id,
        p_source,
        'ONE_TIME'::public.order_type_enum,
        p_delivery_date,
        p_slot_id,
        p_handover_mode,
        p_payment_mode,
        v_payment_status,
        v_order_status,
        v_address_snapshot,
        v_subtotal_paise,
        v_delivery_fee_paise,
        v_exempt_total_paise,
        v_taxable_total_paise,
        v_cgst_total_paise,
        v_sgst_total_paise,
        v_total_amount_paise,
        v_locked_amount_paise,
        v_expires_at,
        CASE WHEN v_any_stock_deducted THEN NOW() ELSE NULL END,
        p_idempotency_key
      )
      RETURNING id INTO v_order_id;

      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
        IF v_constraint_name = 'orders_order_number_key' AND v_attempt < 5 THEN
          CONTINUE;
        ELSE
          RAISE;
        END IF;
    END;
  END LOOP;

  -- 11. Insert immutable order_items snapshots
  FOR v_q_item IN
    SELECT value FROM pg_catalog.jsonb_array_elements(v_quote->'items')
  LOOP
    INSERT INTO public.order_items (
      order_id,
      variant_id,
      product_name_snapshot,
      variant_label_snapshot,
      net_quantity_snapshot,
      hsn_code_snapshot,
      gst_rate_bps_snapshot,
      batch_number_snapshot,
      mrp_paise_snapshot,
      unit_price_paise,
      quantity,
      exempt_amount_paise,
      taxable_amount_paise,
      cgst_amount_paise,
      sgst_amount_paise,
      line_total_paise
    )
    VALUES (
      v_order_id,
      (v_q_item->>'variant_id')::UUID,
      v_q_item->>'product_name_snapshot',
      v_q_item->>'variant_label_snapshot',
      v_q_item->>'net_quantity_snapshot',
      v_q_item->>'hsn_code_snapshot',
      (v_q_item->>'gst_rate_bps_snapshot')::SMALLINT,
      v_q_item->>'batch_number_snapshot',
      (v_q_item->>'mrp_paise_snapshot')::BIGINT,
      (v_q_item->>'unit_price_paise')::BIGINT,
      (v_q_item->>'quantity')::SMALLINT,
      (v_q_item->>'exempt_amount_paise')::BIGINT,
      (v_q_item->>'taxable_amount_paise')::BIGINT,
      (v_q_item->>'cgst_amount_paise')::BIGINT,
      (v_q_item->>'sgst_amount_paise')::BIGINT,
      (v_q_item->>'line_total_paise')::BIGINT
    );
  END LOOP;

  -- 12. Escrow wallet lock for WALLET checkout (skip 0-paise ledger insert)
  IF p_payment_mode = 'WALLET'::public.payment_mode_enum AND v_total_amount_paise > 0 THEN
    v_new_available := v_wallet.available_balance_paise - v_total_amount_paise;
    v_new_locked := v_wallet.locked_balance_paise + v_total_amount_paise;

    UPDATE public.wallets
    SET available_balance_paise = v_new_available,
        locked_balance_paise = v_new_locked,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    INSERT INTO public.wallet_transactions (
      user_id,
      order_id,
      txn_type,
      amount_paise,
      available_after_paise,
      locked_after_paise,
      reason,
      actor_user_id,
      idempotency_key
    )
    VALUES (
      p_user_id,
      v_order_id,
      'LOCK'::public.wallet_txn_enum,
      v_total_amount_paise,
      v_new_available,
      v_new_locked,
      'Escrow lock for One-Time order ' || v_order_number,
      p_user_id,
      'ORDER_LOCK_' || v_order_id::text
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', v_order_status::text,
    'payment_status', v_payment_status::text,
    'subtotal_paise', v_subtotal_paise,
    'delivery_fee_paise', v_delivery_fee_paise,
    'total_amount_paise', v_total_amount_paise,
    'pg_order_id', NULL,
    'expires_at', v_expires_at,
    'quote', v_quote
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #6: public.rpc_confirm_pg_order
-- Handles HMAC-verified captured PG webhooks for both ORDER and WALLET_TOPUP
-- (PRD-070, PRD-072, PRD-099, PRD-155, PRD-166 #5/#6/#7).
-- Auto-credits late/duplicate captured payments to wallets.available_balance_paise
-- and logs ORPHANED_PAYMENT_DELETED_USER without crediting if user is anonymized.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_confirm_pg_order(
  p_purpose TEXT,
  p_ref_id UUID,
  p_pg_order_id TEXT,
  p_pg_payment_id TEXT,
  p_amount_paise BIGINT,
  p_currency TEXT,
  p_event_status TEXT DEFAULT 'captured'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_topup public.wallet_topups%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_new_available BIGINT;
  v_already_credited BOOLEAN;
  v_late_key TEXT;
BEGIN
  IF p_purpose NOT IN ('ORDER', 'WALLET_TOPUP') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_purpose must be ORDER or WALLET_TOPUP'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_pg_payment_id IS NULL OR pg_catalog.length(pg_catalog.btrim(p_pg_payment_id)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_pg_payment_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_amount_paise must be > 0'
      USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.upper(COALESCE(p_currency, '')) <> 'INR' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Currency must be INR'
      USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.lower(COALESCE(p_event_status, '')) <> 'captured' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Only captured PG payments may confirm orders or top-ups'
      USING ERRCODE = 'P0001';
  END IF;

  v_late_key := 'LATE_PG_' || p_pg_payment_id;

  -- ==========================================================================
  -- BRANCH A: purpose = 'ORDER'
  -- ==========================================================================
  IF p_purpose = 'ORDER' THEN
    SELECT *
    INTO v_order
    FROM public.orders
    WHERE (p_ref_id IS NOT NULL AND id = p_ref_id)
       OR (p_pg_order_id IS NOT NULL AND pg_order_id = p_pg_order_id)
    ORDER BY id ASC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Order not found for PG confirmation'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_order.payment_mode <> 'ONLINE_PG'::public.payment_mode_enum THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Order % is not an ONLINE_PG order', v_order.id
        USING ERRCODE = 'P0001';
    END IF;

    -- Idempotent replay on exact same pg_payment_id
    IF v_order.pg_payment_id = p_pg_payment_id THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'action', 'IDEMPOTENT_REPLAY',
        'alert_sentry', false,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'status', v_order.status::text,
        'payment_status', v_order.payment_status::text
      );
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.wallet_transactions
      WHERE idempotency_key = v_late_key
    )
    INTO v_already_credited;

    IF v_already_credited THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'action', 'IDEMPOTENT_REPLAY',
        'alert_sentry', false,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'status', v_order.status::text,
        'payment_status', v_order.payment_status::text
      );
    END IF;

    SELECT *
    INTO v_user
    FROM public.users
    WHERE id = v_order.user_id
    FOR UPDATE;

    -- Case A1: Standard confirmation (PENDING_PAYMENT -> CONFIRMED / PAID)
    IF v_order.status = 'PENDING_PAYMENT'::public.order_status_enum THEN
      IF p_amount_paise <> v_order.total_amount_paise THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Captured amount % mismatches order total %',
          p_amount_paise, v_order.total_amount_paise
          USING ERRCODE = 'P0001';
      END IF;

      IF v_user.anonymized_at IS NOT NULL THEN
        INSERT INTO public.security_audit_logs (
          actor_user_id,
          actor_role,
          action,
          target_type,
          target_id,
          metadata_json
        )
        VALUES (
          NULL,
          'SYSTEM_WEBHOOK',
          'ORPHANED_PAYMENT_DELETED_USER',
          'order',
          v_order.id::text,
          pg_catalog.jsonb_build_object(
            'order_number', v_order.order_number,
            'pg_order_id', p_pg_order_id,
            'pg_payment_id', p_pg_payment_id,
            'amount_paise', p_amount_paise,
            'order_status', v_order.status::text
          )
        );

        RETURN pg_catalog.jsonb_build_object(
          'ok', true,
          'action', 'ORPHANED_PAYMENT_DELETED_USER',
          'alert_sentry', true,
          'order_id', v_order.id,
          'order_number', v_order.order_number,
          'pg_payment_id', p_pg_payment_id,
          'amount_paise', p_amount_paise
        );
      END IF;

      UPDATE public.orders
      SET status = 'CONFIRMED'::public.order_status_enum,
          payment_status = 'PAID'::public.payment_status_enum,
          pg_order_id = COALESCE(pg_order_id, p_pg_order_id),
          pg_payment_id = p_pg_payment_id,
          version = version + 1,
          updated_at = NOW()
      WHERE id = v_order.id;

      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'action', 'ORDER_CONFIRMED',
        'alert_sentry', false,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'status', 'CONFIRMED',
        'payment_status', 'PAID'
      );
    END IF;

    -- Case A2: Late payment on EXPIRED/CANCELLED or duplicate second pg_payment_id
    IF v_user.anonymized_at IS NOT NULL THEN
      INSERT INTO public.security_audit_logs (
        actor_user_id,
        actor_role,
        action,
        target_type,
        target_id,
        metadata_json
      )
      VALUES (
        NULL,
        'SYSTEM_WEBHOOK',
        'ORPHANED_PAYMENT_DELETED_USER',
        'order',
        v_order.id::text,
        pg_catalog.jsonb_build_object(
          'order_number', v_order.order_number,
          'pg_order_id', p_pg_order_id,
          'pg_payment_id', p_pg_payment_id,
          'amount_paise', p_amount_paise,
          'order_status', v_order.status::text
        )
      );

      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'action', 'ORPHANED_PAYMENT_DELETED_USER',
        'alert_sentry', true,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'pg_payment_id', p_pg_payment_id,
        'amount_paise', p_amount_paise
      );
    END IF;

    -- Auto-credit active customer wallet (bypasses top-up-only balance cap)
    SELECT *
    INTO v_wallet
    FROM public.wallets
    WHERE user_id = v_order.user_id
    FOR UPDATE;

    v_new_available := v_wallet.available_balance_paise + p_amount_paise;

    UPDATE public.wallets
    SET available_balance_paise = v_new_available,
        updated_at = NOW()
    WHERE user_id = v_order.user_id;

    INSERT INTO public.wallet_transactions (
      user_id,
      order_id,
      txn_type,
      amount_paise,
      available_after_paise,
      locked_after_paise,
      reason,
      external_ref,
      idempotency_key
    )
    VALUES (
      v_order.user_id,
      v_order.id,
      'REFUND_CREDIT'::public.wallet_txn_enum,
      p_amount_paise,
      v_new_available,
      v_wallet.locked_balance_paise,
      'Auto-credit for late/duplicate PG payment on order ' || v_order.order_number,
      p_pg_payment_id,
      v_late_key
    );

    INSERT INTO public.user_notifications (
      user_id,
      title,
      body,
      link_url
    )
    VALUES (
      v_order.user_id,
      'Payment Credited to Wallet',
      'We received a late or duplicate payment for order ' || v_order.order_number
        || ' and automatically credited it to your Eggscellent Wallet.',
      '/wallet'
    );

    INSERT INTO public.notification_outbox (
      user_id,
      phone,
      category,
      template_name,
      template_vars,
      status,
      idempotency_key
    )
    VALUES (
      v_order.user_id,
      v_user.phone,
      'TRANSACTIONAL',
      'late_pg_wallet_credit',
      pg_catalog.jsonb_build_object(
        'order_number', v_order.order_number,
        'amount_paise', p_amount_paise,
        'pg_payment_id', p_pg_payment_id
      ),
      'PENDING',
      'NOTIF_' || v_late_key
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO public.security_audit_logs (
      actor_user_id,
      actor_role,
      action,
      target_type,
      target_id,
      metadata_json
    )
    VALUES (
      NULL,
      'SYSTEM_WEBHOOK',
      'LATE_OR_DUPLICATE_PG_CREDITED',
      'order',
      v_order.id::text,
      pg_catalog.jsonb_build_object(
        'order_number', v_order.order_number,
        'order_status', v_order.status::text,
        'pg_payment_id', p_pg_payment_id,
        'amount_paise', p_amount_paise,
        'available_after_paise', v_new_available
      )
    );

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'action', 'LATE_OR_DUPLICATE_WALLET_CREDITED',
      'alert_sentry', true,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'user_id', v_order.user_id,
      'amount_paise', p_amount_paise,
      'available_balance_paise', v_new_available
    );
  END IF;

  -- ==========================================================================
  -- BRANCH B: purpose = 'WALLET_TOPUP'
  -- ==========================================================================
  SELECT *
  INTO v_topup
  FROM public.wallet_topups
  WHERE (p_ref_id IS NOT NULL AND id = p_ref_id)
     OR (p_pg_order_id IS NOT NULL AND pg_order_id = p_pg_order_id)
  ORDER BY id ASC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Wallet top-up not found for PG confirmation'
      USING ERRCODE = 'P0001';
  END IF;

  -- Idempotent replay check
  IF v_topup.pg_payment_id = p_pg_payment_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'action', 'IDEMPOTENT_REPLAY',
      'alert_sentry', false,
      'topup_id', v_topup.id,
      'status', v_topup.status
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.wallet_transactions
    WHERE idempotency_key IN ('TOPUP_PG_' || p_pg_payment_id, v_late_key)
  )
  INTO v_already_credited;

  IF v_already_credited THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'action', 'IDEMPOTENT_REPLAY',
      'alert_sentry', false,
      'topup_id', v_topup.id,
      'status', v_topup.status
    );
  END IF;

  IF p_amount_paise <> v_topup.amount_paise THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Captured amount % mismatches wallet top-up amount %',
      p_amount_paise, v_topup.amount_paise
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = v_topup.user_id
  FOR UPDATE;

  IF v_user.anonymized_at IS NOT NULL THEN
    INSERT INTO public.security_audit_logs (
      actor_user_id,
      actor_role,
      action,
      target_type,
      target_id,
      metadata_json
    )
    VALUES (
      NULL,
      'SYSTEM_WEBHOOK',
      'ORPHANED_PAYMENT_DELETED_USER',
      'wallet_topup',
      v_topup.id::text,
      pg_catalog.jsonb_build_object(
        'pg_order_id', p_pg_order_id,
        'pg_payment_id', p_pg_payment_id,
        'amount_paise', p_amount_paise,
        'topup_status', v_topup.status
      )
    );

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'action', 'ORPHANED_PAYMENT_DELETED_USER',
      'alert_sentry', true,
      'topup_id', v_topup.id,
      'pg_payment_id', p_pg_payment_id,
      'amount_paise', p_amount_paise
    );
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.wallets
  WHERE user_id = v_topup.user_id
  FOR UPDATE;

  v_new_available := v_wallet.available_balance_paise + p_amount_paise;

  UPDATE public.wallets
  SET available_balance_paise = v_new_available,
      updated_at = NOW()
  WHERE user_id = v_topup.user_id;

  IF v_topup.status IN ('PENDING', 'EXPIRED', 'FAILED') THEN
    UPDATE public.wallet_topups
    SET status = 'COMPLETED',
        pg_order_id = COALESCE(pg_order_id, p_pg_order_id),
        pg_payment_id = p_pg_payment_id,
        updated_at = NOW()
    WHERE id = v_topup.id;

    INSERT INTO public.wallet_transactions (
      user_id,
      order_id,
      txn_type,
      amount_paise,
      available_after_paise,
      locked_after_paise,
      reason,
      external_ref,
      idempotency_key
    )
    VALUES (
      v_topup.user_id,
      NULL,
      'TOPUP'::public.wallet_txn_enum,
      p_amount_paise,
      v_new_available,
      v_wallet.locked_balance_paise,
      'Wallet top-up via Payment Gateway',
      p_pg_payment_id,
      'TOPUP_PG_' || p_pg_payment_id
    );

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'action', 'WALLET_TOPUP_COMPLETED',
      'alert_sentry', false,
      'topup_id', v_topup.id,
      'user_id', v_topup.user_id,
      'amount_paise', p_amount_paise,
      'available_balance_paise', v_new_available
    );
  END IF;

  -- Duplicate distinct pg_payment_id on an already-COMPLETED top-up
  INSERT INTO public.wallet_transactions (
    user_id,
    order_id,
    txn_type,
    amount_paise,
    available_after_paise,
    locked_after_paise,
    reason,
    external_ref,
    idempotency_key
  )
  VALUES (
    v_topup.user_id,
    NULL,
    'TOPUP'::public.wallet_txn_enum,
    p_amount_paise,
    v_new_available,
    v_wallet.locked_balance_paise,
    'Duplicate PG capture auto-credit for wallet top-up',
    p_pg_payment_id,
    v_late_key
  );

  INSERT INTO public.security_audit_logs (
    actor_user_id,
    actor_role,
    action,
    target_type,
    target_id,
    metadata_json
  )
  VALUES (
    NULL,
    'SYSTEM_WEBHOOK',
    'LATE_OR_DUPLICATE_PG_CREDITED',
    'wallet_topup',
    v_topup.id::text,
    pg_catalog.jsonb_build_object(
      'pg_payment_id', p_pg_payment_id,
      'amount_paise', p_amount_paise,
      'available_after_paise', v_new_available
    )
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'action', 'DUPLICATE_TOPUP_WALLET_CREDITED',
    'alert_sentry', true,
    'topup_id', v_topup.id,
    'user_id', v_topup.user_id,
    'amount_paise', p_amount_paise,
    'available_balance_paise', v_new_available
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #7: public.rpc_expire_pending_pg_orders
-- Expires stale PENDING_PAYMENT orders, restores finite one_time_stock_count
-- strictly once (stock_deducted_at IS NOT NULL AND stock_restored_at IS NULL),
-- and expires stale PENDING wallet_topups (PRD-070, PRD-072, PRD-166 #6).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_expire_pending_pg_orders(
  p_batch_limit INT DEFAULT 100
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_limit INT;
  v_order public.orders%ROWTYPE;
  v_restored_now TIMESTAMPTZ;
  v_expired_orders INT := 0;
  v_stock_restored_orders INT := 0;
  v_expired_topups INT := 0;
BEGIN
  v_limit := LEAST(GREATEST(COALESCE(p_batch_limit, 100), 1), 500);

  -- 1. Lock expired PENDING_PAYMENT orders in deterministic id order
  FOR v_order IN
    SELECT *
    FROM public.orders
    WHERE status = 'PENDING_PAYMENT'::public.order_status_enum
      AND expires_at IS NOT NULL
      AND expires_at <= NOW()
    ORDER BY id ASC
    LIMIT v_limit
    FOR UPDATE
  LOOP
    -- Single stock restore guard (PRD-166 #6)
    IF v_order.stock_deducted_at IS NOT NULL AND v_order.stock_restored_at IS NULL THEN
      PERFORM 1
      FROM public.product_variants AS pv
      JOIN public.order_items AS oi ON oi.variant_id = pv.id
      WHERE oi.order_id = v_order.id
        AND pv.one_time_stock_count IS NOT NULL
      ORDER BY pv.id ASC
      FOR UPDATE;

      UPDATE public.product_variants AS pv
      SET one_time_stock_count = pv.one_time_stock_count + oi.quantity,
          updated_at = NOW()
      FROM public.order_items AS oi
      WHERE oi.order_id = v_order.id
        AND oi.variant_id = pv.id
        AND pv.one_time_stock_count IS NOT NULL;

      v_restored_now := NOW();
      v_stock_restored_orders := v_stock_restored_orders + 1;
    ELSE
      v_restored_now := v_order.stock_restored_at;
    END IF;

    UPDATE public.orders
    SET status = 'EXPIRED'::public.order_status_enum,
        payment_status = 'FAILED'::public.payment_status_enum,
        stock_restored_at = v_restored_now,
        version = version + 1,
        updated_at = NOW()
    WHERE id = v_order.id;

    v_expired_orders := v_expired_orders + 1;
  END LOOP;

  -- 2. Expire stale PENDING wallet_topups (frees cap headroom per PRD-072)
  WITH stale_topups AS (
    SELECT id
    FROM public.wallet_topups
    WHERE status = 'PENDING'
      AND expires_at <= NOW()
    ORDER BY id ASC
    LIMIT v_limit
    FOR UPDATE
  )
  UPDATE public.wallet_topups AS wt
  SET status = 'EXPIRED',
      updated_at = NOW()
  FROM stale_topups
  WHERE wt.id = stale_topups.id;
  GET DIAGNOSTICS v_expired_topups = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'expired_orders', v_expired_orders,
    'stock_restored_orders', v_stock_restored_orders,
    'expired_topups', v_expired_topups
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #18: public.rpc_admin_adjust_wallet
-- SUPER_ADMIN-only manual wallet credit/debit (PRD-043, PRD-094, PRD-098).
-- Enforces available_balance_paise >= debit, never alters locked_balance_paise,
-- requires unique idempotency_key + non-empty reason, and logs to audit trail.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_adjust_wallet(
  p_actor_user_id UUID,
  p_target_user_id UUID,
  p_direction TEXT,
  p_amount_paise BIGINT,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_external_ref TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_role public.user_role_enum;
  v_actor_active BOOLEAN;
  v_existing public.wallet_transactions%ROWTYPE;
  v_target_anonymized TIMESTAMPTZ;
  v_wallet public.wallets%ROWTYPE;
  v_new_available BIGINT;
  v_txn_type public.wallet_txn_enum;
  v_txn_id UUID;
BEGIN
  -- 1. Strict SUPER_ADMIN authorization
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can adjust customer wallets'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Validate arguments
  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_target_user_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_direction NOT IN ('CREDIT', 'DEBIT') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_direction must be CREDIT or DEBIT'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_amount_paise must be > 0'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: A non-empty reason is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NULL OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: A unique idempotency_key is required'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Idempotent replay check
  SELECT *
  INTO v_existing
  FROM public.wallet_transactions
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.user_id <> p_target_user_id THEN
      RAISE EXCEPTION 'FORBIDDEN: Idempotency key belongs to another user'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'transaction_id', v_existing.id,
      'user_id', v_existing.user_id,
      'txn_type', v_existing.txn_type::text,
      'amount_paise', v_existing.amount_paise,
      'available_after_paise', v_existing.available_after_paise,
      'locked_after_paise', v_existing.locked_after_paise
    );
  END IF;

  -- 4. Verify non-anonymized target user & lock wallet FOR UPDATE
  SELECT anonymized_at
  INTO v_target_anonymized
  FROM public.users
  WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target_anonymized IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Cannot adjust wallet of an anonymized user'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.wallets
  WHERE user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Wallet row not found for target user'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Enforce available-balance floor (never alters locked_balance_paise)
  IF p_direction = 'DEBIT' THEN
    IF v_wallet.available_balance_paise < p_amount_paise THEN
      RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE: Debit exceeds available_balance_paise'
        USING ERRCODE = 'P0001';
    END IF;

    v_new_available := v_wallet.available_balance_paise - p_amount_paise;
    v_txn_type := 'ADMIN_DEBIT'::public.wallet_txn_enum;
  ELSE
    v_new_available := v_wallet.available_balance_paise + p_amount_paise;
    v_txn_type := 'ADMIN_CREDIT'::public.wallet_txn_enum;
  END IF;

  UPDATE public.wallets
  SET available_balance_paise = v_new_available,
      updated_at = NOW()
  WHERE user_id = p_target_user_id;

  INSERT INTO public.wallet_transactions (
    user_id,
    order_id,
    txn_type,
    amount_paise,
    available_after_paise,
    locked_after_paise,
    reason,
    external_ref,
    actor_user_id,
    idempotency_key
  )
  VALUES (
    p_target_user_id,
    NULL,
    v_txn_type,
    p_amount_paise,
    v_new_available,
    v_wallet.locked_balance_paise,
    pg_catalog.btrim(p_reason),
    NULLIF(pg_catalog.btrim(COALESCE(p_external_ref, '')), ''),
    p_actor_user_id,
    p_idempotency_key
  )
  RETURNING id INTO v_txn_id;

  INSERT INTO public.security_audit_logs (
    actor_user_id,
    actor_role,
    action,
    target_type,
    target_id,
    metadata_json,
    ip_address
  )
  VALUES (
    p_actor_user_id,
    v_actor_role::text,
    CASE WHEN p_direction = 'CREDIT' THEN 'WALLET_ADMIN_CREDIT' ELSE 'WALLET_ADMIN_DEBIT' END,
    'wallet',
    p_target_user_id::text,
    pg_catalog.jsonb_build_object(
      'transaction_id', v_txn_id,
      'direction', p_direction,
      'amount_paise', p_amount_paise,
      'available_after_paise', v_new_available,
      'locked_after_paise', v_wallet.locked_balance_paise,
      'reason', pg_catalog.btrim(p_reason),
      'external_ref', NULLIF(pg_catalog.btrim(COALESCE(p_external_ref, '')), ''),
      'idempotency_key', p_idempotency_key
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'transaction_id', v_txn_id,
    'user_id', p_target_user_id,
    'txn_type', v_txn_type::text,
    'amount_paise', p_amount_paise,
    'available_after_paise', v_new_available,
    'locked_after_paise', v_wallet.locked_balance_paise
  );
END;
$$;