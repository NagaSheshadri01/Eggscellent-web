-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 1 Subscriptions & Automation RPCs
-- File: supabase/migrations/0004_rpc_subscriptions_and_automation.sql
-- Scope: RPCs #8 (rpc_upsert_ledger_override),
--        #9 (rpc_pause_or_cancel_subscription),
--        #10 (rpc_update_subscription_address),
--        #11 (rpc_run_morning_cutoff_batch),
--        #20 (rpc_db_hygiene_cleanup),
--        #24 (rpc_fanout_campaign),
--        #25 (rpc_claim_outbox_batch)
-- Security: Strictly SECURITY INVOKER + SET search_path = '' (service_role only)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC #8: public.rpc_upsert_ledger_override
-- Per-date Calendar Ledger mutations (SKIP, QTY_CHANGE, ONE_TIME_ADDON).
-- Acquires per-user advisory lock matching rpc_run_morning_cutoff_batch
-- (PRD-084, PRD-086, PRD-088, PRD-089, PRD-147 #4, PRD-166 #3).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_upsert_ledger_override(
  p_user_id UUID,
  p_delivery_date DATE,
  p_override_type public.override_enum,
  p_subscription_id UUID DEFAULT NULL,
  p_variant_id UUID DEFAULT NULL,
  p_quantity SMALLINT DEFAULT 0,
  p_handover_mode public.handover_enum DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_variant public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_addr_serviceable BOOLEAN;
  v_cutoff_time TIME;
  v_last_completed_date DATE;
  v_ist_now TIMESTAMP;
  v_today_ist DATE;
  v_ist_time TIME;
  v_already_materialized BOOLEAN;
  v_is_scheduled BOOLEAN;
  v_same_variant_scheduled BOOLEAN;
  v_has_active_sub BOOLEAN;
  v_pricing_tier public.pricing_tier_enum;
  v_resolved_handover public.handover_enum;
  v_override_id UUID;
  v_deleted_count INT := 0;
BEGIN
  IF p_user_id IS NULL OR p_delivery_date IS NULL OR p_override_type IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id, delivery_date, and override_type are required'
      USING ERRCODE = 'P0001';
  END IF;

  -- 1. Acquire per-user advisory lock (strictly serializes against cutoff batch)
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('user_sub:' || p_user_id::text)
  );

  -- 2. Verify active customer & deletion freeze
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
    RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before editing calendar'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Cutoff lock verification (PRD-086, PRD-166 #3)
  SELECT COALESCE(run_time_ist, '22:00:00'::TIME), last_completed_delivery_date
  INTO v_cutoff_time, v_last_completed_date
  FROM public.automation_schedules
  WHERE job_key = 'MORNING_CUTOFF';

  v_cutoff_time := COALESCE(v_cutoff_time, '22:00:00'::TIME);
  v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';
  v_today_ist := v_ist_now::DATE;
  v_ist_time := v_ist_now::TIME;

  IF p_delivery_date <= v_today_ist THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Past and same-day morning deliveries are locked'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_delivery_date = (v_today_ist + 1) AND v_ist_time >= v_cutoff_time THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Morning cutoff time has passed for tomorrow'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_last_completed_date IS NOT NULL AND p_delivery_date <= v_last_completed_date THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Morning cutoff has already completed for this date'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT (
    EXISTS (
      SELECT 1
      FROM public.orders
      WHERE user_id = p_user_id
        AND order_type = 'MORNING_SUBSCRIPTION'::public.order_type_enum
        AND delivery_date = p_delivery_date
    )
    OR EXISTS (
      SELECT 1
      FROM public.subscription_ledger_overrides
      WHERE user_id = p_user_id
        AND delivery_date = p_delivery_date
        AND is_materialized = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.subscriptions
      WHERE user_id = p_user_id
        AND last_skip_date = p_delivery_date
    )
  )
  INTO v_already_materialized;
  IF v_already_materialized THEN
    RAISE EXCEPTION 'CUTOFF_PASSED: Morning delivery for this date is already materialized'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Branch A: SKIP or QTY_CHANGE on an active subscription
  IF p_override_type IN (
    'SKIP'::public.override_enum,
    'QTY_CHANGE'::public.override_enum
  ) THEN
    IF p_subscription_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: subscription_id is required for SKIP and QTY_CHANGE'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_override_type = 'SKIP'::public.override_enum AND COALESCE(p_quantity, 0) <> 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: SKIP override requires quantity = 0'
        USING ERRCODE = 'P0001';
    END IF;

    IF p_override_type = 'QTY_CHANGE'::public.override_enum
       AND (p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 50) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: QTY_CHANGE override requires quantity between 1 and 50'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_sub
    FROM public.subscriptions
    WHERE id = p_subscription_id
      AND user_id = p_user_id
      AND status = 'ACTIVE'::public.sub_status_enum
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Active subscription not found'
        USING ERRCODE = 'P0001';
    END IF;

    v_is_scheduled := (
      p_delivery_date >= v_sub.start_date
      AND (
        v_sub.frequency = 'DAILY'::public.sub_freq_enum
        OR (
          v_sub.frequency = 'ALTERNATE_DAYS'::public.sub_freq_enum
          AND ((p_delivery_date - v_sub.start_date) % 2) = 0
        )
        OR (
          v_sub.frequency = 'CUSTOM_WEEKDAYS'::public.sub_freq_enum
          AND (EXTRACT(DOW FROM p_delivery_date)::SMALLINT = ANY(v_sub.weekdays_mask))
        )
      )
    );

    IF NOT v_is_scheduled THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Subscription is not scheduled for delivery on %', p_delivery_date
        USING ERRCODE = 'P0001';
    END IF;

    v_resolved_handover := COALESCE(p_handover_mode, v_sub.handover_mode);

    INSERT INTO public.subscription_ledger_overrides (
      user_id,
      delivery_date,
      subscription_id,
      variant_id,
      handover_mode,
      override_type,
      pricing_tier,
      quantity,
      is_materialized,
      updated_at
    )
    VALUES (
      p_user_id,
      p_delivery_date,
      v_sub.id,
      v_sub.variant_id,
      v_resolved_handover,
      p_override_type,
      'SUBSCRIPTION'::public.pricing_tier_enum,
      CASE
        WHEN p_override_type = 'SKIP'::public.override_enum THEN 0::SMALLINT
        ELSE p_quantity
      END,
      false,
      NOW()
    )
    ON CONFLICT (subscription_id, delivery_date)
      WHERE subscription_id IS NOT NULL AND is_materialized = false
    DO UPDATE SET
      override_type = EXCLUDED.override_type,
      quantity = EXCLUDED.quantity,
      handover_mode = EXCLUDED.handover_mode,
      variant_id = EXCLUDED.variant_id,
      pricing_tier = 'SUBSCRIPTION'::public.pricing_tier_enum,
      updated_at = NOW()
    RETURNING id INTO v_override_id;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'deleted', false,
      'override_id', v_override_id,
      'delivery_date', p_delivery_date,
      'override_type', p_override_type::text,
      'subscription_id', v_sub.id,
      'variant_id', v_sub.variant_id,
      'pricing_tier', 'SUBSCRIPTION',
      'quantity', CASE
        WHEN p_override_type = 'SKIP'::public.override_enum THEN 0
        ELSE p_quantity
      END,
      'handover_mode', v_resolved_handover::text
    );
  END IF;

  -- 5. Branch B: ONE_TIME_ADDON (subscription_id MUST be NULL)
  IF p_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: ONE_TIME_ADDON must not set subscription_id'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_variant_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: variant_id is required for ONE_TIME_ADDON'
      USING ERRCODE = 'P0001';
  END IF;

  -- Quantity = 0 removes an existing unmaterialized ONE_TIME_ADDON cleanly
  IF COALESCE(p_quantity, 0) = 0 THEN
    DELETE FROM public.subscription_ledger_overrides
    WHERE user_id = p_user_id
      AND delivery_date = p_delivery_date
      AND subscription_id IS NULL
      AND variant_id = p_variant_id
      AND is_materialized = false;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'deleted', (v_deleted_count > 0),
      'delivery_date', p_delivery_date,
      'override_type', 'ONE_TIME_ADDON',
      'variant_id', p_variant_id,
      'quantity', 0
    );
  END IF;

  IF p_quantity < 1 OR p_quantity > 50 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: ONE_TIME_ADDON quantity must be between 1 and 50'
      USING ERRCODE = 'P0001';
  END IF;

  -- Verify canonical subscription address exists & is serviceable
  IF v_user.subscription_address_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: A serviceable canonical subscription address is required'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT is_serviceable
  INTO v_addr_serviceable
  FROM public.addresses
  WHERE id = v_user.subscription_address_id
    AND user_id = p_user_id
    AND is_deleted = false;

  IF NOT COALESCE(v_addr_serviceable, false) THEN
    RAISE EXCEPTION 'OUT_OF_SERVICE_AREA: Canonical subscription address is outside active delivery zones'
      USING ERRCODE = 'P0001';
  END IF;

  -- Verify active parent & variant
  SELECT *
  INTO v_variant
  FROM public.product_variants
  WHERE id = p_variant_id;

  IF NOT FOUND OR v_variant.is_archived THEN
    RAISE EXCEPTION 'OUT_OF_STOCK: Product variant is unavailable or archived'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT is_archived
  INTO v_parent_archived
  FROM public.parent_products
  WHERE id = v_variant.parent_product_id;

  IF COALESCE(v_parent_archived, true) THEN
    RAISE EXCEPTION 'OUT_OF_STOCK: Parent product is archived'
      USING ERRCODE = 'P0001';
  END IF;

  -- PRD-084 Same-Variant Add-On Prohibition: reject if any ACTIVE subscription
  -- for this user has the same variant_id scheduled on p_delivery_date.
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions AS s
    WHERE s.user_id = p_user_id
      AND s.status = 'ACTIVE'::public.sub_status_enum
      AND s.variant_id = p_variant_id
      AND p_delivery_date >= s.start_date
      AND (
        s.frequency = 'DAILY'::public.sub_freq_enum
        OR (
          s.frequency = 'ALTERNATE_DAYS'::public.sub_freq_enum
          AND ((p_delivery_date - s.start_date) % 2) = 0
        )
        OR (
          s.frequency = 'CUSTOM_WEEKDAYS'::public.sub_freq_enum
          AND (EXTRACT(DOW FROM p_delivery_date)::SMALLINT = ANY(s.weekdays_mask))
        )
      )
  )
  INTO v_same_variant_scheduled;

  IF v_same_variant_scheduled THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Variant is already scheduled via an active subscription on this date; adjust quantity with QTY_CHANGE'
      USING ERRCODE = 'P0001';
  END IF;

  -- Determine pricing tier based on whether user currently has an ACTIVE subscription
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions
    WHERE user_id = p_user_id
      AND status = 'ACTIVE'::public.sub_status_enum
  )
  INTO v_has_active_sub;

  IF v_has_active_sub AND v_variant.allow_subscription THEN
    IF NOT v_variant.subscription_in_stock THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Variant is currently out of stock for morning delivery'
        USING ERRCODE = 'P0001';
    END IF;
    v_pricing_tier := 'SUBSCRIPTION'::public.pricing_tier_enum;
  ELSE
    IF NOT v_variant.allow_one_time THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Variant does not allow one-time add-on ordering'
        USING ERRCODE = 'P0001';
    END IF;
    IF NOT v_variant.one_time_in_stock THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Variant is currently out of stock'
        USING ERRCODE = 'P0001';
    END IF;
    v_pricing_tier := 'ONE_TIME'::public.pricing_tier_enum;
  END IF;

  v_resolved_handover := COALESCE(p_handover_mode, 'DOORSTEP_DROP'::public.handover_enum);

  INSERT INTO public.subscription_ledger_overrides (
    user_id,
    delivery_date,
    subscription_id,
    variant_id,
    handover_mode,
    override_type,
    pricing_tier,
    quantity,
    is_materialized,
    updated_at
  )
  VALUES (
    p_user_id,
    p_delivery_date,
    NULL,
    p_variant_id,
    v_resolved_handover,
    'ONE_TIME_ADDON'::public.override_enum,
    v_pricing_tier,
    p_quantity,
    false,
    NOW()
  )
  ON CONFLICT (user_id, delivery_date, variant_id)
    WHERE subscription_id IS NULL AND is_materialized = false
  DO UPDATE SET
    quantity = EXCLUDED.quantity,
    handover_mode = EXCLUDED.handover_mode,
    pricing_tier = EXCLUDED.pricing_tier,
    updated_at = NOW()
  RETURNING id INTO v_override_id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'deleted', false,
    'override_id', v_override_id,
    'delivery_date', p_delivery_date,
    'override_type', 'ONE_TIME_ADDON',
    'subscription_id', NULL,
    'variant_id', p_variant_id,
    'pricing_tier', v_pricing_tier::text,
    'quantity', p_quantity,
    'handover_mode', v_resolved_handover::text
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #9: public.rpc_pause_or_cancel_subscription
-- Updates subscription status (PAUSE, CANCEL, or RESUME), deletes unmaterialized
-- SKIP/QTY_CHANGE rows, and enforces mandatory orphan_addon_action (CANCEL or
-- KEEP_ONE_TIME updating pricing_tier = 'ONE_TIME') when remaining active subs
-- drop to 0 (PRD-025, PRD-071, PRD-085, PRD-086).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_pause_or_cancel_subscription(
  p_user_id UUID,
  p_subscription_id UUID,
  p_action TEXT,
  p_orphan_addon_action TEXT DEFAULT NULL,
  p_effective_resume_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_variant public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_addr_serviceable BOOLEAN;
  v_cutoff_time TIME;
  v_ist_now TIMESTAMP;
  v_today_ist DATE;
  v_ist_time TIME;
  v_min_resume_date DATE;
  v_resume_date DATE;
  v_remaining_active_subs INT;
  v_orphan_addon_count INT;
  v_deleted_sub_overrides INT := 0;
  v_affected_orphan_addons INT := 0;
  v_new_status public.sub_status_enum;
BEGIN
  IF p_user_id IS NULL OR p_subscription_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id and subscription_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_action NOT IN ('PAUSE', 'CANCEL', 'RESUME') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_action must be PAUSE, CANCEL, or RESUME'
      USING ERRCODE = 'P0001';
  END IF;

  -- Acquire per-user advisory lock to serialize against cutoff & calendar edits
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('user_sub:' || p_user_id::text)
  );

  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = p_user_id;

  IF NOT FOUND OR NOT v_user.is_active OR v_user.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Customer account is inactive'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_sub
  FROM public.subscriptions
  WHERE id = p_subscription_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Subscription not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- Branch A: RESUME (PAUSED -> ACTIVE)
  IF p_action = 'RESUME' THEN
    IF v_user.deletion_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before resuming'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_sub.status = 'CANCELLED'::public.sub_status_enum THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Cancelled subscriptions cannot be resumed'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_sub.status = 'ACTIVE'::public.sub_status_enum THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'subscription_id', v_sub.id,
        'status', 'ACTIVE',
        'start_date', v_sub.start_date,
        'deleted_sub_overrides', 0,
        'affected_orphan_addons', 0
      );
    END IF;

    SELECT *
    INTO v_variant
    FROM public.product_variants
    WHERE id = v_sub.variant_id;

    IF NOT FOUND
       OR v_variant.is_archived
       OR NOT v_variant.allow_subscription
       OR NOT v_variant.subscription_in_stock THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Subscribed variant is unavailable or out of stock'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT is_archived
    INTO v_parent_archived
    FROM public.parent_products
    WHERE id = v_variant.parent_product_id;

    IF COALESCE(v_parent_archived, true) THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Subscribed product is archived'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT is_serviceable
    INTO v_addr_serviceable
    FROM public.addresses
    WHERE id = v_user.subscription_address_id
      AND user_id = p_user_id
      AND is_deleted = false;

    IF NOT COALESCE(v_addr_serviceable, false) THEN
      RAISE EXCEPTION 'OUT_OF_SERVICE_AREA: Canonical subscription address is not serviceable'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(run_time_ist, '22:00:00'::TIME)
    INTO v_cutoff_time
    FROM public.automation_schedules
    WHERE job_key = 'MORNING_CUTOFF';

    v_cutoff_time := COALESCE(v_cutoff_time, '22:00:00'::TIME);
    v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';
    v_today_ist := v_ist_now::DATE;
    v_ist_time := v_ist_now::TIME;

    v_min_resume_date := CASE
      WHEN v_ist_time >= v_cutoff_time THEN v_today_ist + 2
      ELSE v_today_ist + 1
    END;

    v_resume_date := COALESCE(p_effective_resume_date, v_min_resume_date);
    IF v_resume_date < v_min_resume_date THEN
      RAISE EXCEPTION 'CUTOFF_PASSED: Resume date must be on or after %', v_min_resume_date
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.subscriptions
    SET status = 'ACTIVE'::public.sub_status_enum,
        start_date = v_resume_date,
        consecutive_skips = 0,
        last_skip_date = NULL,
        updated_at = NOW()
    WHERE id = v_sub.id;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'subscription_id', v_sub.id,
      'status', 'ACTIVE',
      'start_date', v_resume_date,
      'deleted_sub_overrides', 0,
      'affected_orphan_addons', 0
    );
  END IF;

  -- Branch B: PAUSE or CANCEL
  IF p_action = 'PAUSE' THEN
    IF v_sub.status = 'CANCELLED'::public.sub_status_enum THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Cancelled subscriptions cannot be paused'
        USING ERRCODE = 'P0001';
    END IF;
    v_new_status := 'PAUSED'::public.sub_status_enum;
  ELSE
    v_new_status := 'CANCELLED'::public.sub_status_enum;
  END IF;

  IF v_sub.status = v_new_status THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'subscription_id', v_sub.id,
      'status', v_new_status::text,
      'deleted_sub_overrides', 0,
      'affected_orphan_addons', 0,
      'orphan_addon_action', p_orphan_addon_action
    );
  END IF;

  -- Count remaining ACTIVE subscriptions after this transition
  SELECT COUNT(*)
  INTO v_remaining_active_subs
  FROM public.subscriptions
  WHERE user_id = p_user_id
    AND status = 'ACTIVE'::public.sub_status_enum
    AND id <> v_sub.id;

  -- Count unmaterialized ONE_TIME_ADDON rows belonging to this customer
  SELECT COUNT(*)
  INTO v_orphan_addon_count
  FROM public.subscription_ledger_overrides
  WHERE user_id = p_user_id
    AND subscription_id IS NULL
    AND override_type = 'ONE_TIME_ADDON'::public.override_enum
    AND is_materialized = false;

  -- PRD-025 / PRD-085: Mandatory orphan_addon_action when active subs drop to 0
  IF v_remaining_active_subs = 0 AND v_orphan_addon_count > 0 THEN
    IF p_orphan_addon_action IS NULL
       OR p_orphan_addon_action NOT IN ('CANCEL', 'KEEP_ONE_TIME') THEN
      RAISE EXCEPTION 'ORPHAN_ADDON_ACTION_REQUIRED: Provide orphan_addon_action (CANCEL or KEEP_ONE_TIME) for % pending morning add-on(s)',
        v_orphan_addon_count
        USING ERRCODE = 'P0001';
    END IF;

    IF p_orphan_addon_action = 'CANCEL' THEN
      DELETE FROM public.subscription_ledger_overrides
      WHERE user_id = p_user_id
        AND subscription_id IS NULL
        AND override_type = 'ONE_TIME_ADDON'::public.override_enum
        AND is_materialized = false;
      GET DIAGNOSTICS v_affected_orphan_addons = ROW_COUNT;
    ELSE
      -- KEEP_ONE_TIME: re-price items to ONE_TIME (delivery fee stays SUBSCRIPTION at cutoff)
      UPDATE public.subscription_ledger_overrides
      SET pricing_tier = 'ONE_TIME'::public.pricing_tier_enum,
          updated_at = NOW()
      WHERE user_id = p_user_id
        AND subscription_id IS NULL
        AND override_type = 'ONE_TIME_ADDON'::public.override_enum
        AND is_materialized = false;
      GET DIAGNOSTICS v_affected_orphan_addons = ROW_COUNT;
    END IF;
  END IF;

  -- Delete unmaterialized SKIP & QTY_CHANGE overrides belonging to this subscription
  DELETE FROM public.subscription_ledger_overrides
  WHERE subscription_id = v_sub.id
    AND override_type IN (
      'SKIP'::public.override_enum,
      'QTY_CHANGE'::public.override_enum
    )
    AND is_materialized = false;
  GET DIAGNOSTICS v_deleted_sub_overrides = ROW_COUNT;

  UPDATE public.subscriptions
  SET status = v_new_status,
      updated_at = NOW()
  WHERE id = v_sub.id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'subscription_id', v_sub.id,
    'status', v_new_status::text,
    'remaining_active_subscriptions', v_remaining_active_subs,
    'deleted_sub_overrides', v_deleted_sub_overrides,
    'affected_orphan_addons', v_affected_orphan_addons,
    'orphan_addon_action', CASE
      WHEN v_remaining_active_subs = 0 AND v_orphan_addon_count > 0 THEN p_orphan_addon_action
      ELSE NULL
    END
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #10: public.rpc_update_subscription_address
-- Atomically switches users.subscription_address_id to another verified
-- serviceable address belonging to the customer (PRD-026, PRD-082).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_update_subscription_address(
  p_user_id UUID,
  p_address_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_addr public.addresses%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_address_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: user_id and address_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('user_sub:' || p_user_id::text)
  );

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
    RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Cancel account deletion request before updating address'
      USING ERRCODE = 'P0001';
  END IF;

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

  UPDATE public.users
  SET subscription_address_id = v_addr.id,
      updated_at = NOW()
  WHERE id = p_user_id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'subscription_address_id', v_addr.id,
    'distance_km', v_addr.distance_km,
    'service_zone_id', v_addr.service_zone_id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #11: public.rpc_run_morning_cutoff_batch
