-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 3 Atomic Remediation RPCs
-- File: supabase/migrations/0006_rpc_atomic_wallet_topup_and_sub_create.sql
-- Scope: RPCs #26 (rpc_initiate_wallet_topup) & #27 (rpc_create_subscription)
-- Security: Strictly SECURITY INVOKER + SET search_path = '' (service_role only)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC #26: public.rpc_initiate_wallet_topup
-- Atomically serializes wallet top-up initiation per user via advisory lock +
-- wallets FOR UPDATE, enforcing deletion freeze, idempotency replay, and the
-- Top-Up-Only global_max_wallet_balance cap (PRD-029, PRD-036, PRD-072, PRD-093).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_initiate_wallet_topup(
  p_user_id UUID,
  p_amount_paise BIGINT,
  p_idempotency_key TEXT,
  p_expiry_minutes INT DEFAULT 15
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_idem TEXT;
  v_user public.users%ROWTYPE;
  v_existing public.wallet_topups%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_max_balance_paise BIGINT := 500000;
  v_pending_paise BIGINT := 0;
  v_committed BIGINT := 0;
  v_topup_id UUID;
  v_expires_at TIMESTAMPTZ;
BEGIN
  v_idem := pg_catalog.btrim(COALESCE(p_idempotency_key, ''));

  IF p_user_id IS NULL
     OR p_amount_paise IS NULL
     OR p_amount_paise <= 0
     OR pg_catalog.length(v_idem) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id, positive amount_paise, and idempotency_key are required'
      USING ERRCODE = 'P0001';
  END IF;

  -- Serialize concurrent top-up initiations for this customer
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('wallet_topup:' || p_user_id::text)
  );

  -- 1. Verify active customer & deletion freeze
  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND
     OR NOT v_user.is_active
     OR v_user.anonymized_at IS NOT NULL
     OR v_user.role <> 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Customer account is inactive or ineligible'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_user.deletion_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before topping up wallet'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Idempotency replay check
  SELECT *
  INTO v_existing
  FROM public.wallet_topups
  WHERE idempotency_key = v_idem
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.user_id <> p_user_id THEN
      RAISE EXCEPTION 'CONFLICT: Idempotency key already used'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'COMPLETED' THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'replayed', true,
        'topup_id', v_existing.id,
        'amount_paise', v_existing.amount_paise,
        'status', 'COMPLETED',
        'pg_order_id', v_existing.pg_order_id,
        'expires_at', v_existing.expires_at
      );
    END IF;

    IF v_existing.status IN ('FAILED', 'EXPIRED')
       OR (v_existing.status = 'PENDING' AND v_existing.expires_at <= NOW()) THEN
      RAISE EXCEPTION 'TOPUP_NOT_PAYABLE: This top-up attempt has expired or failed'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'replayed', true,
      'topup_id', v_existing.id,
      'amount_paise', v_existing.amount_paise,
      'status', 'PENDING',
      'pg_order_id', v_existing.pg_order_id,
      'expires_at', v_existing.expires_at
    );
  END IF;

  -- 3. Lock wallet row FOR UPDATE (create defensively if missing)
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

  -- 4. Enforce Top-Up-Only wallet cap atomically (PRD-029, PRD-093)
  SELECT COALESCE((value_json->>'global_max_wallet_balance_paise')::BIGINT, 500000)
  INTO v_max_balance_paise
  FROM public.cms_and_settings
  WHERE key = 'wallet_caps';

  v_max_balance_paise := COALESCE(v_max_balance_paise, 500000);

  SELECT COALESCE(SUM(amount_paise), 0)
  INTO v_pending_paise
  FROM public.wallet_topups
  WHERE user_id = p_user_id
    AND status = 'PENDING'
    AND expires_at > NOW();

  v_committed := v_wallet.available_balance_paise + v_wallet.locked_balance_paise + v_pending_paise;

  IF (v_committed + p_amount_paise) > v_max_balance_paise THEN
    RAISE EXCEPTION 'CAP_EXCEEDED: Wallet top-up exceeds maximum allowed balance (committed=%, max=%)',
      v_committed, v_max_balance_paise
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Insert PENDING top-up row
  v_expires_at := NOW() + (GREATEST(COALESCE(p_expiry_minutes, 15), 1) * INTERVAL '1 minute');

  BEGIN
    INSERT INTO public.wallet_topups (
      user_id,
      amount_paise,
      status,
      idempotency_key,
      expires_at
    )
    VALUES (
      p_user_id,
      p_amount_paise,
      'PENDING',
      v_idem,
      v_expires_at
    )
    RETURNING id INTO v_topup_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'CONFLICT: Idempotency key already used'
        USING ERRCODE = 'P0001';
  END;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'replayed', false,
    'topup_id', v_topup_id,
    'amount_paise', p_amount_paise,
    'status', 'PENDING',
    'pg_order_id', NULL,
    'expires_at', v_expires_at,
    'max_balance_paise', v_max_balance_paise,
    'committed_before_paise', v_committed
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #27: public.rpc_create_subscription
-- Atomically creates a customer subscription under the shared user_sub:<uid>
-- advisory lock, enforcing deletion freeze, IST morning cutoff start_date,
-- active/in-stock variant, 1-per-parent uniqueness, and Single Canonical
-- Subscription Address (PRD-023, PRD-071, PRD-080, PRD-081, PRD-082, PRD-086).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_subscription(
  p_user_id UUID,
  p_variant_id UUID,
  p_frequency public.sub_freq_enum,
  p_quantity SMALLINT,
  p_handover_mode public.handover_enum,
  p_start_date DATE,
  p_address_id UUID,
  p_weekdays_mask SMALLINT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_addr public.addresses%ROWTYPE;
  v_variant public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_cutoff_time TIME := '22:00:00'::TIME;
  v_ist_now TIMESTAMP;
  v_today_ist DATE;
  v_ist_time TIME;
  v_weekdays_mask SMALLINT[] := NULL;
  v_has_duplicate BOOLEAN := false;
  v_has_commitment BOOLEAN := false;
  v_sub_id UUID;
BEGIN
  IF p_user_id IS NULL
     OR p_variant_id IS NULL
     OR p_frequency IS NULL
     OR p_quantity IS NULL
     OR p_quantity < 1
     OR p_quantity > 50
     OR p_handover_mode IS NULL
     OR p_start_date IS NULL
     OR p_address_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid or missing subscription fields'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_frequency = 'CUSTOM_WEEKDAYS'::public.sub_freq_enum THEN
    IF p_weekdays_mask IS NULL OR pg_catalog.cardinality(p_weekdays_mask) = 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: weekdays_mask is required for CUSTOM_WEEKDAYS'
        USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(p_weekdays_mask) AS d
      WHERE d IS NULL OR d < 0 OR d > 6
    ) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: weekdays_mask must contain weekday numbers 0..6'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT pg_catalog.array_agg(DISTINCT d ORDER BY d)
    INTO v_weekdays_mask
    FROM pg_catalog.unnest(p_weekdays_mask) AS d;
  ELSE
    v_weekdays_mask := NULL;
  END IF;

  -- Acquire the same per-user advisory lock used by cutoff, overrides, pause/cancel, address, and deletion
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('user_sub:' || p_user_id::text)
  );

  -- 1. Verify active customer & deletion freeze
  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND
     OR NOT v_user.is_active
     OR v_user.anonymized_at IS NOT NULL
     OR v_user.role <> 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Customer account is inactive or ineligible'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_user.deletion_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before subscribing'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Verify start_date against IST morning cutoff (PRD-086)
  SELECT COALESCE(run_time_ist, '22:00:00'::TIME)
  INTO v_cutoff_time
  FROM public.automation_schedules
  WHERE job_key = 'MORNING_CUTOFF';

  v_cutoff_time := COALESCE(v_cutoff_time, '22:00:00'::TIME);
  v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';
  v_today_ist := v_ist_now::DATE;
  v_ist_time := v_ist_now::TIME;

  IF p_start_date <= v_today_ist THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Subscription start_date must be after today'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_start_date = (v_today_ist + 1) AND v_ist_time >= v_cutoff_time THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Morning cutoff time has passed for tomorrow'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Verify serviceable customer address (IDOR + zone check)
  SELECT *
  INTO v_addr
  FROM public.addresses
  WHERE id = p_address_id
    AND user_id = p_user_id
    AND is_deleted = false;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Address not found for customer'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT v_addr.is_serviceable THEN
    RAISE EXCEPTION 'OUT_OF_SERVICE_AREA: Selected address is outside active delivery zones'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Verify active parent & subscribable in-stock variant (PRD-080)
  SELECT *
  INTO v_variant
  FROM public.product_variants
  WHERE id = p_variant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Product variant not found'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT is_archived
  INTO v_parent_archived
  FROM public.parent_products
  WHERE id = v_variant.parent_product_id;

  IF v_variant.is_archived
     OR COALESCE(v_parent_archived, true)
     OR NOT v_variant.allow_subscription THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Product variant is not eligible for subscriptions'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT v_variant.subscription_in_stock THEN
    RAISE EXCEPTION 'OUT_OF_STOCK: Product variant is currently out of stock for subscriptions'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Enforce 1 ACTIVE/PAUSED subscription per parent product (PRD-081)
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions
    WHERE user_id = p_user_id
      AND parent_product_id = v_variant.parent_product_id
      AND status IN (
        'ACTIVE'::public.sub_status_enum,
        'PAUSED'::public.sub_status_enum
      )
  )
  INTO v_has_duplicate;

  IF v_has_duplicate THEN
    RAISE EXCEPTION 'DUPLICATE_SUBSCRIPTION: An active or paused subscription already exists for this product'
      USING ERRCODE = 'P0001';
  END IF;

  -- 6. Enforce Single Canonical Subscription Address (PRD-082)
  SELECT (
    EXISTS (
      SELECT 1
      FROM public.subscriptions
      WHERE user_id = p_user_id
        AND status IN (
          'ACTIVE'::public.sub_status_enum,
          'PAUSED'::public.sub_status_enum
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.subscription_ledger_overrides
      WHERE user_id = p_user_id
        AND override_type = 'ONE_TIME_ADDON'::public.override_enum
        AND is_materialized = false
    )
  )
  INTO v_has_commitment;

  IF v_has_commitment
     AND v_user.subscription_address_id IS NOT NULL
     AND v_user.subscription_address_id <> p_address_id THEN
    RAISE EXCEPTION 'SUBSCRIPTION_ADDRESS_MISMATCH: Selected address differs from your canonical subscription address'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_user.subscription_address_id IS DISTINCT FROM p_address_id THEN
    UPDATE public.users
    SET subscription_address_id = p_address_id,
        updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  -- 7. Insert ACTIVE subscription atomically
  BEGIN
    INSERT INTO public.subscriptions (
      user_id,
      parent_product_id,
      variant_id,
      frequency,
      weekdays_mask,
      quantity,
      handover_mode,
      start_date,
      status,
      consecutive_skips
    )
    VALUES (
      p_user_id,
      v_variant.parent_product_id,
      p_variant_id,
      p_frequency,
      v_weekdays_mask,
      p_quantity,
      p_handover_mode,
      p_start_date,
      'ACTIVE'::public.sub_status_enum,
      0
    )
    RETURNING id INTO v_sub_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'DUPLICATE_SUBSCRIPTION: An active or paused subscription already exists for this product'
        USING ERRCODE = 'P0001';
  END;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'subscription_id', v_sub_id,
    'parent_product_id', v_variant.parent_product_id,
    'variant_id', p_variant_id,
    'subscription_address_id', p_address_id,
    'status', 'ACTIVE',
    'start_date', p_start_date
  );
END;
$$;