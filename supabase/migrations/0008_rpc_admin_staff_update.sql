-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Atomic Staff Update & 0-Second Revocation
-- File: supabase/migrations/0008_rpc_admin_staff_update.sql
-- Scope: PRD-010, PRD-011, PRD-047, PRD-148, PRD-158, PRD-167 #22
--        Adds RPC #30 public.rpc_admin_update_staff (SECURITY INVOKER,
--        SET search_path = '') to enforce sole-SUPER_ADMIN protection and
--        0-second user_sessions + pin_gate_challenges revocation atomically.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_admin_update_staff(
  p_actor_user_id UUID,
  p_target_user_id UUID,
  p_full_name TEXT DEFAULT NULL,
  p_role public.user_role_enum DEFAULT NULL,
  p_pin_encrypted TEXT DEFAULT NULL,
  p_is_active BOOLEAN DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_actor RECORD;
  v_target public.users%ROWTYPE;
  v_updated public.users%ROWTYPE;
  v_new_full_name TEXT;
  v_new_role public.user_role_enum;
  v_new_active BOOLEAN;
  v_other_super_admins INTEGER := 0;
  v_should_revoke BOOLEAN := false;
  v_revoked_sessions INTEGER := 0;
  v_revoked_challenges INTEGER := 0;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_full_name IS NULL
     AND p_role IS NULL
     AND p_pin_encrypted IS NULL
     AND p_is_active IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At least one staff field must be provided.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Serialize all staff role/status mutations globally to eliminate AB-BA deadlocks
  -- when two SUPER_ADMINs concurrently attempt to demote/deactivate each other.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('admin_staff_mutation')
  );

  -- Verify active SUPER_ADMIN actor
  SELECT id, role, is_active, anonymized_at
  INTO v_actor
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR v_actor.role <> 'SUPER_ADMIN'::public.user_role_enum
     OR v_actor.is_active = false
     OR v_actor.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Only an active SUPER_ADMIN can update staff accounts.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Lock target row FOR UPDATE to serialize against rpc_claim_pin_attempt / rpc_complete_pin_login
  SELECT *
  INTO v_target
  FROM public.users
  WHERE id = p_target_user_id
    AND anonymized_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Staff account not found.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target.role = 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Use the customer COD block control for customer accounts.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_role IS NOT NULL AND p_role = 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Staff accounts cannot be assigned the CUSTOMER role.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_full_name IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_full_name)) < 2 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Full name must be at least 2 characters.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_pin_encrypted IS NOT NULL
     AND (pg_catalog.left(p_pin_encrypted, 3) <> 'v1:' OR pg_catalog.length(p_pin_encrypted) < 20) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid encrypted PIN payload.'
      USING ERRCODE = 'P0001';
  END IF;

  v_new_full_name := CASE
    WHEN p_full_name IS NOT NULL THEN pg_catalog.btrim(p_full_name)
    ELSE v_target.full_name
  END;
  v_new_role := COALESCE(p_role, v_target.role);
  v_new_active := COALESCE(p_is_active, v_target.is_active);

  -- PRD-010: Self-lockout protection
  IF p_actor_user_id = p_target_user_id
     AND (v_new_active = false OR v_new_role <> 'SUPER_ADMIN'::public.user_role_enum) THEN
    RAISE EXCEPTION 'SELF_LOCKOUT_FORBIDDEN: You cannot deactivate or demote your own Super Admin account.'
      USING ERRCODE = 'P0001';
  END IF;

  -- PRD-010 / PRD-167 #22: Atomic sole-SUPER_ADMIN protection under advisory lock
  IF v_target.role = 'SUPER_ADMIN'::public.user_role_enum
     AND v_target.is_active = true
     AND (v_new_active = false OR v_new_role <> 'SUPER_ADMIN'::public.user_role_enum) THEN
    SELECT COUNT(*)
    INTO v_other_super_admins
    FROM public.users
    WHERE role = 'SUPER_ADMIN'::public.user_role_enum
      AND is_active = true
      AND anonymized_at IS NULL
      AND id <> p_target_user_id;

    IF v_other_super_admins = 0 THEN
      RAISE EXCEPTION 'SOLE_SUPER_ADMIN_REQUIRED: Cannot deactivate or demote the last active Super Admin.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.users
  SET
    full_name = v_new_full_name,
    role = v_new_role,
    is_active = v_new_active,
    pin_encrypted = CASE
      WHEN p_pin_encrypted IS NOT NULL THEN p_pin_encrypted
      ELSE pin_encrypted
    END,
    pin_failed_attempts = CASE
      WHEN p_pin_encrypted IS NOT NULL THEN 0
      ELSE pin_failed_attempts
    END,
    pin_locked_until = CASE
      WHEN p_pin_encrypted IS NOT NULL THEN NULL
      ELSE pin_locked_until
    END,
    updated_at = v_now
  WHERE id = p_target_user_id
  RETURNING * INTO v_updated;

  -- PRD-011 / PRD-158: Atomic 0-second revocation of active sessions and unconsumed PIN challenges
  v_should_revoke := (p_pin_encrypted IS NOT NULL)
    OR (v_new_role <> v_target.role)
    OR (v_new_active = false);

  IF v_should_revoke THEN
    UPDATE public.user_sessions
    SET revoked_at = v_now
    WHERE user_id = p_target_user_id
      AND revoked_at IS NULL;
    GET DIAGNOSTICS v_revoked_sessions = ROW_COUNT;

    UPDATE public.pin_gate_challenges
    SET consumed_at = v_now
    WHERE user_id = p_target_user_id
      AND consumed_at IS NULL;
    GET DIAGNOSTICS v_revoked_challenges = ROW_COUNT;
  END IF;

  IF p_full_name IS NOT NULL THEN
    v_changed_fields := pg_catalog.array_append(v_changed_fields, 'full_name');
  END IF;
  IF p_role IS NOT NULL THEN
    v_changed_fields := pg_catalog.array_append(v_changed_fields, 'role');
  END IF;
  IF p_pin_encrypted IS NOT NULL THEN
    v_changed_fields := pg_catalog.array_append(v_changed_fields, 'pin');
  END IF;
  IF p_is_active IS NOT NULL THEN
    v_changed_fields := pg_catalog.array_append(v_changed_fields, 'is_active');
  END IF;

  INSERT INTO public.security_audit_logs (
    actor_user_id,
    actor_role,
    action,
    target_type,
    target_id,
    metadata_json,
    ip_address
  ) VALUES (
    p_actor_user_id,
    'SUPER_ADMIN',
    'STAFF_ACCOUNT_UPDATED',
    'user',
    p_target_user_id::text,
    pg_catalog.jsonb_build_object(
      'changed_fields', pg_catalog.array_to_string(v_changed_fields, ','),
      'previous_role', v_target.role::text,
      'new_role', v_updated.role::text,
      'is_active', CASE WHEN v_updated.is_active THEN 1 ELSE 0 END,
      'sessions_revoked', CASE WHEN v_should_revoke THEN 1 ELSE 0 END,
      'revoked_sessions_count', v_revoked_sessions,
      'revoked_challenges_count', v_revoked_challenges
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'staff', pg_catalog.jsonb_build_object(
      'id', v_updated.id,
      'phone', v_updated.phone,
      'full_name', v_updated.full_name,
      'role', v_updated.role::text,
      'is_active', v_updated.is_active,
      'cod_blocked', v_updated.cod_blocked,
      'pin_failed_attempts', v_updated.pin_failed_attempts,
      'pin_locked_until', v_updated.pin_locked_until,
      'deletion_requested_at', v_updated.deletion_requested_at,
      'anonymized_at', v_updated.anonymized_at,
      'last_active_at', v_updated.last_active_at,
      'created_at', v_updated.created_at,
      'updated_at', v_updated.updated_at
    ),
    'sessions_revoked', v_should_revoke,
    'revoked_sessions_count', v_revoked_sessions,
    'revoked_challenges_count', v_revoked_challenges
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_update_staff(
  UUID, UUID, TEXT, public.user_role_enum, TEXT, BOOLEAN, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_admin_update_staff(
  UUID, UUID, TEXT, public.user_role_enum, TEXT, BOOLEAN, TEXT
) TO service_role;