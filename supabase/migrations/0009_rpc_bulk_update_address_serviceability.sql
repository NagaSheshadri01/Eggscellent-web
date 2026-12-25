-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Safe Bulk Address Serviceability Update
-- File: supabase/migrations/0009_rpc_bulk_update_address_serviceability.sql
-- Scope: PRD-046, PRD-109, PRD-110, PRD-148
--        Adds RPC #31 public.rpc_bulk_update_address_serviceability
--        (SECURITY INVOKER, SET search_path = ''). Pure UPDATE (never INSERT)
--        so deleted DPDP addresses cannot resurrect, customer text/default/
--        soft-delete edits are never overwritten, and concurrent pin moves
--        are preserved via expected_lat/expected_lng CAS match.
--        Zero geometry calculation runs in PostgreSQL (@turf/* stays in Worker).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_bulk_update_address_serviceability(
  p_updates JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_batch_size INTEGER := 0;
  v_updated_count INTEGER := 0;
BEGIN
  IF p_updates IS NULL OR pg_catalog.jsonb_typeof(p_updates) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_updates must be a JSON array.'
      USING ERRCODE = 'P0001';
  END IF;

  v_batch_size := pg_catalog.jsonb_array_length(p_updates);

  IF v_batch_size = 0 THEN
    RETURN pg_catalog.jsonb_build_object('updated_count', 0);
  END IF;

  IF v_batch_size > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_updates exceeds maximum batch size of 500.'
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_to_recordset(p_updates) AS u(
      id UUID,
      is_serviceable BOOLEAN,
      service_zone_id UUID,
      distance_km NUMERIC,
      expected_lat DOUBLE PRECISION,
      expected_lng DOUBLE PRECISION
    )
    WHERE u.id IS NULL
       OR u.is_serviceable IS NULL
       OR u.distance_km IS NULL
       OR u.distance_km < 0
       OR u.distance_km > 9999.99
       OR u.expected_lat IS NULL
       OR u.expected_lng IS NULL
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid address serviceability update item.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.addresses AS a
  SET
    is_serviceable = u.is_serviceable,
    service_zone_id = u.service_zone_id,
    distance_km = pg_catalog.round(u.distance_km, 2),
    updated_at = v_now
  FROM pg_catalog.jsonb_to_recordset(p_updates) AS u(
    id UUID,
    is_serviceable BOOLEAN,
    service_zone_id UUID,
    distance_km NUMERIC,
    expected_lat DOUBLE PRECISION,
    expected_lng DOUBLE PRECISION
  )
  WHERE a.id = u.id
    AND a.is_deleted = false
    AND pg_catalog.abs(a.lat - u.expected_lat) < 1e-9
    AND pg_catalog.abs(a.lng - u.expected_lng) < 1e-9;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'updated_count', v_updated_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_bulk_update_address_serviceability(JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_bulk_update_address_serviceability(JSONB)
  TO service_role;