-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 1 Auth & Catalog RPCs
-- File: supabase/migrations/0002_rpc_auth_and_catalog.sql
-- Scope: RPCs #2 (rpc_verify_otp_challenge), #3 (rpc_claim_pin_attempt),
--        #4 (rpc_complete_pin_login), #23 (rpc_archive_variant_with_migration)
-- Security: Strictly SECURITY INVOKER + SET search_path = '' (service_role only)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC #2: public.rpc_verify_otp_challenge
-- Atomically validates OTP challenge (<= 3 tries, 5m TTL), upserts customer +
-- wallet, applies phone_restriction_hashes (cod_blocked), and mints either a
-- 30-day customer session or a 5-minute staff/admin/rider PIN gate challenge.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_verify_otp_challenge(
  p_challenge_id UUID,
  p_phone TEXT,
  p_otp_hash TEXT,
  p_phone_restriction_hash TEXT,
  p_session_token_hash TEXT DEFAULT NULL,
  p_pin_gate_nonce_hash TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_challenge public.otp_challenges%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_new_attempts SMALLINT;
  v_cod_blocked BOOLEAN := false;
  v_is_new_user BOOLEAN := false;
  v_session_id UUID;
  v_pin_gate_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_user_id UUID;
BEGIN
  IF p_challenge_id IS NULL
     OR p_phone IS NULL
     OR p_phone !~ '^\+91[6-9][0-9]{9}$'
     OR p_otp_hash IS NULL
     OR length(p_otp_hash) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid OTP verification arguments'
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock challenge row to serialize concurrent verification attempts
  SELECT *
  INTO v_challenge
  FROM public.otp_challenges
  WHERE id = p_challenge_id
    AND phone = p_phone
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_OTP',
      'attempts_remaining', 0
    );
  END IF;

  IF v_challenge.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'OTP_CONSUMED',
      'attempts_remaining', 0
    );
  END IF;

  IF v_challenge.expires_at <= NOW() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'OTP_EXPIRED',
      'attempts_remaining', 0
    );
  END IF;

  IF v_challenge.attempts >= 3 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'OTP_MAX_ATTEMPTS',
      'attempts_remaining', 0
    );
  END IF;

  -- Wrong OTP: increment attempts and commit (burn challenge on 3rd failure)
  IF v_challenge.otp_hash IS DISTINCT FROM p_otp_hash THEN
    v_new_attempts := v_challenge.attempts + 1;

    UPDATE public.otp_challenges
    SET attempts = v_new_attempts,
        consumed_at = CASE WHEN v_new_attempts >= 3 THEN NOW() ELSE NULL END
    WHERE id = v_challenge.id;

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', CASE WHEN v_new_attempts >= 3 THEN 'OTP_MAX_ATTEMPTS' ELSE 'INVALID_OTP' END,
      'attempts_remaining', GREATEST(0, 3 - v_new_attempts)
    );
  END IF;

  -- OTP matched: mark challenge consumed immediately
  UPDATE public.otp_challenges
  SET consumed_at = NOW()
  WHERE id = v_challenge.id;

  -- Lock or upsert user row
  SELECT *
  INTO v_user
  FROM public.users
  WHERE phone = p_phone
  FOR UPDATE;

  IF NOT FOUND THEN
    IF p_phone_restriction_hash IS NOT NULL AND length(p_phone_restriction_hash) > 0 THEN
      SELECT COALESCE(
        (
          SELECT prh.cod_blocked
          FROM public.phone_restriction_hashes AS prh
          WHERE prh.phone_hash = p_phone_restriction_hash
        ),
        false
      )
      INTO v_cod_blocked;
    END IF;

   INSERT INTO public.users (
      phone,
      role,
      cod_blocked,
      last_active_at,
      created_at,
      updated_at
    )
    VALUES (
      p_phone,
      'CUSTOMER'::public.user_role_enum,
      v_cod_blocked,
      NOW(),
      NOW(),
      NOW()
    )
    ON CONFLICT (phone) DO UPDATE
      SET last_active_at = NOW(),
          updated_at = NOW()
    RETURNING id, (xmax = 0)
    INTO v_user_id, v_is_new_user;

    SELECT *
    INTO v_user
    FROM public.users
    WHERE id = v_user_id;

    INSERT INTO public.wallets (user_id)
    VALUES (v_user.id)
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    UPDATE public.users
    SET last_active_at = NOW(),
        updated_at = NOW()
    WHERE id = v_user.id;

    INSERT INTO public.wallets (user_id)
    VALUES (v_user.id)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  -- Enforce active status on both existing-user and ON CONFLICT race paths
  IF NOT v_user.is_active OR v_user.anonymized_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'ACCOUNT_INACTIVE'
    );
  END IF;

    

  -- Customer login: mint 30-day absolute max session (7-day idle enforced by app)
  IF v_user.role = 'CUSTOMER'::public.user_role_enum THEN
    IF p_session_token_hash IS NULL OR length(p_session_token_hash) = 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: p_session_token_hash is required for customer login'
        USING ERRCODE = 'P0001';
    END IF;

    v_expires_at := NOW() + INTERVAL '30 days';

    INSERT INTO public.user_sessions (
      user_id,
      token_hash,
      last_seen_at,
      expires_at
    )
    VALUES (
      v_user.id,
      p_session_token_hash,
      NOW(),
      v_expires_at
    )
    RETURNING id INTO v_session_id;

    RETURN jsonb_build_object(
      'ok', true,
      'pin_required', false,
      'user_id', v_user.id,
      'role', v_user.role::text,
      'is_new_user', v_is_new_user,
      'session_id', v_session_id,
      'session_expires_at', v_expires_at,
      'pin_gate_id', NULL,
      'pin_gate_expires_at', NULL
    );
  END IF;

  -- Non-customer login (DELIVERY_PARTNER, OPERATIONS_STAFF, SUPER_ADMIN):
  -- Do NOT mint session yet; issue 5-minute single-use PIN gate challenge.
  IF p_pin_gate_nonce_hash IS NULL OR length(p_pin_gate_nonce_hash) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_pin_gate_nonce_hash is required for staff PIN gate'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.pin_gate_challenges
  SET consumed_at = NOW()
  WHERE user_id = v_user.id
    AND consumed_at IS NULL;

  v_expires_at := NOW() + INTERVAL '5 minutes';

  INSERT INTO public.pin_gate_challenges (
    user_id,
    nonce_hash,
    expires_at
  )
  VALUES (
    v_user.id,
    p_pin_gate_nonce_hash,
    v_expires_at
  )
  RETURNING id INTO v_pin_gate_id;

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
    v_user.id,
    v_user.role::text,
    'STAFF_PIN_GATE_ISSUED',
    'user',
    v_user.id::text,
    jsonb_build_object('pin_gate_id', v_pin_gate_id),
    p_ip_address
  );

  RETURN jsonb_build_object(
    'ok', true,
    'pin_required', true,
    'user_id', v_user.id,
    'role', v_user.role::text,
    'is_new_user', false,
    'session_id', NULL,
    'session_expires_at', NULL,
    'pin_gate_id', v_pin_gate_id,
    'pin_gate_expires_at', v_expires_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #3: public.rpc_claim_pin_attempt
-- Claim-first 2FA PIN lock & attempt counter (PRD-158, PRD-167 #15).
-- Locks users FOR UPDATE (strict order: users -> pin_gate_challenges), resets
-- expired lockouts, increments pin_failed_attempts, sets 15-min lockout on
-- attempt #5 while still returning pin_encrypted so a valid 5th guess succeeds.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_claim_pin_attempt(
  p_nonce_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_target_user_id UUID;
  v_user public.users%ROWTYPE;
  v_gate public.pin_gate_challenges%ROWTYPE;
  v_base_attempts SMALLINT;
  v_new_attempts SMALLINT;
  v_new_locked_until TIMESTAMPTZ;
BEGIN
  IF p_nonce_hash IS NULL OR length(p_nonce_hash) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  -- Resolve user_id first so lock order is strictly users -> pin_gate_challenges
  SELECT user_id
  INTO v_target_user_id
  FROM public.pin_gate_challenges
  WHERE nonce_hash = p_nonce_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = v_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  SELECT *
  INTO v_gate
  FROM public.pin_gate_challenges
  WHERE nonce_hash = p_nonce_hash
  FOR UPDATE;

  IF NOT FOUND
     OR v_gate.consumed_at IS NOT NULL
     OR v_gate.expires_at <= NOW() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  IF NOT v_user.is_active
     OR v_user.anonymized_at IS NOT NULL
     OR v_user.role = 'CUSTOMER'::public.user_role_enum
     OR v_user.pin_encrypted IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'ACCOUNT_INACTIVE'
    );
  END IF;

  -- Active lockout check (423 PIN_LOCKED)
  IF v_user.pin_locked_until IS NOT NULL AND v_user.pin_locked_until > NOW() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'PIN_LOCKED',
      'locked_until', v_user.pin_locked_until,
      'attempts_remaining', 0
    );
  END IF;

  -- Reset expired lockout cleanly before claiming this attempt
  IF v_user.pin_locked_until IS NOT NULL AND v_user.pin_locked_until <= NOW() THEN
    v_base_attempts := 0;
  ELSE
    v_base_attempts := v_user.pin_failed_attempts;
  END IF;

  v_new_attempts := v_base_attempts + 1;

  IF v_new_attempts >= 5 THEN
    v_new_locked_until := NOW() + INTERVAL '15 minutes';
  ELSE
    v_new_locked_until := NULL;
  END IF;

  UPDATE public.users
  SET pin_failed_attempts = v_new_attempts,
      pin_locked_until = v_new_locked_until,
      updated_at = NOW()
  WHERE id = v_user.id;

  -- Note: pin_gate_challenges.consumed_at is NOT stamped here; it is stamped
  -- on valid match inside rpc_complete_pin_login OR by the caller on a 5th mismatch.
  RETURN jsonb_build_object(
    'ok', true,
    'challenge_id', v_gate.id,
    'user_id', v_user.id,
    'role', v_user.role::text,
    'pin_encrypted', v_user.pin_encrypted,
    'attempts_used', v_new_attempts,
    'attempts_remaining', GREATEST(0, 5 - v_new_attempts),
    'locked_until', v_new_locked_until
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #4: public.rpc_complete_pin_login
-- Completes verified 2FA PIN login: resets failed attempts & lockout, stamps
-- pin_gate_challenges.consumed_at, mints 12h absolute max session (4h idle),
-- and writes security_audit_logs entry.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_pin_login(
  p_nonce_hash TEXT,
  p_session_token_hash TEXT,
  p_ip_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_target_user_id UUID;
  v_user public.users%ROWTYPE;
  v_gate public.pin_gate_challenges%ROWTYPE;
  v_session_id UUID;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_nonce_hash IS NULL OR length(p_nonce_hash) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  IF p_session_token_hash IS NULL OR length(p_session_token_hash) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_session_token_hash is required'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT user_id
  INTO v_target_user_id
  FROM public.pin_gate_challenges
  WHERE nonce_hash = p_nonce_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  -- Lock strictly in users -> pin_gate_challenges order
  SELECT *
  INTO v_user
  FROM public.users
  WHERE id = v_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  SELECT *
  INTO v_gate
  FROM public.pin_gate_challenges
  WHERE nonce_hash = p_nonce_hash
  FOR UPDATE;

  IF NOT FOUND
     OR v_gate.consumed_at IS NOT NULL
     OR v_gate.expires_at <= NOW() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_PIN_GATE'
    );
  END IF;

  IF NOT v_user.is_active
     OR v_user.anonymized_at IS NOT NULL
     OR v_user.role = 'CUSTOMER'::public.user_role_enum THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'ACCOUNT_INACTIVE'
    );
  END IF;

  UPDATE public.users
  SET pin_failed_attempts = 0,
      pin_locked_until = NULL,
      last_active_at = NOW(),
      updated_at = NOW()
  WHERE id = v_user.id;

  UPDATE public.pin_gate_challenges
  SET consumed_at = NOW()
  WHERE id = v_gate.id;

  -- Staff/Admin/Rider absolute max TTL = 12 hours (4h idle enforced by app)
  v_expires_at := NOW() + INTERVAL '12 hours';

  INSERT INTO public.user_sessions (
    user_id,
    token_hash,
    last_seen_at,
    expires_at
  )
  VALUES (
    v_user.id,
    p_session_token_hash,
    NOW(),
    v_expires_at
  )
  RETURNING id INTO v_session_id;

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
    v_user.id,
    v_user.role::text,
    'STAFF_PIN_LOGIN_SUCCESS',
    'user',
    v_user.id::text,
    jsonb_build_object('session_id', v_session_id),
    p_ip_address
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_user.id,
    'role', v_user.role::text,
    'session_id', v_session_id,
    'session_expires_at', v_expires_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #23: public.rpc_archive_variant_with_migration
