-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Repeatable Database Permission Lockdown
-- File: supabase/migrations/lockdown.sql
-- Scope: PRD-148 — 100% RLS ON (zero anon/authenticated policies), complete
--        privilege revocation from PUBLIC/anon/authenticated, global default
--        function execute revoke, explicit service_role grants for SECURITY
--        INVOKER RPCs, and 15s statement_timeout guardrail.
-- Usage: Idempotent; safe to re-run after every migration and every DR restore.
-- ============================================================================

-- 1. Enable RLS on 100% of public tables and drop any stray policies
DO $$
DECLARE
  v_table RECORD;
  v_policy RECORD;
BEGIN
  FOR v_table IN
    SELECT tablename
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename ASC
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;',
      v_table.tablename
    );

    FOR v_policy IN
      SELECT policyname
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = v_table.tablename
    LOOP
      EXECUTE pg_catalog.format(
        'DROP POLICY IF EXISTS %I ON public.%I;',
        v_policy.policyname,
        v_table.tablename
      );
    END LOOP;
  END LOOP;
END
$$;

-- 2. Revoke all privileges on all existing public tables, sequences & functions
--    (covers all 30 tables, grievance_ref_seq & serial sequences, and all 25 rpc_*)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- 3. Global default function execute revoke (strictly WITHOUT IN SCHEMA public
--    so PostgreSQL's global PUBLIC execute grant on newly created functions is stripped)
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Matching schema-level default revokes for future public objects
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- 4. Explicit service_role grants (required for SECURITY INVOKER public.rpc_*)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON FUNCTIONS TO service_role;

-- 5. Execution timeout guardrail for service_role
ALTER ROLE service_role SET statement_timeout = '15s';