-- Keyset-batched morning cutoff materializer (PRD-065, PRD-071, PRD-083,
-- PRD-085, PRD-087, PRD-089, PRD-095, PRD-147, PRD-166 #3/#4/#10, PRD-167 #17/#18).
-- Processes up to p_batch_size (10 Free / 25 Paid) users with id > cursor under
-- per-user advisory locks.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_run_morning_cutoff_batch(
  p_target_delivery_date DATE,
  p_cursor_user_id UUID DEFAULT NULL,
  p_batch_size INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_limit INT;
  v_morning_slot_id UUID;
  v_ist_now TIMESTAMP;
  v_ist_date_str TEXT;
  v_user_rec RECORD;
  v_user public.users%ROWTYPE;
  v_addr public.addresses%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_sub_rec RECORD;
  v_ovr public.subscription_ledger_overrides%ROWTYPE;
  v_addon_rec RECORD;
  v_is_scheduled BOOLEAN;
  v_eff_qty SMALLINT;
  v_eff_handover public.handover_enum;
  v_batch_handover public.handover_enum;
  v_effective_items JSONB;
  v_scheduled_sub_ids UUID[];
  v_seen_variants UUID[];
  v_skipped_sub_count INT;
  v_oos_item_count INT;
  v_quote JSONB;
  v_subtotal_paise BIGINT;
  v_delivery_fee_paise BIGINT;
  v_exempt_total_paise BIGINT;
  v_taxable_total_paise BIGINT;
  v_cgst_total_paise BIGINT;
  v_sgst_total_paise BIGINT;
  v_total_amount_paise BIGINT;
  v_address_snapshot JSONB;
  v_order_idem_key TEXT;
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
  v_sub_id UUID;
  v_sub_locked public.subscriptions%ROWTYPE;
  v_new_skips SMALLINT;
  v_any_auto_paused BOOLEAN;
  v_next_day DATE;
  v_next_day_est BIGINT;
  v_low_bal_inserted INT;
  v_last_cursor UUID := p_cursor_user_id;
  v_has_more BOOLEAN := false;
  v_users_processed INT := 0;
  v_orders_created INT := 0;
  v_skipped_insufficient INT := 0;
  v_skipped_zero_penalty INT := 0;
  v_auto_paused_subs INT := 0;
BEGIN
  IF p_target_delivery_date IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_target_delivery_date is required'
      USING ERRCODE = 'P0001';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_batch_size, 10), 1), 50);

  SELECT id
  INTO v_morning_slot_id
  FROM public.delivery_slots
  WHERE slot_type = 'MORNING_SUB'::public.slot_type_enum
    AND is_active = true
  LIMIT 1;

  IF v_morning_slot_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: No active MORNING_SUB delivery slot configured'
      USING ERRCODE = 'P0001';
  END IF;

  v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';
  v_ist_date_str := pg_catalog.to_char(v_ist_now, 'YYYY-MM-DD');
  v_next_day := p_target_delivery_date + 1;

  -- Keyset-paginated eligible users ordered strictly by u.id ASC
  FOR v_user_rec IN
    SELECT u.id AS user_id
    FROM public.users AS u
    WHERE u.role = 'CUSTOMER'::public.user_role_enum
      AND u.is_active = true
      AND u.anonymized_at IS NULL
      AND (p_cursor_user_id IS NULL OR u.id > p_cursor_user_id)
      AND (
        EXISTS (
          SELECT 1
          FROM public.subscriptions AS s
          WHERE s.user_id = u.id
            AND s.status = 'ACTIVE'::public.sub_status_enum
            AND s.start_date <= p_target_delivery_date
        )
        OR EXISTS (
          SELECT 1
          FROM public.subscription_ledger_overrides AS o
          WHERE o.user_id = u.id
            AND o.delivery_date = p_target_delivery_date
            AND o.is_materialized = false
        )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.orders AS ord
        WHERE ord.idempotency_key = 'MORNING_SUB_' || u.id::text || '_' || p_target_delivery_date::text
      )
    ORDER BY u.id ASC
    LIMIT v_limit
  LOOP
    v_last_cursor := v_user_rec.user_id;
    v_users_processed := v_users_processed + 1;

    -- 1. Acquire per-user advisory lock (matches rpc_upsert_ledger_override)
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('user_sub:' || v_user_rec.user_id::text)
    );

    v_order_idem_key := 'MORNING_SUB_' || v_user_rec.user_id::text || '_' || p_target_delivery_date::text;

    -- Idempotency re-check under advisory lock
    IF EXISTS (
      SELECT 1
      FROM public.orders
      WHERE idempotency_key = v_order_idem_key
    ) THEN
      UPDATE public.subscription_ledger_overrides
      SET is_materialized = true,
          updated_at = NOW()
      WHERE user_id = v_user_rec.user_id
        AND delivery_date = p_target_delivery_date
        AND is_materialized = false;
      CONTINUE;
    END IF;

    SELECT *
    INTO v_user
    FROM public.users
    WHERE id = v_user_rec.user_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_user.is_active OR v_user.anonymized_at IS NOT NULL THEN
      CONTINUE;
    END IF;

    -- Reset per-user accumulators
    v_effective_items := '[]'::jsonb;
    v_scheduled_sub_ids := ARRAY[]::UUID[];
    v_seen_variants := ARRAY[]::UUID[];
    v_batch_handover := 'DOORSTEP_DROP'::public.handover_enum;
    v_skipped_sub_count := 0;
    v_oos_item_count := 0;
    v_any_auto_paused := false;

    -- 2. Evaluate ACTIVE subscriptions scheduled for p_target_delivery_date
    FOR v_sub_rec IN
      SELECT
        s.id,
        s.variant_id,
        s.frequency,
        s.weekdays_mask,
        s.quantity,
        s.handover_mode,
        s.start_date,
        pv.is_archived AS variant_archived,
        pv.allow_subscription,
        pv.subscription_in_stock,
        pp.is_archived AS parent_archived
      FROM public.subscriptions AS s
      JOIN public.product_variants AS pv ON pv.id = s.variant_id
      JOIN public.parent_products AS pp ON pp.id = s.parent_product_id
      WHERE s.user_id = v_user.id
        AND s.status = 'ACTIVE'::public.sub_status_enum
        AND s.start_date <= p_target_delivery_date
      ORDER BY s.variant_id ASC
    LOOP
      v_is_scheduled := (
        v_sub_rec.frequency = 'DAILY'::public.sub_freq_enum
        OR (
          v_sub_rec.frequency = 'ALTERNATE_DAYS'::public.sub_freq_enum
          AND ((p_target_delivery_date - v_sub_rec.start_date) % 2) = 0
        )
        OR (
          v_sub_rec.frequency = 'CUSTOM_WEEKDAYS'::public.sub_freq_enum
          AND (EXTRACT(DOW FROM p_target_delivery_date)::SMALLINT = ANY(v_sub_rec.weekdays_mask))
        )
      );

      IF NOT v_is_scheduled THEN
        CONTINUE;
      END IF;

      SELECT *
      INTO v_ovr
      FROM public.subscription_ledger_overrides
      WHERE subscription_id = v_sub_rec.id
        AND delivery_date = p_target_delivery_date
        AND is_materialized = false
      LIMIT 1;

      IF FOUND AND v_ovr.override_type = 'SKIP'::public.override_enum THEN
        v_skipped_sub_count := v_skipped_sub_count + 1;
        CONTINUE;
      END IF;

      IF FOUND AND v_ovr.override_type = 'QTY_CHANGE'::public.override_enum THEN
        v_eff_qty := v_ovr.quantity;
        v_eff_handover := v_ovr.handover_mode;
      ELSE
        v_eff_qty := v_sub_rec.quantity;
        v_eff_handover := v_sub_rec.handover_mode;
      END IF;

      IF v_sub_rec.parent_archived
         OR v_sub_rec.variant_archived
         OR NOT v_sub_rec.allow_subscription
         OR NOT v_sub_rec.subscription_in_stock THEN
        v_oos_item_count := v_oos_item_count + 1;
        CONTINUE;
      END IF;

      IF v_eff_handover = 'HAND_TO_HAND'::public.handover_enum THEN
        v_batch_handover := 'HAND_TO_HAND'::public.handover_enum;
      END IF;

      v_scheduled_sub_ids := pg_catalog.array_append(v_scheduled_sub_ids, v_sub_rec.id);
      v_seen_variants := pg_catalog.array_append(v_seen_variants, v_sub_rec.variant_id);
      v_effective_items := v_effective_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'variant_id', v_sub_rec.variant_id,
          'quantity', v_eff_qty,
          'pricing_tier', 'SUBSCRIPTION'
        )
      );
    END LOOP;

    -- 3. Evaluate unmaterialized ONE_TIME_ADDON overrides for p_target_delivery_date
    FOR v_addon_rec IN
      SELECT
        o.id,
        o.variant_id,
        o.quantity,
        o.handover_mode,
        o.pricing_tier,
        pv.is_archived AS variant_archived,
        pv.allow_subscription,
        pv.subscription_in_stock,
        pv.allow_one_time,
        pv.one_time_in_stock,
        pp.is_archived AS parent_archived
      FROM public.subscription_ledger_overrides AS o
      JOIN public.product_variants AS pv ON pv.id = o.variant_id
      JOIN public.parent_products AS pp ON pp.id = pv.parent_product_id
      WHERE o.user_id = v_user.id
        AND o.delivery_date = p_target_delivery_date
        AND o.subscription_id IS NULL
        AND o.override_type = 'ONE_TIME_ADDON'::public.override_enum
        AND o.is_materialized = false
      ORDER BY o.variant_id ASC
    LOOP
      IF v_addon_rec.variant_id = ANY(v_seen_variants) THEN
        CONTINUE;
      END IF;

      IF v_addon_rec.parent_archived
         OR v_addon_rec.variant_archived
         OR (
           v_addon_rec.pricing_tier = 'SUBSCRIPTION'::public.pricing_tier_enum
           AND (NOT v_addon_rec.allow_subscription OR NOT v_addon_rec.subscription_in_stock)
         )
         OR (
           v_addon_rec.pricing_tier = 'ONE_TIME'::public.pricing_tier_enum
           AND (NOT v_addon_rec.allow_one_time OR NOT v_addon_rec.one_time_in_stock)
         ) THEN
        v_oos_item_count := v_oos_item_count + 1;
        CONTINUE;
      END IF;

      IF v_addon_rec.handover_mode = 'HAND_TO_HAND'::public.handover_enum THEN
        v_batch_handover := 'HAND_TO_HAND'::public.handover_enum;
      END IF;

      v_seen_variants := pg_catalog.array_append(v_seen_variants, v_addon_rec.variant_id);
      v_effective_items := v_effective_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'variant_id', v_addon_rec.variant_id,
          'quantity', v_addon_rec.quantity,
          'pricing_tier', v_addon_rec.pricing_tier::text
        )
      );
    END LOOP;

    -- 4. Zero-penalty skip: all-SKIP, nothing due, or all-OOS (PRD-087, PRD-167 #18)
    IF pg_catalog.jsonb_array_length(v_effective_items) = 0 THEN
      UPDATE public.subscription_ledger_overrides
      SET is_materialized = true,
          updated_at = NOW()
      WHERE user_id = v_user.id
        AND delivery_date = p_target_delivery_date
        AND is_materialized = false;

      IF v_oos_item_count > 0 THEN
        v_skipped_zero_penalty := v_skipped_zero_penalty + 1;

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
          v_user.id,
          v_user.phone,
          'TRANSACTIONAL',
          'morning_batch_all_oos',
          pg_catalog.jsonb_build_object('delivery_date', p_target_delivery_date),
          'PENDING',
          'MORNING_OOS_' || v_user.id::text || '_' || p_target_delivery_date::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
        GET DIAGNOSTICS v_low_bal_inserted = ROW_COUNT;

        IF v_low_bal_inserted > 0 THEN
          INSERT INTO public.user_notifications (user_id, title, body, link_url)
          VALUES (
            v_user.id,
            'Morning Delivery Skipped (Out of Stock)',
            'Your scheduled morning items for ' || p_target_delivery_date::text
              || ' are currently out of stock. ₹0 was charged and your subscription remains active.',
            '/subscriptions'
          );
        END IF;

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
          'SYSTEM_CRON',
          'MORNING_BATCH_ALL_OOS',
          'user',
          v_user.id::text,
          pg_catalog.jsonb_build_object(
            'delivery_date', p_target_delivery_date,
            'oos_item_count', v_oos_item_count
          )
        );
      ELSIF v_skipped_sub_count > 0 THEN
        v_skipped_zero_penalty := v_skipped_zero_penalty + 1;
      END IF;

      CONTINUE;
    END IF;

    -- 5. Zero-penalty skip: unserviceable canonical flat (PRD-087, PRD-167 #17)
    SELECT *
    INTO v_addr
    FROM public.addresses
    WHERE id = v_user.subscription_address_id
      AND user_id = v_user.id
      AND is_deleted = false;

    IF NOT FOUND OR NOT v_addr.is_serviceable THEN
      v_skipped_zero_penalty := v_skipped_zero_penalty + 1;

      UPDATE public.subscription_ledger_overrides
      SET is_materialized = true,
          updated_at = NOW()
      WHERE user_id = v_user.id
        AND delivery_date = p_target_delivery_date
        AND is_materialized = false;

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
        v_user.id,
        v_user.phone,
        'TRANSACTIONAL',
        'morning_batch_unserviceable',
        pg_catalog.jsonb_build_object('delivery_date', p_target_delivery_date),
        'PENDING',
        'MORNING_UNSVC_' || v_user.id::text || '_' || p_target_delivery_date::text
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
      GET DIAGNOSTICS v_low_bal_inserted = ROW_COUNT;

      IF v_low_bal_inserted > 0 THEN
        INSERT INTO public.user_notifications (user_id, title, body, link_url)
        VALUES (
          v_user.id,
          'Subscription Address Outside Delivery Zone',
          'Your morning delivery for ' || p_target_delivery_date::text
            || ' was skipped because your saved subscription address is currently outside our active service zone. Please update your address.',
          '/subscriptions'
        );
      END IF;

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
        'SYSTEM_CRON',
        'MORNING_BATCH_UNSERVICEABLE_ADDRESS',
        'user',
        v_user.id::text,
        pg_catalog.jsonb_build_object(
          'delivery_date', p_target_delivery_date,
          'subscription_address_id', v_user.subscription_address_id
        )
      );

      CONTINUE;
    END IF;

    -- 6. Calculate authoritative consolidated morning batch quote (SUBSCRIPTION fee scope)
    v_quote := public.rpc_calculate_order_quote(
      v_effective_items,
      v_addr.distance_km,
      v_morning_slot_id,
      'SUBSCRIPTION'::public.fee_scope_enum,
      NULL
    );

    v_subtotal_paise := (v_quote->>'subtotal_paise')::BIGINT;
    v_delivery_fee_paise := (v_quote->>'delivery_fee_paise')::BIGINT;
    v_exempt_total_paise := (v_quote->>'exempt_total_paise')::BIGINT;
    v_taxable_total_paise := (v_quote->>'taxable_total_paise')::BIGINT;
    v_cgst_total_paise := (v_quote->>'cgst_total_paise')::BIGINT;
    v_sgst_total_paise := (v_quote->>'sgst_total_paise')::BIGINT;
    v_total_amount_paise := (v_quote->>'total_amount_paise')::BIGINT;

    -- 7. Lock wallet FOR UPDATE and evaluate All-or-Nothing balance check (PRD-083)
    SELECT *
    INTO v_wallet
    FROM public.wallets
    WHERE user_id = v_user.id
    FOR UPDATE;

    IF NOT FOUND THEN
      INSERT INTO public.wallets (user_id)
      VALUES (v_user.id)
      ON CONFLICT (user_id) DO NOTHING;

      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_user.id
      FOR UPDATE;
    END IF;

    IF v_wallet.available_balance_paise < v_total_amount_paise THEN
      v_skipped_insufficient := v_skipped_insufficient + 1;

      -- Mark overrides materialized (including orphaned add-ons so they never loop)
      UPDATE public.subscription_ledger_overrides
      SET is_materialized = true,
          updated_at = NOW()
      WHERE user_id = v_user.id
        AND delivery_date = p_target_delivery_date
        AND is_materialized = false;

      -- Idempotent consecutive_skips increment via last_skip_date + 3-skip auto-pause
      FOREACH v_sub_id IN ARRAY v_scheduled_sub_ids LOOP
        SELECT *
        INTO v_sub_locked
        FROM public.subscriptions
        WHERE id = v_sub_id
        FOR UPDATE;

        IF FOUND
           AND v_sub_locked.status = 'ACTIVE'::public.sub_status_enum
           AND (v_sub_locked.last_skip_date IS NULL OR v_sub_locked.last_skip_date <> p_target_delivery_date) THEN
          v_new_skips := v_sub_locked.consecutive_skips + 1;

          IF v_new_skips >= 3 THEN
            UPDATE public.subscriptions
            SET status = 'PAUSED'::public.sub_status_enum,
                consecutive_skips = v_new_skips,
                last_skip_date = p_target_delivery_date,
                updated_at = NOW()
            WHERE id = v_sub_locked.id;

            DELETE FROM public.subscription_ledger_overrides
            WHERE subscription_id = v_sub_locked.id
              AND override_type IN (
                'SKIP'::public.override_enum,
                'QTY_CHANGE'::public.override_enum
              )
              AND is_materialized = false;

            v_any_auto_paused := true;
            v_auto_paused_subs := v_auto_paused_subs + 1;
          ELSE
            UPDATE public.subscriptions
            SET consecutive_skips = v_new_skips,
                last_skip_date = p_target_delivery_date,
                updated_at = NOW()
            WHERE id = v_sub_locked.id;
          END IF;
        END IF;
      END LOOP;

      -- Queue one low-balance shortfall alert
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
        v_user.id,
        v_user.phone,
        'TRANSACTIONAL',
        'morning_cutoff_insufficient_balance',
        pg_catalog.jsonb_build_object(
          'delivery_date', p_target_delivery_date,
          'required_paise', v_total_amount_paise,
          'available_paise', v_wallet.available_balance_paise
        ),
        'PENDING',
        'MORNING_SKIP_BAL_' || v_user.id::text || '_' || p_target_delivery_date::text
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
      GET DIAGNOSTICS v_low_bal_inserted = ROW_COUNT;

      IF v_low_bal_inserted > 0 THEN
        INSERT INTO public.user_notifications (user_id, title, body, link_url)
        VALUES (
          v_user.id,
          'Morning Delivery Skipped — Low Wallet Balance',
          'Your morning delivery for ' || p_target_delivery_date::text
            || ' was skipped because your wallet balance was below the batch total. Top up your wallet to resume deliveries.',
          '/wallet'
        );
      END IF;

      -- Queue Auto-Pause alert if any subscription hit 3 consecutive skips
      IF v_any_auto_paused THEN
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
          v_user.id,
          v_user.phone,
          'TRANSACTIONAL',
          'subscription_auto_paused',
          pg_catalog.jsonb_build_object('delivery_date', p_target_delivery_date),
          'PENDING',
          'SUB_AUTOPAUSE_' || v_user.id::text || '_' || p_target_delivery_date::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
        GET DIAGNOSTICS v_low_bal_inserted = ROW_COUNT;

        IF v_low_bal_inserted > 0 THEN
          INSERT INTO public.user_notifications (user_id, title, body, link_url)
          VALUES (
            v_user.id,
            'Subscription Auto-Paused',
            'Your morning subscription was automatically paused after 3 consecutive low-balance skips. Top up and resume anytime.',
            '/subscriptions'
          );
        END IF;
      END IF;

      CONTINUE;
    END IF;

    -- 8. Sufficient balance: materialize CONFIRMED morning order (5-try order_number retry)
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
          idempotency_key
        )
        VALUES (
          v_order_number,
          v_user.id,
          'SUBSCRIPTION_CRON'::public.order_source_enum,
          'MORNING_SUBSCRIPTION'::public.order_type_enum,
          p_target_delivery_date,
          v_morning_slot_id,
          v_batch_handover,
          'WALLET'::public.payment_mode_enum,
          'LOCKED'::public.payment_status_enum,
          'CONFIRMED'::public.order_status_enum,
          v_address_snapshot,
          v_subtotal_paise,
          v_delivery_fee_paise,
          v_exempt_total_paise,
          v_taxable_total_paise,
          v_cgst_total_paise,
          v_sgst_total_paise,
          v_total_amount_paise,
          v_total_amount_paise,
          v_order_idem_key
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

    -- Insert immutable order_items snapshots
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

    -- Lock wallet funds into escrow
    v_new_available := v_wallet.available_balance_paise - v_total_amount_paise;
    v_new_locked := v_wallet.locked_balance_paise + v_total_amount_paise;

    IF v_total_amount_paise > 0 THEN
      UPDATE public.wallets
      SET available_balance_paise = v_new_available,
          locked_balance_paise = v_new_locked,
          updated_at = NOW()
      WHERE user_id = v_user.id;

      INSERT INTO public.wallet_transactions (
        user_id,
        order_id,
        txn_type,
        amount_paise,
        available_after_paise,
        locked_after_paise,
        reason,
        idempotency_key
      )
      VALUES (
        v_user.id,
        v_order_id,
        'LOCK'::public.wallet_txn_enum,
        v_total_amount_paise,
        v_new_available,
        v_new_locked,
        'Escrow lock for Morning Subscription order ' || v_order_number,
        'ORDER_LOCK_' || v_order_id::text
      );
    END IF;

    -- Mark overrides materialized & reset consecutive_skips on fulfilled subscriptions
    UPDATE public.subscription_ledger_overrides
    SET is_materialized = true,
        updated_at = NOW()
    WHERE user_id = v_user.id
      AND delivery_date = p_target_delivery_date
      AND is_materialized = false;

    IF pg_catalog.cardinality(v_scheduled_sub_ids) > 0 THEN
      UPDATE public.subscriptions
      SET consecutive_skips = 0,
          updated_at = NOW()
      WHERE id = ANY(v_scheduled_sub_ids);
    END IF;

    -- 9. Type 2 Urgent Low-Balance Alert check for next scheduled delivery (PRD-095)
    SELECT COALESCE(SUM(pv.subscription_price_paise * s.quantity), 0)
    INTO v_next_day_est
    FROM public.subscriptions AS s
    JOIN public.product_variants AS pv ON pv.id = s.variant_id
    WHERE s.user_id = v_user.id
      AND s.status = 'ACTIVE'::public.sub_status_enum
      AND s.start_date <= v_next_day
      AND (
        s.frequency = 'DAILY'::public.sub_freq_enum
        OR (
          s.frequency = 'ALTERNATE_DAYS'::public.sub_freq_enum
          AND ((v_next_day - s.start_date) % 2) = 0
        )
        OR (
          s.frequency = 'CUSTOM_WEEKDAYS'::public.sub_freq_enum
          AND (EXTRACT(DOW FROM v_next_day)::SMALLINT = ANY(s.weekdays_mask))
        )
      );

    IF v_next_day_est > 0 AND v_new_available < v_next_day_est THEN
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
        v_user.id,
        v_user.phone,
        'TRANSACTIONAL',
        'low_balance_type2_urgent',
        pg_catalog.jsonb_build_object(
          'available_paise', v_new_available,
          'next_delivery_est_paise', v_next_day_est,
          'next_delivery_date', v_next_day
        ),
        'PENDING',
        'LOW_BAL_T2_' || v_user.id::text || '_' || v_ist_date_str
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
      GET DIAGNOSTICS v_low_bal_inserted = ROW_COUNT;

      IF v_low_bal_inserted > 0 THEN
        INSERT INTO public.user_notifications (user_id, title, body, link_url)
        VALUES (
          v_user.id,
          'Low Wallet Balance for Next Morning Delivery',
          'Your remaining wallet balance may not cover your next scheduled morning delivery on '
            || v_next_day::text || '. Please top up before cutoff.',
          '/wallet'
        );
      END IF;
    END IF;

    v_orders_created := v_orders_created + 1;
  END LOOP;

  -- Check if additional eligible users remain beyond v_last_cursor
  IF v_last_cursor IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.users AS u
      WHERE u.role = 'CUSTOMER'::public.user_role_enum
        AND u.is_active = true
        AND u.anonymized_at IS NULL
        AND u.id > v_last_cursor
        AND (
          EXISTS (
            SELECT 1
            FROM public.subscriptions AS s
            WHERE s.user_id = u.id
              AND s.status = 'ACTIVE'::public.sub_status_enum
              AND s.start_date <= p_target_delivery_date
          )
          OR EXISTS (
            SELECT 1
            FROM public.subscription_ledger_overrides AS o
            WHERE o.user_id = u.id
              AND o.delivery_date = p_target_delivery_date
              AND o.is_materialized = false
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.orders AS ord
          WHERE ord.idempotency_key = 'MORNING_SUB_' || u.id::text || '_' || p_target_delivery_date::text
        )
    )
    INTO v_has_more;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'target_delivery_date', p_target_delivery_date,
    'users_processed', v_users_processed,
    'orders_created', v_orders_created,
    'skipped_insufficient_balance', v_skipped_insufficient,
    'skipped_zero_penalty', v_skipped_zero_penalty,
    'auto_paused_subscriptions', v_auto_paused_subs,
    'next_cursor_user_id', v_last_cursor,
    'has_more', v_has_more
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #20: public.rpc_db_hygiene_cleanup
-- Executes batched retention purges across all 7 ephemeral/audit tables
-- within the 15s statement_timeout and returns pg_database_size bytes for
-- 350 MB Sentry quota alerting (PRD-176, PRD-177).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_db_hygiene_cleanup(
  p_batch_limit INT DEFAULT 1000
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_limit INT;
  v_del_otp INT := 0;
  v_del_pin_gate INT := 0;
  v_del_wa_sessions INT := 0;
  v_del_user_sessions INT := 0;
  v_del_wa_webhooks INT := 0;
  v_del_outbox INT := 0;
  v_del_audit_logs INT := 0;
  v_db_size_bytes BIGINT;
BEGIN
  v_limit := LEAST(GREATEST(COALESCE(p_batch_limit, 1000), 1), 5000);

  -- 1. otp_challenges (> 24 hours)
  WITH doomed AS (
    SELECT id
    FROM public.otp_challenges
    WHERE created_at < NOW() - INTERVAL '24 hours'
    ORDER BY created_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.otp_challenges
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_otp = ROW_COUNT;

  -- 2. pin_gate_challenges (> 24 hours)
  WITH doomed AS (
    SELECT id
    FROM public.pin_gate_challenges
    WHERE created_at < NOW() - INTERVAL '24 hours'
    ORDER BY created_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.pin_gate_challenges
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_pin_gate = ROW_COUNT;

  -- 3. whatsapp_sessions (expired > 24 hours)
  WITH doomed AS (
    SELECT id
    FROM public.whatsapp_sessions
    WHERE expires_at < NOW() - INTERVAL '24 hours'
    ORDER BY expires_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.whatsapp_sessions
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_wa_sessions = ROW_COUNT;

  -- 4. user_sessions (expired or revoked > 7 days)
  WITH doomed AS (
    SELECT id
    FROM public.user_sessions
    WHERE expires_at < NOW() - INTERVAL '7 days'
       OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days')
    ORDER BY created_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.user_sessions
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_user_sessions = ROW_COUNT;

  -- 5. whatsapp_webhook_events (> 14 days)
  WITH doomed AS (
    SELECT wamid
    FROM public.whatsapp_webhook_events
    WHERE received_at < NOW() - INTERVAL '14 days'
    ORDER BY received_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.whatsapp_webhook_events
  WHERE wamid IN (SELECT wamid FROM doomed);
  GET DIAGNOSTICS v_del_wa_webhooks = ROW_COUNT;

  -- 6. notification_outbox (terminal rows > 30 days)
  WITH doomed AS (
    SELECT id
    FROM public.notification_outbox
    WHERE status IN ('SENT', 'FAILED', 'SKIPPED_OPT_OUT', 'SKIPPED_RESTORE')
      AND created_at < NOW() - INTERVAL '30 days'
    ORDER BY created_at ASC
    LIMIT v_limit
  )
  DELETE FROM public.notification_outbox
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_outbox = ROW_COUNT;

  -- 7. security_audit_logs (> 366 days — CERT-In 180d + DPDP 1yr retention)
  WITH doomed AS (
    SELECT id
    FROM public.security_audit_logs
    WHERE created_at < NOW() - INTERVAL '366 days'
    ORDER BY id ASC
    LIMIT v_limit
  )
  DELETE FROM public.security_audit_logs
  WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS v_del_audit_logs = ROW_COUNT;

  v_db_size_bytes := pg_catalog.pg_database_size(pg_catalog.current_database());

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'deleted', pg_catalog.jsonb_build_object(
      'otp_challenges', v_del_otp,
      'pin_gate_challenges', v_del_pin_gate,
      'whatsapp_sessions', v_del_wa_sessions,
      'user_sessions', v_del_user_sessions,
      'whatsapp_webhook_events', v_del_wa_webhooks,
      'notification_outbox', v_del_outbox,
      'security_audit_logs', v_del_audit_logs
    ),
    'db_size_bytes', v_db_size_bytes,
    'exceeds_350mb_alert', (v_db_size_bytes >= 367001600)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #24: public.rpc_fanout_campaign
-- 100% SQL audience resolution & fan-out from notification_campaigns.filter_json
-- (avoids PostgREST 1,000-row truncation), honoring marketing_whatsapp_opt_in = true
-- AND anonymized_at IS NULL for marketing WhatsApp sends (PRD-049, PRD-146).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_fanout_campaign(
  p_campaign_id UUID,
  p_actor_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_campaign public.notification_campaigns%ROWTYPE;
  v_today_ist DATE;
  v_audience TEXT;
  v_variant_id UUID;
  v_parent_product_id UUID;
  v_service_zone_id UUID;
  v_max_balance_paise BIGINT;
  v_soft_threshold_paise BIGINT := 15000;
  v_outbox_category TEXT;
  v_link_url TEXT;
  v_in_app_inserted INT := 0;
  v_outbox_inserted INT := 0;
  v_actor_role TEXT := 'SYSTEM_CRON';
BEGIN
  IF p_campaign_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_campaign_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_actor_user_id IS NOT NULL THEN
    SELECT role::text
    INTO v_actor_role
    FROM public.users
    WHERE id = p_actor_user_id
      AND is_active = true
      AND role = 'SUPER_ADMIN'::public.user_role_enum;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can manually execute campaigns'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT *
  INTO v_campaign
  FROM public.notification_campaigns
  WHERE id = p_campaign_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Notification campaign not found'
      USING ERRCODE = 'P0001';
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;

  IF v_campaign.last_run_ist_date = v_today_ist THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'already_ran_today', true,
      'campaign_id', v_campaign.id,
      'run_ist_date', v_today_ist,
      'in_app_inserted', 0,
      'outbox_inserted', 0
    );
  END IF;

  SELECT COALESCE((value_json->>'type1_low_balance_warning_paise')::BIGINT, 15000)
  INTO v_soft_threshold_paise
  FROM public.cms_and_settings
  WHERE key = 'wallet_caps';

  v_soft_threshold_paise := COALESCE(v_soft_threshold_paise, 15000);
  v_audience := COALESCE(NULLIF(v_campaign.filter_json->>'audience', ''), 'ALL_CUSTOMERS');
  v_variant_id := NULLIF(v_campaign.filter_json->>'variant_id', '')::UUID;
  v_parent_product_id := NULLIF(v_campaign.filter_json->>'parent_product_id', '')::UUID;
  v_service_zone_id := NULLIF(v_campaign.filter_json->>'service_zone_id', '')::UUID;
  v_max_balance_paise := NULLIF(v_campaign.filter_json->>'max_balance_paise', '')::BIGINT;
  v_link_url := NULLIF(v_campaign.filter_json->>'link_url', '');
  v_outbox_category := COALESCE(NULLIF(v_campaign.filter_json->>'category', ''), 'MARKETING');

  IF v_outbox_category NOT IN ('MARKETING', 'TRANSACTIONAL') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid campaign outbox category %', v_outbox_category
      USING ERRCODE = 'P0001';
  END IF;

  IF v_campaign.channel IN ('WHATSAPP', 'BOTH')
     AND (v_campaign.template_name IS NULL OR pg_catalog.length(pg_catalog.btrim(v_campaign.template_name)) = 0) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: template_name is required for WHATSAPP/BOTH campaigns'
      USING ERRCODE = 'P0001';
  END IF;

  -- 1. Fan-out IN_APP notifications (100% SQL)
  IF v_campaign.channel IN ('IN_APP', 'BOTH') THEN
    INSERT INTO public.user_notifications (
      user_id,
      title,
      body,
      link_url
    )
    SELECT
      u.id,
      v_campaign.name,
      v_campaign.message_body,
      v_link_url
    FROM public.users AS u
    LEFT JOIN public.wallets AS w ON w.user_id = u.id
    WHERE u.role = 'CUSTOMER'::public.user_role_enum
      AND u.is_active = true
      AND u.anonymized_at IS NULL
      AND u.deletion_requested_at IS NULL
      AND (
        v_audience = 'ALL_CUSTOMERS'
        OR (
          v_audience = 'ACTIVE_SUBSCRIBERS'
          AND EXISTS (
            SELECT 1
            FROM public.subscriptions AS s
            WHERE s.user_id = u.id
              AND s.status = 'ACTIVE'::public.sub_status_enum
          )
        )
        OR (
          v_audience = 'LOW_BALANCE_SUBSCRIBERS'
          AND EXISTS (
            SELECT 1
            FROM public.subscriptions AS s
            WHERE s.user_id = u.id
              AND s.status = 'ACTIVE'::public.sub_status_enum
          )
          AND COALESCE(w.available_balance_paise, 0) <= COALESCE(v_max_balance_paise, v_soft_threshold_paise)
        )
      )
      AND (
        v_variant_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions AS s
          WHERE s.user_id = u.id
            AND s.status = 'ACTIVE'::public.sub_status_enum
            AND s.variant_id = v_variant_id
        )
      )
      AND (
        v_parent_product_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions AS s
          WHERE s.user_id = u.id
            AND s.status = 'ACTIVE'::public.sub_status_enum
            AND s.parent_product_id = v_parent_product_id
        )
      )
      AND (
        v_service_zone_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.addresses AS a
          WHERE a.user_id = u.id
            AND a.is_deleted = false
            AND a.service_zone_id = v_service_zone_id
        )
      )
      AND (
        v_max_balance_paise IS NULL
        OR COALESCE(w.available_balance_paise, 0) <= v_max_balance_paise
      );
    GET DIAGNOSTICS v_in_app_inserted = ROW_COUNT;
  END IF;

  -- 2. Fan-out WHATSAPP outbox rows (100% SQL, strict opt-in + non-anonymized filter)
  IF v_campaign.channel IN ('WHATSAPP', 'BOTH') THEN
    INSERT INTO public.notification_outbox (
      user_id,
      phone,
      category,
      template_name,
      template_vars,
      status,
      idempotency_key
    )
    SELECT
      u.id,
      u.phone,
      v_outbox_category,
      v_campaign.template_name,
      pg_catalog.jsonb_build_object(
        'campaign_id', v_campaign.id,
        'campaign_name', v_campaign.name,
        'message_body', v_campaign.message_body,
        'full_name', u.full_name
      ),
      'PENDING',
      'CAMP_' || v_campaign.id::text || '_' || v_today_ist::text || '_' || u.id::text
    FROM public.users AS u
    LEFT JOIN public.wallets AS w ON w.user_id = u.id
    WHERE u.role = 'CUSTOMER'::public.user_role_enum
      AND u.is_active = true
      AND u.anonymized_at IS NULL
      AND u.deletion_requested_at IS NULL
      AND (v_outbox_category <> 'MARKETING' OR u.marketing_whatsapp_opt_in = true)
      AND (
        v_audience = 'ALL_CUSTOMERS'
        OR (
          v_audience = 'ACTIVE_SUBSCRIBERS'
          AND EXISTS (
            SELECT 1
            FROM public.subscriptions AS s
            WHERE s.user_id = u.id
              AND s.status = 'ACTIVE'::public.sub_status_enum
          )
        )
        OR (
          v_audience = 'LOW_BALANCE_SUBSCRIBERS'
          AND EXISTS (
            SELECT 1
            FROM public.subscriptions AS s
            WHERE s.user_id = u.id
              AND s.status = 'ACTIVE'::public.sub_status_enum
          )
          AND COALESCE(w.available_balance_paise, 0) <= COALESCE(v_max_balance_paise, v_soft_threshold_paise)
        )
      )
      AND (
        v_variant_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions AS s
          WHERE s.user_id = u.id
            AND s.status = 'ACTIVE'::public.sub_status_enum
            AND s.variant_id = v_variant_id
        )
      )
      AND (
        v_parent_product_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions AS s
          WHERE s.user_id = u.id
            AND s.status = 'ACTIVE'::public.sub_status_enum
            AND s.parent_product_id = v_parent_product_id
        )
      )
      AND (
        v_service_zone_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.addresses AS a
          WHERE a.user_id = u.id
            AND a.is_deleted = false
            AND a.service_zone_id = v_service_zone_id
        )
      )
      AND (
        v_max_balance_paise IS NULL
        OR COALESCE(w.available_balance_paise, 0) <= v_max_balance_paise
      )
    ON CONFLICT (idempotency_key) DO NOTHING;
    GET DIAGNOSTICS v_outbox_inserted = ROW_COUNT;
  END IF;

  -- 3. Stamp last_run_ist_date (disable one-shot INSTANT/ONCE campaigns after execution)
  UPDATE public.notification_campaigns
  SET last_run_ist_date = v_today_ist,
      is_enabled = CASE
        WHEN schedule_type IN ('INSTANT', 'ONCE') THEN false
        ELSE is_enabled
      END
  WHERE id = v_campaign.id;

  INSERT INTO public.security_audit_logs (
    actor_user_id,
    actor_role,
    action,
    target_type,
    target_id,
    metadata_json
  )
  VALUES (
    p_actor_user_id,
    v_actor_role,
    'CAMPAIGN_FANOUT_EXECUTED',
    'notification_campaign',
    v_campaign.id::text,
    pg_catalog.jsonb_build_object(
      'run_ist_date', v_today_ist,
      'channel', v_campaign.channel,
      'in_app_inserted', v_in_app_inserted,
      'outbox_inserted', v_outbox_inserted
    )
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'already_ran_today', false,
    'campaign_id', v_campaign.id,
    'run_ist_date', v_today_ist,
    'in_app_inserted', v_in_app_inserted,
    'outbox_inserted', v_outbox_inserted
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #25: public.rpc_claim_outbox_batch
-- Recovers stale PROCESSING rows (> 10 min: requeue TRANSACTIONAL if attempts < 3,
-- mark MARKETING as FAILED for Sentry alert), then claims up to p_limit
-- (10 Free / 25 Paid) PENDING rows via FOR UPDATE SKIP LOCKED while flipping
-- opted-out or anonymized MARKETING rows directly to SKIPPED_OPT_OUT
-- (PRD-073, PRD-146, PRD-167 #16, PRD-172, PRD-177).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_claim_outbox_batch(
  p_limit INT DEFAULT 10,
  p_stale_minutes INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_limit INT;
  v_stale_cutoff TIMESTAMPTZ;
  v_stale_rec RECORD;
  v_pending_rec RECORD;
  v_stale_txn_requeued INT := 0;
  v_stale_txn_failed INT := 0;
  v_stale_mkt_failed INT := 0;
  v_skipped_opt_out INT := 0;
  v_claimed_count INT := 0;
  v_total_failed_count INT := 0;
  v_claimed_rows JSONB := '[]'::jsonb;
  v_next_backoff INTERVAL;
BEGIN
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50);
  v_stale_cutoff := NOW() - (GREATEST(COALESCE(p_stale_minutes, 10), 1) * INTERVAL '1 minute');

  -- 1. Recover stale PROCESSING rows (> p_stale_minutes)
  FOR v_stale_rec IN
    SELECT id, category, attempts
    FROM public.notification_outbox
    WHERE status = 'PROCESSING'
      AND processing_started_at IS NOT NULL
      AND processing_started_at < v_stale_cutoff
    ORDER BY processing_started_at ASC
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_stale_rec.category = 'MARKETING' THEN
      UPDATE public.notification_outbox
      SET status = 'FAILED',
          processing_started_at = NULL,
          last_error = 'Stale PROCESSING marketing row (>10m); marked FAILED to prevent duplicate send'
      WHERE id = v_stale_rec.id;

      v_stale_mkt_failed := v_stale_mkt_failed + 1;
    ELSE
      -- TRANSACTIONAL: retry up to max 3 attempts with 2m -> 10m -> 30m backoff
      IF (v_stale_rec.attempts + 1) < 3 THEN
        v_next_backoff := CASE
          WHEN v_stale_rec.attempts = 0 THEN INTERVAL '2 minutes'
          WHEN v_stale_rec.attempts = 1 THEN INTERVAL '10 minutes'
          ELSE INTERVAL '30 minutes'
        END;

        UPDATE public.notification_outbox
        SET status = 'PENDING',
            attempts = attempts + 1,
            processing_started_at = NULL,
            next_retry_at = NOW() + v_next_backoff,
            last_error = 'Recovered stale PROCESSING transactional row (>10m)'
        WHERE id = v_stale_rec.id;

        v_stale_txn_requeued := v_stale_txn_requeued + 1;
      ELSE
        UPDATE public.notification_outbox
        SET status = 'FAILED',
            attempts = attempts + 1,
            processing_started_at = NULL,
            last_error = 'Retry cap exhausted after stale PROCESSING recovery'
        WHERE id = v_stale_rec.id;

        v_stale_txn_failed := v_stale_txn_failed + 1;
      END IF;
    END IF;
  END LOOP;

  -- 2. Claim up to v_limit eligible PENDING rows via FOR UPDATE SKIP LOCKED
  FOR v_pending_rec IN
    SELECT
      o.id,
      o.user_id,
      o.phone,
      o.category,
      o.template_name,
      o.template_vars,
      o.attempts,
      o.idempotency_key,
      u.marketing_whatsapp_opt_in,
      u.anonymized_at
    FROM public.notification_outbox AS o
    JOIN public.users AS u ON u.id = o.user_id
    WHERE o.status = 'PENDING'
      AND o.next_retry_at <= NOW()
    ORDER BY o.next_retry_at ASC, o.created_at ASC
    LIMIT v_limit
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    IF v_pending_rec.anonymized_at IS NOT NULL
       OR (v_pending_rec.category = 'MARKETING' AND NOT v_pending_rec.marketing_whatsapp_opt_in) THEN
      UPDATE public.notification_outbox
      SET status = 'SKIPPED_OPT_OUT',
          processing_started_at = NULL,
          last_error = 'Skipped at send time: opted out or anonymized'
      WHERE id = v_pending_rec.id;

      v_skipped_opt_out := v_skipped_opt_out + 1;
      CONTINUE;
    END IF;

    UPDATE public.notification_outbox
    SET status = 'PROCESSING',
        processing_started_at = NOW()
    WHERE id = v_pending_rec.id;

    v_claimed_count := v_claimed_count + 1;
    v_claimed_rows := v_claimed_rows || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', v_pending_rec.id,
        'user_id', v_pending_rec.user_id,
        'phone', v_pending_rec.phone,
        'category', v_pending_rec.category,
        'template_name', v_pending_rec.template_name,
        'template_vars', v_pending_rec.template_vars,
        'attempts', v_pending_rec.attempts,
        'idempotency_key', v_pending_rec.idempotency_key
      )
    );
  END LOOP;

  SELECT COUNT(*)
  INTO v_total_failed_count
  FROM public.notification_outbox
  WHERE status = 'FAILED';

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'claimed', v_claimed_rows,
    'claimed_count', v_claimed_count,
    'skipped_opt_out', v_skipped_opt_out,
    'stale_transactional_requeued', v_stale_txn_requeued,
    'stale_transactional_failed', v_stale_txn_failed,
    'stale_marketing_failed', v_stale_mkt_failed,
    'total_failed_count', v_total_failed_count,
    'alert_sentry_failed_threshold', (v_total_failed_count > 10 OR v_stale_mkt_failed > 0)
  );
END;
$$;