-- Soft-archives a product_variant atomically. Blocks archiving when ACTIVE or
-- PAUSED subscriptions exist unless an active, non-archived migrate_to_variant_id
-- (same parent_product_id, allow_subscription = true) is supplied; migrates
-- subscriptions + unmaterialized overrides without unique-index collisions.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_archive_variant_with_migration(
  p_actor_user_id UUID,
  p_variant_id UUID,
  p_migrate_to_variant_id UUID DEFAULT NULL,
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
  v_source public.product_variants%ROWTYPE;
  v_target public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_affected_subs INT := 0;
  v_migrated_subs INT := 0;
  v_migrated_sub_overrides INT := 0;
  v_migrated_addon_overrides INT := 0;
  v_merged_addon_overrides INT := 0;
  v_removed_conflicting_addons INT := 0;
BEGIN
  -- 1. Authorize SUPER_ADMIN actor
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can archive variants'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_variant_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_variant_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_migrate_to_variant_id IS NOT NULL AND p_migrate_to_variant_id = p_variant_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: migrate_to_variant_id must differ from variant_id'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock source (and optional target) variants in deterministic ascending id order
  PERFORM 1
  FROM public.product_variants
  WHERE id IN (p_variant_id, COALESCE(p_migrate_to_variant_id, p_variant_id))
  ORDER BY id ASC
  FOR UPDATE;

  SELECT *
  INTO v_source
  FROM public.product_variants
  WHERE id = p_variant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Source product_variant not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Lock affected ACTIVE/PAUSED subscriptions in deterministic id order
  SELECT COUNT(*)
  INTO v_affected_subs
  FROM (
    SELECT id
    FROM public.subscriptions
    WHERE variant_id = p_variant_id
      AND status IN ('ACTIVE'::public.sub_status_enum, 'PAUSED'::public.sub_status_enum)
    ORDER BY id ASC
    FOR UPDATE
  ) AS locked_subs;

  -- 4. Validate migration target if required or supplied
  IF v_affected_subs > 0 AND p_migrate_to_variant_id IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_REQUIRED: Variant has % active/paused subscriptions; provide migrate_to_variant_id', v_affected_subs
      USING ERRCODE = 'P0001';
  END IF;

  IF p_migrate_to_variant_id IS NOT NULL THEN
    SELECT *
    INTO v_target
    FROM public.product_variants
    WHERE id = p_migrate_to_variant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Migration target product_variant not found'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_target.parent_product_id <> v_source.parent_product_id THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Migration target must belong to the same parent_product_id'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_target.is_archived THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Migration target variant must not be archived'
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_target.allow_subscription THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Migration target variant must have allow_subscription = true'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT is_archived
    INTO v_parent_archived
    FROM public.parent_products
    WHERE id = v_target.parent_product_id;

    IF COALESCE(v_parent_archived, true) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Parent product is archived'
        USING ERRCODE = 'P0001';
    END IF;

    -- 5. Atomically migrate affected subscriptions
    UPDATE public.subscriptions
    SET variant_id = p_migrate_to_variant_id,
        updated_at = NOW()
    WHERE variant_id = p_variant_id
      AND status IN ('ACTIVE'::public.sub_status_enum, 'PAUSED'::public.sub_status_enum);
    GET DIAGNOSTICS v_migrated_subs = ROW_COUNT;

    -- 6a. Migrate unmaterialized SKIP / QTY_CHANGE overrides tied to subscriptions
    UPDATE public.subscription_ledger_overrides
    SET variant_id = p_migrate_to_variant_id,
        updated_at = NOW()
    WHERE subscription_id IS NOT NULL
      AND variant_id = p_variant_id
      AND is_materialized = false;
    GET DIAGNOSTICS v_migrated_sub_overrides = ROW_COUNT;

    -- 6b. Remove unmaterialized ONE_TIME_ADDON rows that now conflict with an ACTIVE
    --     subscription on the migrated target variant for the same user
    DELETE FROM public.subscription_ledger_overrides AS o
    WHERE o.subscription_id IS NULL
      AND o.variant_id = p_variant_id
      AND o.is_materialized = false
      AND EXISTS (
        SELECT 1
        FROM public.subscriptions AS s
        WHERE s.user_id = o.user_id
          AND s.variant_id = p_migrate_to_variant_id
          AND s.status = 'ACTIVE'::public.sub_status_enum
      );
    GET DIAGNOSTICS v_removed_conflicting_addons = ROW_COUNT;

    -- 6c. Merge unmaterialized ONE_TIME_ADDON rows where the user already has an
    --     unmaterialized ONE_TIME_ADDON for (user_id, delivery_date, migrate_to_variant_id)
    WITH merged AS (
      UPDATE public.subscription_ledger_overrides AS dst
      SET quantity = LEAST(50, dst.quantity + src.quantity),
          updated_at = NOW()
      FROM public.subscription_ledger_overrides AS src
      WHERE src.subscription_id IS NULL
        AND src.variant_id = p_variant_id
        AND src.is_materialized = false
        AND dst.subscription_id IS NULL
        AND dst.variant_id = p_migrate_to_variant_id
        AND dst.is_materialized = false
        AND dst.user_id = src.user_id
        AND dst.delivery_date = src.delivery_date
      RETURNING src.id AS src_id
    )
    DELETE FROM public.subscription_ledger_overrides
    WHERE id IN (SELECT src_id FROM merged);
    GET DIAGNOSTICS v_merged_addon_overrides = ROW_COUNT;

    -- 6d. Migrate remaining non-conflicting unmaterialized ONE_TIME_ADDON rows
    UPDATE public.subscription_ledger_overrides
    SET variant_id = p_migrate_to_variant_id,
        updated_at = NOW()
    WHERE subscription_id IS NULL
      AND variant_id = p_variant_id
      AND is_materialized = false;
    GET DIAGNOSTICS v_migrated_addon_overrides = ROW_COUNT;
  END IF;

  -- 7. Soft-archive the source variant
  UPDATE public.product_variants
  SET is_archived = true,
      one_time_in_stock = false,
      subscription_in_stock = false,
      updated_at = NOW()
  WHERE id = p_variant_id;

  -- 8. Write mandatory security audit entry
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
    'CATALOG_VARIANT_ARCHIVED',
    'product_variant',
    p_variant_id::text,
    jsonb_build_object(
      'parent_product_id', v_source.parent_product_id,
      'migrate_to_variant_id', p_migrate_to_variant_id,
      'migrated_subscriptions', v_migrated_subs,
      'migrated_sub_overrides', v_migrated_sub_overrides,
      'migrated_addon_overrides', v_migrated_addon_overrides,
      'merged_addon_overrides', v_merged_addon_overrides,
      'removed_conflicting_addons', v_removed_conflicting_addons
    ),
    p_ip_address
  );

  RETURN jsonb_build_object(
    'ok', true,
    'archived_variant_id', p_variant_id,
    'migrate_to_variant_id', p_migrate_to_variant_id,
    'migrated_subscriptions', v_migrated_subs,
    'migrated_overrides', v_migrated_sub_overrides + v_migrated_addon_overrides + v_merged_addon_overrides
  );
END;
$$;