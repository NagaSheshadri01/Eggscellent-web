-- ============================================================================
-- EGGSCELLENT (eggscellent-web) — Phase 1 Ops, Delivery & DPDP RPCs
-- File: supabase/migrations/0005_rpc_ops_delivery_and_dpdp.sql
-- Scope: RPCs #12 (rpc_complete_order_delivery),
--        #13 (rpc_settle_shift_cod),
--        #14 (rpc_admin_mark_order_oos),
--        #15 (rpc_admin_cancel_order),
--        #16 (rpc_admin_create_manual_order),
--        #17 (rpc_resolve_dispute),
--        #19 (rpc_approve_account_deletion),
--        #21 (rpc_assign_or_reassign_orders),
--        #22 (rpc_fail_order_delivery)
-- Security: Strictly SECURITY INVOKER + SET search_path = '' (service_role only)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC #12: public.rpc_complete_order_delivery
-- Locks orders FOR UPDATE, verifies live assigned_partner_id and DB
-- pod_storage_path IS NOT NULL, settles wallet escrow (SETTLE_DEBIT) or marks
-- PAID_COD, atomically upserts invoice_counters (EG/{FY}/{NNNNN} with April 1
-- IST FY rollover), and stamps latest store_legal_profile_id + delivered_at
-- (PRD-052, PRD-070, PRD-102, PRD-108, PRD-147 #2/#3, PRD-166 #9).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_order_delivery(
  p_partner_id UUID,
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_partner_role public.user_role_enum;
  v_partner_active BOOLEAN;
  v_partner_anon TIMESTAMPTZ;
  v_order public.orders%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_new_locked BIGINT;
  v_new_payment_status public.payment_status_enum;
  v_new_locked_amount BIGINT;
  v_legal_profile_id SMALLINT;
  v_delivered_at TIMESTAMPTZ;
  v_ist_now TIMESTAMP;
  v_ist_year INT;
  v_ist_month INT;
  v_fy_start INT;
  v_fy_end INT;
  v_fy_code TEXT;
  v_seq_num INT;
  v_invoice_number TEXT;
BEGIN
  IF p_partner_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: partner_id and order_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  -- 1. Verify active DELIVERY_PARTNER
  SELECT role, is_active, anonymized_at
  INTO v_partner_role, v_partner_active, v_partner_anon
  FROM public.users
  WHERE id = p_partner_id;

  IF NOT FOUND
     OR NOT v_partner_active
     OR v_partner_anon IS NOT NULL
     OR v_partner_role <> 'DELIVERY_PARTNER'::public.user_role_enum THEN
    RAISE EXCEPTION 'ASSIGNMENT_REVOKED: Delivery partner account is inactive or unauthorized'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock orders FOR UPDATE (serializes against Force Reassign & OOS)
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Order not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Live assignment ownership check
  IF v_order.assigned_partner_id IS DISTINCT FROM p_partner_id THEN
    RAISE EXCEPTION 'ASSIGNMENT_REVOKED: Order is no longer assigned to this delivery partner'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Idempotent replay if already DELIVERED by this partner
  IF v_order.status = 'DELIVERED'::public.order_status_enum THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', 'DELIVERED',
      'payment_status', v_order.payment_status::text,
      'invoice_number', v_order.invoice_number,
      'store_legal_profile_id', v_order.store_legal_profile_id,
      'delivered_at', v_order.delivered_at
    );
  END IF;

  IF v_order.status <> 'OUT_FOR_DELIVERY'::public.order_status_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Order must be OUT_FOR_DELIVERY before completing delivery'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Verify server-recorded Photo POD path exists strictly in DB (PRD-108)
  IF v_order.pod_storage_path IS NULL
     OR pg_catalog.length(pg_catalog.btrim(v_order.pod_storage_path)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Photo POD must be uploaded before completing delivery'
      USING ERRCODE = 'P0001';
  END IF;

  -- 6. Settle payment mode
  v_new_payment_status := v_order.payment_status;
  v_new_locked_amount := v_order.locked_amount_paise;

  IF v_order.payment_mode = 'WALLET'::public.payment_mode_enum THEN
    IF v_order.locked_amount_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      IF NOT FOUND OR v_wallet.locked_balance_paise < v_order.locked_amount_paise THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Insufficient locked escrow balance to settle order'
          USING ERRCODE = 'P0001';
      END IF;

      v_new_locked := v_wallet.locked_balance_paise - v_order.locked_amount_paise;

      UPDATE public.wallets
      SET locked_balance_paise = v_new_locked,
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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'SETTLE_DEBIT'::public.wallet_txn_enum,
        v_order.locked_amount_paise,
        v_wallet.available_balance_paise,
        v_new_locked,
        'Escrow settlement on delivery for order ' || v_order.order_number,
        p_partner_id,
        'ORDER_SETTLE_' || v_order.id::text
      );
    END IF;

    v_new_locked_amount := 0;
    v_new_payment_status := 'PAID'::public.payment_status_enum;

  ELSIF v_order.payment_mode = 'COD'::public.payment_mode_enum THEN
    v_new_payment_status := 'PAID_COD'::public.payment_status_enum;
  END IF;

  -- 7. Resolve latest append-only store_legal_profiles row
  SELECT id
  INTO v_legal_profile_id
  FROM public.store_legal_profiles
  ORDER BY effective_from DESC, id DESC
  LIMIT 1;

  IF v_legal_profile_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: No store_legal_profiles record configured'
      USING ERRCODE = 'P0001';
  END IF;

  -- 8. Atomic sequential invoice number upsert (final step per PRD-147 #3 & PRD-166 #9)
  v_delivered_at := NOW();
  v_ist_now := v_delivered_at AT TIME ZONE 'Asia/Kolkata';
  v_ist_year := EXTRACT(YEAR FROM v_ist_now)::INT;
  v_ist_month := EXTRACT(MONTH FROM v_ist_now)::INT;

  IF v_ist_month >= 4 THEN
    v_fy_start := v_ist_year % 100;
    v_fy_end := (v_ist_year + 1) % 100;
  ELSE
    v_fy_start := (v_ist_year - 1) % 100;
    v_fy_end := v_ist_year % 100;
  END IF;

  v_fy_code := pg_catalog.lpad(v_fy_start::text, 2, '0')
    || pg_catalog.lpad(v_fy_end::text, 2, '0');

  INSERT INTO public.invoice_counters (fy_code, last_number, updated_at)
  VALUES (v_fy_code, 1, NOW())
  ON CONFLICT (fy_code) DO UPDATE
    SET last_number = public.invoice_counters.last_number + 1,
        updated_at = NOW()
  RETURNING last_number INTO v_seq_num;

  v_invoice_number := 'EG/' || v_fy_code || '/' || pg_catalog.lpad(v_seq_num::text, 5, '0');

  -- 9. Commit terminal DELIVERED state
  UPDATE public.orders
  SET status = 'DELIVERED'::public.order_status_enum,
      payment_status = v_new_payment_status,
      locked_amount_paise = v_new_locked_amount,
      invoice_number = v_invoice_number,
      store_legal_profile_id = v_legal_profile_id,
      delivered_at = v_delivered_at,
      version = version + 1,
      updated_at = NOW()
  WHERE id = v_order.id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'DELIVERED',
    'payment_status', v_new_payment_status::text,
    'invoice_number', v_invoice_number,
    'store_legal_profile_id', v_legal_profile_id,
    'delivered_at', v_delivered_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #13: public.rpc_settle_shift_cod
-- Multi-wave per-shift Hub COD settlement (PRD-054, PRD-107, PRD-167 #13).
-- Hard-blocks with OPEN_SHIFT_ORDERS while any order in (partner, date, slot)
-- is ASSIGNED or OUT_FOR_DELIVERY; sums unsettled DELIVERED COD orders,
-- inserts shift_cod_settlements, and stamps orders.cod_settlement_id.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_settle_shift_cod(
  p_actor_user_id UUID,
  p_partner_id UUID,
  p_shift_date DATE,
  p_slot_id UUID,
  p_collected_cod_paise BIGINT,
  p_shortfall_note TEXT DEFAULT NULL,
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
  v_open_shift_count INT;
  v_calculated_cod_paise BIGINT := 0;
  v_settled_order_count INT := 0;
  v_settlement_status TEXT;
  v_clean_note TEXT;
  v_settlement_id UUID;
BEGIN
  -- 1. Authorize OPERATIONS_STAFF or SUPER_ADMIN
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role NOT IN (
       'OPERATIONS_STAFF'::public.user_role_enum,
       'SUPER_ADMIN'::public.user_role_enum
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active OPERATIONS_STAFF or SUPER_ADMIN can settle shift COD'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_partner_id IS NULL OR p_shift_date IS NULL OR p_slot_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: partner_id, shift_date, and slot_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_collected_cod_paise IS NULL OR p_collected_cod_paise < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: collected_cod_paise must be >= 0'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock all orders in this (partner, date, slot) deterministically
  PERFORM 1
  FROM public.orders
  WHERE assigned_partner_id = p_partner_id
    AND delivery_date = p_shift_date
    AND slot_id = p_slot_id
  ORDER BY id ASC
  FOR UPDATE;

  -- 3. Reject 409 OPEN_SHIFT_ORDERS if any order is still ASSIGNED or OUT_FOR_DELIVERY
  SELECT COUNT(*)
  INTO v_open_shift_count
  FROM public.orders
  WHERE assigned_partner_id = p_partner_id
    AND delivery_date = p_shift_date
    AND slot_id = p_slot_id
    AND status IN (
      'ASSIGNED'::public.order_status_enum,
      'OUT_FOR_DELIVERY'::public.order_status_enum
    );

  IF v_open_shift_count > 0 THEN
    RAISE EXCEPTION 'OPEN_SHIFT_ORDERS: % open order(s) remain ASSIGNED or OUT_FOR_DELIVERY in this shift',
      v_open_shift_count
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Sum unsettled DELIVERED COD orders
  SELECT
    COALESCE(SUM(total_amount_paise), 0),
    COUNT(*)
  INTO v_calculated_cod_paise, v_settled_order_count
  FROM public.orders
  WHERE assigned_partner_id = p_partner_id
    AND delivery_date = p_shift_date
    AND slot_id = p_slot_id
    AND payment_mode = 'COD'::public.payment_mode_enum
    AND status = 'DELIVERED'::public.order_status_enum
    AND cod_settlement_id IS NULL;

  IF v_settled_order_count = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: No unsettled DELIVERED COD orders found for this shift'
      USING ERRCODE = 'P0001';
  END IF;

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_shortfall_note, '')), '');

  IF p_collected_cod_paise = v_calculated_cod_paise THEN
    v_settlement_status := 'RECONCILED';
  ELSE
    v_settlement_status := 'SHORTFALL';
    IF v_clean_note IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: shortfall_note is required when collected cash differs from calculated COD'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- 5. Insert multi-wave settlement row and stamp settled orders
  INSERT INTO public.shift_cod_settlements (
    partner_id,
    shift_date,
    slot_id,
    calculated_cod_paise,
    collected_cod_paise,
    status,
    shortfall_note,
    settled_by
  )
  VALUES (
    p_partner_id,
    p_shift_date,
    p_slot_id,
    v_calculated_cod_paise,
    p_collected_cod_paise,
    v_settlement_status,
    v_clean_note,
    p_actor_user_id
  )
  RETURNING id INTO v_settlement_id;

  UPDATE public.orders
  SET cod_settlement_id = v_settlement_id,
      version = version + 1,
      updated_at = NOW()
  WHERE assigned_partner_id = p_partner_id
    AND delivery_date = p_shift_date
    AND slot_id = p_slot_id
    AND payment_mode = 'COD'::public.payment_mode_enum
    AND status = 'DELIVERED'::public.order_status_enum
    AND cod_settlement_id IS NULL;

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
    'SHIFT_COD_SETTLED',
    'shift_cod_settlement',
    v_settlement_id::text,
    pg_catalog.jsonb_build_object(
      'partner_id', p_partner_id,
      'shift_date', p_shift_date,
      'slot_id', p_slot_id,
      'calculated_cod_paise', v_calculated_cod_paise,
      'collected_cod_paise', p_collected_cod_paise,
      'status', v_settlement_status,
      'settled_order_count', v_settled_order_count,
      'shortfall_note', v_clean_note
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'settlement_id', v_settlement_id,
    'partner_id', p_partner_id,
    'shift_date', p_shift_date,
    'slot_id', p_slot_id,
    'calculated_cod_paise', v_calculated_cod_paise,
    'collected_cod_paise', p_collected_cod_paise,
    'status', v_settlement_status,
    'settled_order_count', v_settled_order_count
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #14: public.rpc_admin_mark_order_oos
-- SUPER_ADMIN-only Partial / Total Out-of-Stock refund handler (PRD-042,
-- PRD-096, PRD-167 #11). Never restores one_time_stock_count; preserves MOV
-- waiver on Partial OOS; auto-promotes to Total OOS (CANCELLED, zeroing all
-- item/order totals) when net remaining qty hits 0; branches across all 4
-- payment modes while skipping 0-paise wallet ledger inserts.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_mark_order_oos(
  p_actor_user_id UUID,
  p_order_id UUID,
  p_oos_items JSONB,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_ip_address TEXT DEFAULT NULL,
  p_expected_version INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_role public.user_role_enum;
  v_actor_active BOOLEAN;
  v_order public.orders%ROWTYPE;
  v_user_phone TEXT;
  v_existing_audit JSONB;
  v_item_count INT;
  v_distinct_count INT;
  v_rec RECORD;
  v_oi public.order_items%ROWTYPE;
  v_new_oos_qty SMALLINT;
  v_rem_qty SMALLINT;
  v_line_total BIGINT;
  v_line_exempt BIGINT;
  v_line_taxable BIGINT;
  v_line_tax_total BIGINT;
  v_line_cgst BIGINT;
  v_line_sgst BIGINT;
  v_total_remaining_qty BIGINT := 0;
  v_new_subtotal BIGINT := 0;
  v_new_items_exempt BIGINT := 0;
  v_new_items_taxable BIGINT := 0;
  v_new_items_cgst BIGINT := 0;
  v_new_items_sgst BIGINT := 0;
  v_is_total_oos BOOLEAN := false;
  v_new_delivery_fee BIGINT;
  v_new_exempt_total BIGINT;
  v_new_total_amount BIGINT;
  v_refund_paise BIGINT := 0;
  v_new_status public.order_status_enum;
  v_new_payment_status public.payment_status_enum;
  v_new_locked_amount BIGINT;
  v_wallet public.wallets%ROWTYPE;
  v_release_paise BIGINT := 0;
  v_new_available BIGINT;
  v_new_locked BIGINT;
BEGIN
  -- 1. Strict SUPER_ADMIN authorization
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can process OOS refunds'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: order_id is required'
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

  IF p_oos_items IS NULL OR pg_catalog.jsonb_typeof(p_oos_items) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_oos_items must be a non-empty JSON array'
      USING ERRCODE = 'P0001';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_oos_items);
  IF v_item_count < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_oos_items must contain at least one item'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(DISTINCT (elem->>'variant_id')::UUID)
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_oos_items) AS elem;

  IF v_distinct_count <> v_item_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate variant_id entries in p_oos_items'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock order row FOR UPDATE
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Order not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Idempotent replay check (works across all 4 payment modes including COD)
  SELECT metadata_json
  INTO v_existing_audit
  FROM public.security_audit_logs
  WHERE action IN ('ORDER_PARTIAL_OOS', 'ORDER_TOTAL_OOS')
    AND target_type = 'order'
    AND target_id = p_order_id::text
    AND metadata_json->>'idempotency_key' = p_idempotency_key
  ORDER BY id DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', v_order.status::text,
      'payment_status', v_order.payment_status::text,
      'is_total_oos', (v_order.status = 'CANCELLED'::public.order_status_enum),
      'refund_paise', COALESCE((v_existing_audit->>'refund_paise')::BIGINT, 0),
      'total_amount_paise', v_order.total_amount_paise
    );
  END IF;

  IF p_expected_version IS NOT NULL AND v_order.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_ORDER_VERSION: Order version mismatch; refresh and retry'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Guard pre-DELIVERED status
  IF v_order.status = 'DELIVERED'::public.order_status_enum THEN
    RAISE EXCEPTION 'ALREADY_DELIVERED: Cannot mark OOS on an already delivered order'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.status NOT IN (
    'CONFIRMED'::public.order_status_enum,
    'ASSIGNED'::public.order_status_enum,
    'OUT_FOR_DELIVERY'::public.order_status_enum
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Order status % does not allow OOS mutation', v_order.status::text
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Lock all order_items deterministically and apply OOS item deltas
  PERFORM 1
  FROM public.order_items
  WHERE order_id = v_order.id
  ORDER BY id ASC
  FOR UPDATE;

  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'oos_qty')::SMALLINT AS oos_qty
    FROM pg_catalog.jsonb_array_elements(p_oos_items) AS elem
    ORDER BY (elem->>'variant_id')::UUID ASC
  LOOP
    IF v_rec.variant_id IS NULL OR v_rec.oos_qty IS NULL OR v_rec.oos_qty < 1 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each OOS entry requires variant_id and oos_qty >= 1'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_oi
    FROM public.order_items
    WHERE order_id = v_order.id
      AND variant_id = v_rec.variant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Variant % is not part of order %', v_rec.variant_id, v_order.id
        USING ERRCODE = 'P0001';
    END IF;

    v_new_oos_qty := v_oi.oos_refunded_qty + v_rec.oos_qty;
    IF v_new_oos_qty > v_oi.quantity THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: OOS quantity exceeds remaining order item quantity for variant %',
        v_rec.variant_id
        USING ERRCODE = 'P0001';
    END IF;

    v_rem_qty := v_oi.quantity - v_new_oos_qty;
    v_line_total := v_rem_qty * v_oi.unit_price_paise;

    IF v_oi.gst_rate_bps_snapshot = 0 THEN
      v_line_exempt := v_line_total;
      v_line_taxable := 0;
      v_line_cgst := 0;
      v_line_sgst := 0;
    ELSE
      v_line_exempt := 0;
      v_line_taxable := pg_catalog.round(
        (v_line_total::NUMERIC * 10000::NUMERIC) / (10000 + v_oi.gst_rate_bps_snapshot)::NUMERIC
      )::BIGINT;
      v_line_tax_total := v_line_total - v_line_taxable;
      v_line_cgst := v_line_tax_total / 2;
      v_line_sgst := v_line_tax_total - v_line_cgst;
    END IF;

    UPDATE public.order_items
    SET oos_refunded_qty = v_new_oos_qty,
        exempt_amount_paise = v_line_exempt,
        taxable_amount_paise = v_line_taxable,
        cgst_amount_paise = v_line_cgst,
        sgst_amount_paise = v_line_sgst,
        line_total_paise = v_line_total
    WHERE id = v_oi.id;
  END LOOP;

  -- 6. Recompute aggregate net remaining quantities & tax buckets
  SELECT
    COALESCE(SUM(quantity - oos_refunded_qty), 0),
    COALESCE(SUM(line_total_paise), 0),
    COALESCE(SUM(exempt_amount_paise), 0),
    COALESCE(SUM(taxable_amount_paise), 0),
    COALESCE(SUM(cgst_amount_paise), 0),
    COALESCE(SUM(sgst_amount_paise), 0)
  INTO
    v_total_remaining_qty,
    v_new_subtotal,
    v_new_items_exempt,
    v_new_items_taxable,
    v_new_items_cgst,
    v_new_items_sgst
  FROM public.order_items
  WHERE order_id = v_order.id;

  -- 7. Partial vs. Total OOS (auto-promotion when net remaining qty hits 0)
  IF v_total_remaining_qty = 0 THEN
    v_is_total_oos := true;
    v_refund_paise := v_order.total_amount_paise;
    v_new_subtotal := 0;
    v_new_delivery_fee := 0;
    v_new_exempt_total := 0;
    v_new_items_taxable := 0;
    v_new_items_cgst := 0;
    v_new_items_sgst := 0;
    v_new_total_amount := 0;
    v_new_status := 'CANCELLED'::public.order_status_enum;
  ELSE
    v_is_total_oos := false;
    -- Preserve original delivery_fee_paise (never retroactively add delivery fee)
    v_new_delivery_fee := v_order.delivery_fee_paise;
    v_new_total_amount := v_new_subtotal + v_new_delivery_fee;
    v_new_exempt_total := v_new_items_exempt + v_new_delivery_fee;
    v_refund_paise := v_order.total_amount_paise - v_new_total_amount;
    v_new_status := v_order.status;
  END IF;

  -- 8. Four-mode payment refund branching (PRD-096; skip 0-paise ledger rows)
  v_new_locked_amount := v_order.locked_amount_paise;
  v_new_payment_status := v_order.payment_status;

  IF v_order.payment_mode = 'WALLET'::public.payment_mode_enum THEN
    v_release_paise := CASE
      WHEN v_is_total_oos THEN v_order.locked_amount_paise
      ELSE LEAST(v_order.locked_amount_paise, v_refund_paise)
    END;

    IF v_release_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      IF NOT FOUND OR v_wallet.locked_balance_paise < v_release_paise THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Insufficient locked wallet balance for OOS release'
          USING ERRCODE = 'P0001';
      END IF;

      v_new_available := v_wallet.available_balance_paise + v_release_paise;
      v_new_locked := v_wallet.locked_balance_paise - v_release_paise;

      UPDATE public.wallets
      SET available_balance_paise = v_new_available,
          locked_balance_paise = v_new_locked,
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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'RELEASE'::public.wallet_txn_enum,
        v_release_paise,
        v_new_available,
        v_new_locked,
        CASE WHEN v_is_total_oos THEN 'Total OOS release: ' ELSE 'Partial OOS release: ' END
          || pg_catalog.btrim(p_reason),
        p_actor_user_id,
        'OOS_REL_' || p_idempotency_key
      );
    END IF;

    v_new_locked_amount := CASE
      WHEN v_is_total_oos THEN 0
      ELSE GREATEST(0, v_order.locked_amount_paise - v_release_paise)
    END;
    v_new_payment_status := CASE
      WHEN v_is_total_oos THEN 'REFUNDED'::public.payment_status_enum
      ELSE 'LOCKED'::public.payment_status_enum
    END;

  ELSIF v_order.payment_mode IN (
    'ONLINE_PG'::public.payment_mode_enum,
    'PAID_OFFLINE'::public.payment_mode_enum
  ) THEN
    IF v_refund_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      v_new_available := v_wallet.available_balance_paise + v_refund_paise;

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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'REFUND_CREDIT'::public.wallet_txn_enum,
        v_refund_paise,
        v_new_available,
        v_wallet.locked_balance_paise,
        CASE WHEN v_is_total_oos THEN 'Total OOS refund: ' ELSE 'Partial OOS refund: ' END
          || pg_catalog.btrim(p_reason),
        p_actor_user_id,
        'OOS_REF_' || p_idempotency_key
      );
    END IF;

    v_new_locked_amount := 0;
    v_new_payment_status := CASE
      WHEN v_is_total_oos THEN 'REFUNDED'::public.payment_status_enum
      ELSE 'PARTIALLY_REFUNDED'::public.payment_status_enum
    END;

  ELSE
    -- COD: reduce payable total only (₹0 wallet credit)
    v_new_locked_amount := 0;
    v_new_payment_status := CASE
      WHEN v_is_total_oos THEN 'FAILED'::public.payment_status_enum
      ELSE 'PENDING_COD'::public.payment_status_enum
    END;
  END IF;

  -- 9. Update order totals & status (never modifies one_time_stock_count)
  UPDATE public.orders
  SET status = v_new_status,
      payment_status = v_new_payment_status,
      subtotal_paise = v_new_subtotal,
      delivery_fee_paise = v_new_delivery_fee,
      exempt_total_paise = v_new_exempt_total,
      taxable_total_paise = v_new_items_taxable,
      cgst_total_paise = v_new_items_cgst,
      sgst_total_paise = v_new_items_sgst,
      total_amount_paise = v_new_total_amount,
      locked_amount_paise = v_new_locked_amount,
      failure_reason = CASE
        WHEN v_is_total_oos THEN pg_catalog.btrim(p_reason)
        ELSE failure_reason
      END,
      version = version + 1,
      updated_at = NOW()
  WHERE id = v_order.id;

  -- 10. Notify customer (skip WhatsApp outbox on COD per PRD-005 #2)
  INSERT INTO public.user_notifications (user_id, title, body, link_url)
  VALUES (
    v_order.user_id,
    CASE WHEN v_is_total_oos THEN 'Order Cancelled — Out of Stock' ELSE 'Order Updated — Partial Out of Stock' END,
    'Order ' || v_order.order_number || ' was adjusted due to item stock unavailability. '
      || CASE
           WHEN v_order.payment_mode = 'COD'::public.payment_mode_enum THEN 'Your payable COD amount has been updated.'
           ELSE 'Any applicable refund has been credited back to your Eggscellent Wallet.'
         END,
    '/orders'
  );

  IF v_order.payment_mode <> 'COD'::public.payment_mode_enum THEN
    SELECT phone
    INTO v_user_phone
    FROM public.users
    WHERE id = v_order.user_id
      AND anonymized_at IS NULL;

    IF v_user_phone IS NOT NULL THEN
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
        v_user_phone,
        'TRANSACTIONAL',
        CASE WHEN v_is_total_oos THEN 'order_total_oos_refund' ELSE 'order_partial_oos_refund' END,
        pg_catalog.jsonb_build_object(
          'order_number', v_order.order_number,
          'refund_paise', v_refund_paise,
          'new_total_paise', v_new_total_amount
        ),
        'PENDING',
        'NOTIF_OOS_' || p_idempotency_key
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END IF;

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
    CASE WHEN v_is_total_oos THEN 'ORDER_TOTAL_OOS' ELSE 'ORDER_PARTIAL_OOS' END,
    'order',
    v_order.id::text,
    pg_catalog.jsonb_build_object(
      'order_number', v_order.order_number,
      'payment_mode', v_order.payment_mode::text,
      'is_total_oos', v_is_total_oos,
      'refund_paise', v_refund_paise,
      'new_total_amount_paise', v_new_total_amount,
      'oos_items', p_oos_items,
      'reason', pg_catalog.btrim(p_reason),
      'idempotency_key', p_idempotency_key
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_new_status::text,
    'payment_status', v_new_payment_status::text,
    'is_total_oos', v_is_total_oos,
    'refund_paise', v_refund_paise,
    'total_amount_paise', v_new_total_amount
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #15: public.rpc_admin_cancel_order
-- SUPER_ADMIN-only pre-dispatch order cancellation (CONFIRMED/ASSIGNED only).
-- Executes 4-mode refund (skipping 0-paise ledger rows), optional single-guard
-- One-Time stock restore, mandatory reason, and audit logging (PRD-042, PRD-096).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_cancel_order(
  p_actor_user_id UUID,
  p_order_id UUID,
  p_reason TEXT,
  p_restore_stock BOOLEAN DEFAULT false,
  p_idempotency_key TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_expected_version INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_role public.user_role_enum;
  v_actor_active BOOLEAN;
  v_order public.orders%ROWTYPE;
  v_existing_audit JSONB;
  v_idem_key TEXT;
  v_stock_restored BOOLEAN := false;
  v_new_stock_restored_at TIMESTAMPTZ;
  v_refund_paise BIGINT := 0;
  v_new_payment_status public.payment_status_enum;
  v_wallet public.wallets%ROWTYPE;
  v_new_available BIGINT;
  v_new_locked BIGINT;
BEGIN
  -- 1. Strict SUPER_ADMIN authorization
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can cancel orders'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: order_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: A non-empty cancellation reason is required'
      USING ERRCODE = 'P0001';
  END IF;

  v_idem_key := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), ''),
    'ADMIN_CANCEL_' || p_order_id::text
  );

  -- 2. Lock orders FOR UPDATE
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Order not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Idempotent replay check
  SELECT metadata_json
  INTO v_existing_audit
  FROM public.security_audit_logs
  WHERE action = 'ORDER_ADMIN_CANCELLED'
    AND target_type = 'order'
    AND target_id = p_order_id::text
    AND metadata_json->>'idempotency_key' = v_idem_key
  ORDER BY id DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', v_order.status::text,
      'payment_status', v_order.payment_status::text,
      'refund_paise', COALESCE((v_existing_audit->>'refund_paise')::BIGINT, 0),
      'stock_restored', COALESCE((v_existing_audit->>'stock_restored')::BOOLEAN, false)
    );
  END IF;

  IF p_expected_version IS NOT NULL AND v_order.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_ORDER_VERSION: Order version mismatch; refresh and retry'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Guard CONFIRMED / ASSIGNED status only
  IF v_order.status = 'DELIVERED'::public.order_status_enum THEN
    RAISE EXCEPTION 'ALREADY_DELIVERED: Cannot cancel an already delivered order'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.status NOT IN (
    'CONFIRMED'::public.order_status_enum,
    'ASSIGNED'::public.order_status_enum
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Pre-dispatch cancellation is allowed only in CONFIRMED or ASSIGNED status'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Optional single-guard One-Time stock restore
  v_new_stock_restored_at := v_order.stock_restored_at;

  IF COALESCE(p_restore_stock, false)
     AND v_order.stock_deducted_at IS NOT NULL
     AND v_order.stock_restored_at IS NULL THEN
    PERFORM 1
    FROM public.product_variants AS pv
    JOIN public.order_items AS oi ON oi.variant_id = pv.id
    WHERE oi.order_id = v_order.id
      AND pv.one_time_stock_count IS NOT NULL
    ORDER BY pv.id ASC
    FOR UPDATE;

    UPDATE public.product_variants AS pv
    SET one_time_stock_count = pv.one_time_stock_count + (oi.quantity - oi.oos_refunded_qty),
        updated_at = NOW()
    FROM public.order_items AS oi
    WHERE oi.order_id = v_order.id
      AND oi.variant_id = pv.id
      AND pv.one_time_stock_count IS NOT NULL
      AND (oi.quantity - oi.oos_refunded_qty) > 0;

    v_new_stock_restored_at := NOW();
    v_stock_restored := true;
  END IF;

  -- 6. Four-mode payment cancellation refund (PRD-096; skip 0-paise rows)
  IF v_order.payment_mode = 'WALLET'::public.payment_mode_enum THEN
    v_refund_paise := v_order.locked_amount_paise;

    IF v_refund_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      IF NOT FOUND OR v_wallet.locked_balance_paise < v_refund_paise THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Insufficient locked wallet balance for cancel release'
          USING ERRCODE = 'P0001';
      END IF;

      v_new_available := v_wallet.available_balance_paise + v_refund_paise;
      v_new_locked := v_wallet.locked_balance_paise - v_refund_paise;

      UPDATE public.wallets
      SET available_balance_paise = v_new_available,
          locked_balance_paise = v_new_locked,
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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'RELEASE'::public.wallet_txn_enum,
        v_refund_paise,
        v_new_available,
        v_new_locked,
        'Pre-dispatch cancel release: ' || pg_catalog.btrim(p_reason),
        p_actor_user_id,
        'CANCEL_REL_' || v_idem_key
      );
    END IF;

    v_new_payment_status := 'REFUNDED'::public.payment_status_enum;

  ELSIF v_order.payment_mode IN (
    'ONLINE_PG'::public.payment_mode_enum,
    'PAID_OFFLINE'::public.payment_mode_enum
  ) THEN
    v_refund_paise := v_order.total_amount_paise;

    IF v_refund_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      v_new_available := v_wallet.available_balance_paise + v_refund_paise;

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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'REFUND_CREDIT'::public.wallet_txn_enum,
        v_refund_paise,
        v_new_available,
        v_wallet.locked_balance_paise,
        'Pre-dispatch cancel refund: ' || pg_catalog.btrim(p_reason),
        p_actor_user_id,
        'CANCEL_REF_' || v_idem_key
      );
    END IF;

    v_new_payment_status := 'REFUNDED'::public.payment_status_enum;

  ELSE
    -- COD: ₹0 wallet credit
    v_refund_paise := 0;
    v_new_payment_status := 'FAILED'::public.payment_status_enum;
  END IF;

  -- 7. Commit CANCELLED state & audit log
  UPDATE public.orders
  SET status = 'CANCELLED'::public.order_status_enum,
      payment_status = v_new_payment_status,
      locked_amount_paise = 0,
      stock_restored_at = v_new_stock_restored_at,
      failure_reason = pg_catalog.btrim(p_reason),
      version = version + 1,
      updated_at = NOW()
  WHERE id = v_order.id;

  INSERT INTO public.user_notifications (user_id, title, body, link_url)
  VALUES (
    v_order.user_id,
    'Order Cancelled',
    'Order ' || v_order.order_number || ' was cancelled. '
      || CASE
           WHEN v_order.payment_mode = 'COD'::public.payment_mode_enum THEN 'No amount was charged.'
           ELSE 'Any applicable refund has been credited to your Eggscellent Wallet.'
         END,
    '/orders'
  );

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
    'ORDER_ADMIN_CANCELLED',
    'order',
    v_order.id::text,
    pg_catalog.jsonb_build_object(
      'order_number', v_order.order_number,
      'payment_mode', v_order.payment_mode::text,
      'refund_paise', v_refund_paise,
      'stock_restored', v_stock_restored,
      'reason', pg_catalog.btrim(p_reason),
      'idempotency_key', v_idem_key
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'CANCELLED',
    'payment_status', v_new_payment_status::text,
    'refund_paise', v_refund_paise,
    'stock_restored', v_stock_restored
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #16: public.rpc_admin_create_manual_order
-- Creates an ADMIN_MANUAL phone/walk-in order (PRD-041, PRD-070, PRD-166 #10).
-- Auto-upserts unregistered callers (users + wallets) by canonical +91 phone,
-- enforces role limits (OPERATIONS_STAFF: COD only, no ₹0 fee override;
-- SUPER_ADMIN: COD or PAID_OFFLINE + optional ₹0 fee override; never WALLET),
-- decrements One-Time stock, and uses 5-attempt orders_order_number_key retry.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_create_manual_order(
  p_actor_user_id UUID,
  p_customer_phone TEXT,
  p_customer_name TEXT,
  p_items JSONB,
  p_address_snapshot JSONB,
  p_distance_km NUMERIC,
  p_slot_id UUID,
  p_delivery_date DATE,
  p_handover_mode public.handover_enum,
  p_payment_mode public.payment_mode_enum,
  p_idempotency_key TEXT,
  p_waive_delivery_fee BOOLEAN DEFAULT false,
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
  v_existing public.orders%ROWTYPE;
  v_customer_id UUID;
  v_customer public.users%ROWTYPE;
  v_is_new_customer BOOLEAN := false;
  v_duplicate_date_slot BOOLEAN := false;
  v_slot public.delivery_slots%ROWTYPE;
  v_item_count INT;
  v_distinct_count INT;
  v_rec RECORD;
  v_variant public.product_variants%ROWTYPE;
  v_parent_archived BOOLEAN;
  v_normalized_items JSONB := '[]'::jsonb;
  v_quote JSONB;
  v_subtotal_paise BIGINT;
  v_delivery_fee_paise BIGINT;
  v_exempt_total_paise BIGINT;
  v_taxable_total_paise BIGINT;
  v_cgst_total_paise BIGINT;
  v_sgst_total_paise BIGINT;
  v_total_amount_paise BIGINT;
  v_any_stock_deducted BOOLEAN := false;
  v_final_snapshot JSONB;
  v_payment_status public.payment_status_enum;
  v_ist_now TIMESTAMP;
  v_order_id UUID;
  v_order_number TEXT;
  v_alphabet CONSTANT TEXT := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_months CONSTANT TEXT := 'ABCDEFGHIJKL';
  v_rand_bytes BYTEA;
  v_attempt INT;
  v_constraint_name TEXT;
  v_q_item JSONB;
BEGIN
  -- 1. Authorize OPERATIONS_STAFF or SUPER_ADMIN
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role NOT IN (
       'OPERATIONS_STAFF'::public.user_role_enum,
       'SUPER_ADMIN'::public.user_role_enum
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active OPERATIONS_STAFF or SUPER_ADMIN can create manual orders'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Role-gated payment mode & ₹0 fee override rules (PRD-041)
  IF p_payment_mode NOT IN (
    'COD'::public.payment_mode_enum,
    'PAID_OFFLINE'::public.payment_mode_enum
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Manual orders support COD or PAID_OFFLINE payment modes only'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_actor_role = 'OPERATIONS_STAFF'::public.user_role_enum THEN
    IF p_payment_mode <> 'COD'::public.payment_mode_enum THEN
      RAISE EXCEPTION 'FORBIDDEN: Only SUPER_ADMIN can create PAID_OFFLINE manual orders'
        USING ERRCODE = 'P0001';
    END IF;

    IF COALESCE(p_waive_delivery_fee, false) THEN
      RAISE EXCEPTION 'FORBIDDEN: Only SUPER_ADMIN can apply a ₹0 delivery fee override'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- 3. Validate arguments
  IF p_customer_phone IS NULL OR p_customer_phone !~ '^\+91[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid canonical +91 customer phone is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NULL OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: idempotency_key is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_address_snapshot IS NULL OR pg_catalog.jsonb_typeof(p_address_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: address_snapshot JSON object is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_distance_km IS NULL OR p_distance_km < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: distance_km must be >= 0'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_delivery_date IS NULL OR p_handover_mode IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: delivery_date and handover_mode are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_items must be a non-empty JSON array'
      USING ERRCODE = 'P0001';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 20 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Manual order must contain between 1 and 20 line items'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(DISTINCT (elem->>'variant_id')::UUID)
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_items) AS elem;

  IF v_distinct_count <> v_item_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate variant_id entries in p_items'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Serialize double-tap idempotency replay
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('idem_manual:' || p_idempotency_key)
  );

  SELECT *
  INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'order_id', v_existing.id,
      'order_number', v_existing.order_number,
      'user_id', v_existing.user_id,
      'status', v_existing.status::text,
      'payment_status', v_existing.payment_status::text,
      'subtotal_paise', v_existing.subtotal_paise,
      'delivery_fee_paise', v_existing.delivery_fee_paise,
      'total_amount_paise', v_existing.total_amount_paise
    );
  END IF;

  -- 5. Validate active delivery slot
  SELECT *
  INTO v_slot
  FROM public.delivery_slots
  WHERE id = p_slot_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Delivery slot not found or inactive'
      USING ERRCODE = 'P0001';
  END IF;

  -- 6. Auto-upsert unregistered caller (users + wallets) by canonical +91 phone
  SELECT *
  INTO v_customer
  FROM public.users
  WHERE phone = p_customer_phone
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.users (
      phone,
      full_name,
      role,
      last_active_at,
      created_at,
      updated_at
    )
    VALUES (
      p_customer_phone,
      COALESCE(pg_catalog.btrim(p_customer_name), ''),
      'CUSTOMER'::public.user_role_enum,
      NOW(),
      NOW(),
      NOW()
    )
    ON CONFLICT (phone) DO UPDATE
      SET updated_at = NOW()
    RETURNING id INTO v_customer_id;

    SELECT *
    INTO v_customer
    FROM public.users
    WHERE id = v_customer_id
    FOR UPDATE;

    v_is_new_customer := true;

    INSERT INTO public.wallets (user_id)
    VALUES (v_customer.id)
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    IF NOT v_customer.is_active OR v_customer.anonymized_at IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: Customer account is inactive or anonymized'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_customer.role <> 'CUSTOMER'::public.user_role_enum THEN
      RAISE EXCEPTION 'FORBIDDEN: Manual orders can only be created for customer accounts'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_customer.deletion_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'ACCOUNT_DELETION_PENDING: Customer has a pending account deletion request'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_customer.full_name = ''
       AND p_customer_name IS NOT NULL
       AND pg_catalog.length(pg_catalog.btrim(p_customer_name)) > 0 THEN
      UPDATE public.users
      SET full_name = pg_catalog.btrim(p_customer_name),
          updated_at = NOW()
      WHERE id = v_customer.id;
    END IF;

    INSERT INTO public.wallets (user_id)
    VALUES (v_customer.id)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  -- Check if customer already has an active order on the same (delivery_date, slot_id)
  SELECT EXISTS (
    SELECT 1
    FROM public.orders
    WHERE user_id = v_customer.id
      AND delivery_date = p_delivery_date
      AND slot_id = p_slot_id
      AND status IN (
        'PENDING_PAYMENT'::public.order_status_enum,
        'CONFIRMED'::public.order_status_enum,
        'ASSIGNED'::public.order_status_enum,
        'OUT_FOR_DELIVERY'::public.order_status_enum
      )
  )
  INTO v_duplicate_date_slot;

  -- 7. Lock product_variants in ascending id order & validate stock
  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'quantity')::INT AS quantity
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    ORDER BY (elem->>'variant_id')::UUID ASC
  LOOP
    IF v_rec.variant_id IS NULL OR v_rec.quantity IS NULL OR v_rec.quantity < 1 OR v_rec.quantity > 50 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Each item requires variant_id and quantity between 1 and 50'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_variant
    FROM public.product_variants
    WHERE id = v_rec.variant_id
    FOR UPDATE;

    IF NOT FOUND OR v_variant.is_archived THEN
      RAISE EXCEPTION 'OUT_OF_STOCK: Product variant % is unavailable or archived', v_rec.variant_id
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
      RAISE EXCEPTION 'VALIDATION_ERROR: Variant % does not allow one-time ordering', v_rec.variant_id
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

    v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'variant_id', v_rec.variant_id,
        'quantity', v_rec.quantity,
        'pricing_tier', 'ONE_TIME'
      )
    );
  END LOOP;

  -- 8. Calculate authoritative quote (with optional SUPER_ADMIN ₹0 fee override)
  v_quote := public.rpc_calculate_order_quote(
    v_normalized_items,
    p_distance_km,
    p_slot_id,
    'ONE_TIME'::public.fee_scope_enum,
    CASE WHEN COALESCE(p_waive_delivery_fee, false) THEN 0::BIGINT ELSE NULL END
  );

  v_subtotal_paise := (v_quote->>'subtotal_paise')::BIGINT;
  v_delivery_fee_paise := (v_quote->>'delivery_fee_paise')::BIGINT;
  v_exempt_total_paise := (v_quote->>'exempt_total_paise')::BIGINT;
  v_taxable_total_paise := (v_quote->>'taxable_total_paise')::BIGINT;
  v_cgst_total_paise := (v_quote->>'cgst_total_paise')::BIGINT;
  v_sgst_total_paise := (v_quote->>'sgst_total_paise')::BIGINT;
  v_total_amount_paise := (v_quote->>'total_amount_paise')::BIGINT;

  -- 9. Decrement finite One-Time stock counters
  FOR v_rec IN
    SELECT
      (elem->>'variant_id')::UUID AS variant_id,
      (elem->>'quantity')::INT AS quantity
    FROM pg_catalog.jsonb_array_elements(v_normalized_items) AS elem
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

  v_payment_status := CASE
    WHEN p_payment_mode = 'PAID_OFFLINE'::public.payment_mode_enum
      THEN 'PAID'::public.payment_status_enum
    ELSE 'PENDING_COD'::public.payment_status_enum
  END;

  v_final_snapshot := p_address_snapshot || pg_catalog.jsonb_build_object(
    'phone', p_customer_phone,
    'city', COALESCE(NULLIF(p_address_snapshot->>'city', ''), 'Hyderabad'),
    'state', 'Telangana',
    'state_code', '36',
    'distance_km', p_distance_km
  );

  -- 10. Insert order with 5-attempt 23505 retry strictly on orders_order_number_key
  v_ist_now := NOW() AT TIME ZONE 'Asia/Kolkata';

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
        stock_deducted_at,
        idempotency_key
      )
      VALUES (
        v_order_number,
        v_customer.id,
        'ADMIN_MANUAL'::public.order_source_enum,
        'ONE_TIME'::public.order_type_enum,
        p_delivery_date,
        p_slot_id,
        p_handover_mode,
        p_payment_mode,
        v_payment_status,
        'CONFIRMED'::public.order_status_enum,
        v_final_snapshot,
        v_subtotal_paise,
        v_delivery_fee_paise,
        v_exempt_total_paise,
        v_taxable_total_paise,
        v_cgst_total_paise,
        v_sgst_total_paise,
        v_total_amount_paise,
        0,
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
    'ADMIN_MANUAL_ORDER_CREATED',
    'order',
    v_order_id::text,
    pg_catalog.jsonb_build_object(
      'order_number', v_order_number,
      'user_id', v_customer.id,
      'is_new_customer', v_is_new_customer,
      'payment_mode', p_payment_mode::text,
      'waive_delivery_fee', COALESCE(p_waive_delivery_fee, false),
      'total_amount_paise', v_total_amount_paise,
      'duplicate_date_slot_warning', v_duplicate_date_slot
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'user_id', v_customer.id,
    'is_new_customer', v_is_new_customer,
    'duplicate_date_slot_warning', v_duplicate_date_slot,
    'status', 'CONFIRMED',
    'payment_status', v_payment_status::text,
    'subtotal_paise', v_subtotal_paise,
    'delivery_fee_paise', v_delivery_fee_paise,
    'total_amount_paise', v_total_amount_paise
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #17: public.rpc_resolve_dispute
-- SUPER_ADMIN-only Customer-Fault DISPUTED_HOLD resolution (PRD-043, PRD-097,
-- PRD-166 #2, PRD-167 #11). Validates 0 <= deduction <= post-OOS total,
-- executes 4-mode deduction/refund with DISPUTE_RESOLVE_{order_id} keys
-- (skipping 0-paise inserts), flips to FAILED_UNDELIVERED, and stamps
-- dispute_resolved_at + explicit payment_status.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_resolve_dispute(
  p_actor_user_id UUID,
  p_order_id UUID,
  p_deduction_paise BIGINT,
  p_note TEXT,
  p_idempotency_key TEXT DEFAULT NULL,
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
  v_order public.orders%ROWTYPE;
  v_existing_audit JSONB;
  v_refund_paise BIGINT;
  v_final_payment_status public.payment_status_enum;
  v_wallet public.wallets%ROWTYPE;
  v_new_available BIGINT;
  v_new_locked BIGINT;
  v_resolved_at TIMESTAMPTZ;
BEGIN
  -- 1. Strict SUPER_ADMIN authorization
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can resolve disputes'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: order_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_deduction_paise IS NULL OR p_deduction_paise < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: deduction_paise must be >= 0'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_note IS NULL OR pg_catalog.length(pg_catalog.btrim(p_note)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: A non-empty resolution note is required'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock orders FOR UPDATE
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Order not found'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Idempotent replay check when caller retries with matching idempotency_key
  IF p_idempotency_key IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) > 0 THEN
    SELECT metadata_json
    INTO v_existing_audit
    FROM public.security_audit_logs
    WHERE action = 'DISPUTE_RESOLVED'
      AND target_type = 'order'
      AND target_id = p_order_id::text
      AND metadata_json->>'idempotency_key' = p_idempotency_key
    ORDER BY id DESC
    LIMIT 1;

    IF FOUND THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'status', v_order.status::text,
        'payment_status', v_order.payment_status::text,
        'dispute_deducted_paise', v_order.dispute_deducted_paise,
        'refund_paise', COALESCE((v_existing_audit->>'refund_paise')::BIGINT, 0),
        'dispute_resolved_at', v_order.dispute_resolved_at
      );
    END IF;
  END IF;

  -- 4. Strictly assert DISPUTED_HOLD status & post-OOS deduction bounds
  IF v_order.status <> 'DISPUTED_HOLD'::public.order_status_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Order % is not in DISPUTED_HOLD status', v_order.id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.payment_mode = 'COD'::public.payment_mode_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: COD orders cannot be resolved through DISPUTED_HOLD'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_deduction_paise > v_order.total_amount_paise THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: deduction_paise (%) exceeds post-OOS order total (%)',
      p_deduction_paise, v_order.total_amount_paise
      USING ERRCODE = 'P0001';
  END IF;

  v_refund_paise := v_order.total_amount_paise - p_deduction_paise;

  IF p_deduction_paise = 0 THEN
    v_final_payment_status := 'REFUNDED'::public.payment_status_enum;
  ELSIF p_deduction_paise = v_order.total_amount_paise THEN
    v_final_payment_status := 'PAID'::public.payment_status_enum;
  ELSE
    v_final_payment_status := 'PARTIALLY_REFUNDED'::public.payment_status_enum;
  END IF;

  -- 5. Execute prepaid dispute settlement (PRD-097; skip 0-paise ledger inserts)
  IF v_order.payment_mode = 'WALLET'::public.payment_mode_enum THEN
    IF v_order.locked_amount_paise <> v_order.total_amount_paise THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Wallet locked_amount_paise (%) mismatches post-OOS total (%)',
        v_order.locked_amount_paise, v_order.total_amount_paise
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_wallet
    FROM public.wallets
    WHERE user_id = v_order.user_id
    FOR UPDATE;

    IF NOT FOUND OR v_wallet.locked_balance_paise < v_order.locked_amount_paise THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Insufficient locked wallet balance for dispute resolution'
        USING ERRCODE = 'P0001';
    END IF;

    v_new_available := v_wallet.available_balance_paise;
    v_new_locked := v_wallet.locked_balance_paise;

    -- 5a. Settle deduction from locked escrow (DISPUTE_DEDUCT)
    IF p_deduction_paise > 0 THEN
      v_new_locked := v_new_locked - p_deduction_paise;

      UPDATE public.wallets
      SET locked_balance_paise = v_new_locked,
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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'DISPUTE_DEDUCT'::public.wallet_txn_enum,
        p_deduction_paise,
        v_new_available,
        v_new_locked,
        'Dispute deduction: ' || pg_catalog.btrim(p_note),
        p_actor_user_id,
        'DISPUTE_RESOLVE_' || v_order.id::text || '_DEDUCT'
      );
    END IF;

    -- 5b. Release remaining locked amount back to available (RELEASE)
    IF v_refund_paise > 0 THEN
      v_new_available := v_new_available + v_refund_paise;
      v_new_locked := v_new_locked - v_refund_paise;

      UPDATE public.wallets
      SET available_balance_paise = v_new_available,
          locked_balance_paise = v_new_locked,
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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'RELEASE'::public.wallet_txn_enum,
        v_refund_paise,
        v_new_available,
        v_new_locked,
        'Dispute refund release: ' || pg_catalog.btrim(p_note),
        p_actor_user_id,
        'DISPUTE_RESOLVE_' || v_order.id::text || '_RELEASE'
      );
    END IF;

  ELSE
    -- ONLINE_PG or PAID_OFFLINE: credit (total - deduction) directly to available; never touch locked
    IF v_refund_paise > 0 THEN
      SELECT *
      INTO v_wallet
      FROM public.wallets
      WHERE user_id = v_order.user_id
      FOR UPDATE;

      v_new_available := v_wallet.available_balance_paise + v_refund_paise;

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
        actor_user_id,
        idempotency_key
      )
      VALUES (
        v_order.user_id,
        v_order.id,
        'REFUND_CREDIT'::public.wallet_txn_enum,
        v_refund_paise,
        v_new_available,
        v_wallet.locked_balance_paise,
        'Dispute refund credit: ' || pg_catalog.btrim(p_note),
        p_actor_user_id,
        'DISPUTE_RESOLVE_' || v_order.id::text || '_REFUND'
      );
    END IF;
  END IF;

  -- 6. Transition DISPUTED_HOLD -> FAILED_UNDELIVERED & audit
  v_resolved_at := NOW();

  UPDATE public.orders
  SET status = 'FAILED_UNDELIVERED'::public.order_status_enum,
      payment_status = v_final_payment_status,
      locked_amount_paise = 0,
      dispute_deducted_paise = p_deduction_paise,
      dispute_resolved_at = v_resolved_at,
      version = version + 1,
      updated_at = NOW()
  WHERE id = v_order.id;

  INSERT INTO public.user_notifications (user_id, title, body, link_url)
  VALUES (
    v_order.user_id,
    'Delivery Dispute Resolved',
    'The doorstep delivery dispute for order ' || v_order.order_number || ' has been resolved. '
      || CASE
           WHEN v_refund_paise > 0 THEN 'Your eligible refund has been credited to your Eggscellent Wallet.'
           ELSE 'Please review order details for resolution notes.'
         END,
    '/orders'
  );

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
    'DISPUTE_RESOLVED',
    'order',
    v_order.id::text,
    pg_catalog.jsonb_build_object(
      'order_number', v_order.order_number,
      'payment_mode', v_order.payment_mode::text,
      'post_oos_total_paise', v_order.total_amount_paise,
      'deduction_paise', p_deduction_paise,
      'refund_paise', v_refund_paise,
      'final_payment_status', v_final_payment_status::text,
      'note', pg_catalog.btrim(p_note),
      'idempotency_key', NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '')
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'FAILED_UNDELIVERED',
    'payment_status', v_final_payment_status::text,
    'dispute_deducted_paise', p_deduction_paise,
    'refund_paise', v_refund_paise,
    'dispute_resolved_at', v_resolved_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #19: public.rpc_approve_account_deletion
-- SUPER_ADMIN-only DPDP account deletion & multi-table PII erasure (PRD-011,
-- PRD-050, PRD-063, PRD-110, PRD-167 #22).
-- Strict FK-safe order: sets users.subscription_address_id = NULL BEFORE
-- deleting addresses; preserves {city, pincode, state: "Telangana", state_code: "36"}
-- on orders.address_snapshot; persists phone_restriction_hashes if cod_blocked.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_approve_account_deletion(
  p_actor_user_id UUID,
  p_target_user_id UUID,
  p_phone_restriction_hash TEXT DEFAULT NULL,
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
  v_target public.users%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_open_orders INT;
  v_pending_topups INT;
  v_open_grievances INT;
  v_original_phone TEXT;
  v_anon_phone TEXT;
  v_cancelled_subs INT := 0;
  v_revoked_sessions INT := 0;
  v_deleted_addresses INT := 0;
  v_scrubbed_orders INT := 0;
  v_scrubbed_outbox INT := 0;
  v_scrubbed_grievances INT := 0;
  v_restriction_saved BOOLEAN := false;
BEGIN
  -- 1. Strict SUPER_ADMIN authorization
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role <> 'SUPER_ADMIN'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active SUPER_ADMIN can approve account deletions'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Acquire per-user subscription advisory lock & lock user row FOR UPDATE
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('user_sub:' || p_target_user_id::text)
  );

  SELECT *
  INTO v_target
  FROM public.users
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target.role <> 'CUSTOMER'::public.user_role_enum THEN
    RAISE EXCEPTION 'FORBIDDEN: Account deletion approval is restricted strictly to CUSTOMER accounts'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Account is already anonymized'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target.deletion_requested_at IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Customer has no pending account deletion request'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Lock wallet & re-verify ALL deletion blockers (PRD-110)
  SELECT *
  INTO v_wallet
  FROM public.wallets
  WHERE user_id = p_target_user_id
  FOR UPDATE;

  IF FOUND AND (v_wallet.available_balance_paise + v_wallet.locked_balance_paise) > 0 THEN
    RAISE EXCEPTION 'BLOCKED_NONZERO_WALLET: Wallet available + locked balance must be ₹0 before deletion'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)
  INTO v_open_orders
  FROM public.orders
  WHERE user_id = p_target_user_id
    AND status IN (
      'PENDING_PAYMENT'::public.order_status_enum,
      'CONFIRMED'::public.order_status_enum,
      'ASSIGNED'::public.order_status_enum,
      'OUT_FOR_DELIVERY'::public.order_status_enum,
      'DISPUTED_HOLD'::public.order_status_enum
    );

  IF v_open_orders > 0 THEN
    RAISE EXCEPTION 'BLOCKED_OPEN_ORDERS: Customer has % open or disputed order(s)', v_open_orders
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)
  INTO v_pending_topups
  FROM public.wallet_topups
  WHERE user_id = p_target_user_id
    AND status = 'PENDING';

  IF v_pending_topups > 0 THEN
    RAISE EXCEPTION 'BLOCKED_PENDING_TOPUPS: Customer has % pending wallet top-up(s)', v_pending_topups
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*)
  INTO v_open_grievances
  FROM public.grievances
  WHERE user_id = p_target_user_id
    AND status = 'OPEN';

  IF v_open_grievances > 0 THEN
    RAISE EXCEPTION 'BLOCKED_OPEN_GRIEVANCES: Customer has % open grievance ticket(s)', v_open_grievances
      USING ERRCODE = 'P0001';
  END IF;

  v_original_phone := v_target.phone;

  -- 4. Persist zero-PII abuse restriction hash if cod_blocked = true
  IF v_target.cod_blocked THEN
    IF p_phone_restriction_hash IS NULL
       OR pg_catalog.length(pg_catalog.btrim(p_phone_restriction_hash)) = 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: phone_restriction_hash is required when deleting a cod_blocked user'
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.phone_restriction_hashes (phone_hash, cod_blocked)
    VALUES (pg_catalog.btrim(p_phone_restriction_hash), true)
    ON CONFLICT (phone_hash) DO UPDATE
      SET cod_blocked = true;

    v_restriction_saved := true;
  END IF;

  -- 5. Cancel all subscriptions
  UPDATE public.subscriptions
  SET status = 'CANCELLED'::public.sub_status_enum,
      updated_at = NOW()
  WHERE user_id = p_target_user_id
    AND status <> 'CANCELLED'::public.sub_status_enum;
  GET DIAGNOSTICS v_cancelled_subs = ROW_COUNT;

  -- 6. Revoke all active sessions & unconsumed PIN gate challenges (0s revocation)
  UPDATE public.user_sessions
  SET revoked_at = NOW()
  WHERE user_id = p_target_user_id
    AND revoked_at IS NULL;
  GET DIAGNOSTICS v_revoked_sessions = ROW_COUNT;

  UPDATE public.pin_gate_challenges
  SET consumed_at = NOW()
  WHERE user_id = p_target_user_id
    AND consumed_at IS NULL;

  -- 7. Delete ephemeral auth/session/notification/override records
  DELETE FROM public.otp_challenges
  WHERE phone = v_original_phone;

  DELETE FROM public.whatsapp_sessions
  WHERE user_id = p_target_user_id
     OR phone = v_original_phone;

  DELETE FROM public.user_notifications
  WHERE user_id = p_target_user_id;

  DELETE FROM public.subscription_ledger_overrides
  WHERE user_id = p_target_user_id
    AND is_materialized = false;

  -- 8. STRICT FK-SAFE ORDER: NULL users.subscription_address_id BEFORE deleting addresses
  UPDATE public.users
  SET subscription_address_id = NULL,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  DELETE FROM public.addresses
  WHERE user_id = p_target_user_id;
  GET DIAGNOSTICS v_deleted_addresses = ROW_COUNT;

  -- 9. Anonymize users row (matches chk_users_phone_format DEL_[0-9a-f]{16})
  v_anon_phone := 'DEL_' || pg_catalog.left(
    pg_catalog.encode(pg_catalog.sha256(p_target_user_id::text::bytea), 'hex'),
    16
  );

  UPDATE public.users
  SET full_name = 'Deleted User',
      phone = v_anon_phone,
      whatsapp_bsuid = NULL,
      marketing_whatsapp_opt_in = false,
      is_active = false,
      anonymized_at = NOW(),
      updated_at = NOW()
  WHERE id = p_target_user_id;

  -- 10. Scrub notification_outbox (both phone and template_vars are NOT NULL)
  UPDATE public.notification_outbox
  SET phone = 'REDACTED',
      template_vars = '{}'::jsonb,
      status = CASE
        WHEN status IN ('PENDING', 'PROCESSING') THEN 'SKIPPED_OPT_OUT'
        ELSE status
      END,
      processing_started_at = NULL
  WHERE user_id = p_target_user_id;
  GET DIAGNOSTICS v_scrubbed_outbox = ROW_COUNT;

  -- 11. Scrub resolved grievances (both customer_note and recorded_copy_snapshot are NOT NULL)
  UPDATE public.grievances
  SET customer_note = 'REDACTED',
      recorded_copy_snapshot = '{}'::jsonb
  WHERE user_id = p_target_user_id;
  GET DIAGNOSTICS v_scrubbed_grievances = ROW_COUNT;

  -- 12. Scrub personal PII from orders.address_snapshot while preserving 6-year GST Place-of-Supply
  UPDATE public.orders
  SET address_snapshot = pg_catalog.jsonb_build_object(
        'city', COALESCE(NULLIF(address_snapshot->>'city', ''), 'Hyderabad'),
        'pincode', COALESCE(address_snapshot->>'pincode', ''),
        'state', 'Telangana',
        'state_code', '36'
      ),
      updated_at = NOW()
  WHERE user_id = p_target_user_id;
  GET DIAGNOSTICS v_scrubbed_orders = ROW_COUNT;

  -- 13. Audit entry (zero raw PII)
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
    'ACCOUNT_DELETION_APPROVED',
    'user',
    p_target_user_id::text,
    pg_catalog.jsonb_build_object(
      'anonymized_phone', v_anon_phone,
      'cancelled_subscriptions', v_cancelled_subs,
      'revoked_sessions', v_revoked_sessions,
      'deleted_addresses', v_deleted_addresses,
      'scrubbed_orders', v_scrubbed_orders,
      'scrubbed_outbox', v_scrubbed_outbox,
      'scrubbed_grievances', v_scrubbed_grievances,
      'cod_restriction_hash_saved', v_restriction_saved
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'anonymized_phone', v_anon_phone,
    'cancelled_subscriptions', v_cancelled_subs,
    'revoked_sessions', v_revoked_sessions,
    'deleted_addresses', v_deleted_addresses,
    'scrubbed_orders', v_scrubbed_orders,
    'cod_restriction_hash_saved', v_restriction_saved
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #21: public.rpc_assign_or_reassign_orders
-- Bulk assigns CONFIRMED orders -> ASSIGNED (with route_sequence) or executes
-- Force Reassign (OUT_FOR_DELIVERY -> ASSIGNED) requiring force_reassign = true
-- and matching expected_version (PRD-040, PRD-070, PRD-106, PRD-167 #12).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_assign_or_reassign_orders(
  p_actor_user_id UUID,
  p_partner_id UUID,
  p_assignments JSONB,
  p_force_reassign BOOLEAN DEFAULT false,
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
  v_partner_role public.user_role_enum;
  v_partner_active BOOLEAN;
  v_partner_anon TIMESTAMPTZ;
  v_item_count INT;
  v_distinct_count INT;
  v_rec RECORD;
  v_order public.orders%ROWTYPE;
  v_assigned_count INT := 0;
  v_force_reassigned_count INT := 0;
  v_updated_orders JSONB := '[]'::jsonb;
BEGIN
  -- 1. Authorize OPERATIONS_STAFF or SUPER_ADMIN
  SELECT role, is_active
  INTO v_actor_role, v_actor_active
  FROM public.users
  WHERE id = p_actor_user_id;

  IF NOT FOUND
     OR NOT v_actor_active
     OR v_actor_role NOT IN (
       'OPERATIONS_STAFF'::public.user_role_enum,
       'SUPER_ADMIN'::public.user_role_enum
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active OPERATIONS_STAFF or SUPER_ADMIN can assign orders'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Verify target partner is an active DELIVERY_PARTNER (PRD-106)
  SELECT role, is_active, anonymized_at
  INTO v_partner_role, v_partner_active, v_partner_anon
  FROM public.users
  WHERE id = p_partner_id;

  IF NOT FOUND
     OR NOT v_partner_active
     OR v_partner_anon IS NOT NULL
     OR v_partner_role <> 'DELIVERY_PARTNER'::public.user_role_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Target user must be an active DELIVERY_PARTNER'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Validate p_assignments array
  IF p_assignments IS NULL OR pg_catalog.jsonb_typeof(p_assignments) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_assignments must be a non-empty JSON array'
      USING ERRCODE = 'P0001';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_assignments);
  IF v_item_count < 1 OR v_item_count > 200 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_assignments must contain between 1 and 200 orders'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(DISTINCT (elem->>'order_id')::UUID)
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_assignments) AS elem;

  IF v_distinct_count <> v_item_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Duplicate order_id entries in p_assignments'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Lock all target orders in ascending id order FOR UPDATE
  PERFORM 1
  FROM public.orders
  WHERE id IN (
    SELECT (elem->>'order_id')::UUID
    FROM pg_catalog.jsonb_array_elements(p_assignments) AS elem
  )
  ORDER BY id ASC
  FOR UPDATE;

  -- 5. Process each order in deterministic ascending order_id order
  FOR v_rec IN
    SELECT
      (elem->>'order_id')::UUID AS order_id,
      NULLIF(elem->>'route_sequence', '')::SMALLINT AS route_sequence,
      NULLIF(elem->>'expected_version', '')::INT AS expected_version
    FROM pg_catalog.jsonb_array_elements(p_assignments) AS elem
    ORDER BY (elem->>'order_id')::UUID ASC
  LOOP
    IF v_rec.order_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Every assignment item must include order_id'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_order
    FROM public.orders
    WHERE id = v_rec.order_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Order % not found', v_rec.order_id
        USING ERRCODE = 'P0001';
    END IF;

    IF v_order.status = 'DELIVERED'::public.order_status_enum THEN
      RAISE EXCEPTION 'ALREADY_DELIVERED: Order % is already DELIVERED', v_order.order_number
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rec.expected_version IS NOT NULL AND v_order.version <> v_rec.expected_version THEN
      RAISE EXCEPTION 'STALE_ORDER_VERSION: Order % version mismatch (expected %, current %)',
        v_order.order_number, v_rec.expected_version, v_order.version
        USING ERRCODE = 'P0001';
    END IF;

    IF v_order.status IN (
      'CONFIRMED'::public.order_status_enum,
      'ASSIGNED'::public.order_status_enum
    ) THEN
      UPDATE public.orders
      SET status = 'ASSIGNED'::public.order_status_enum,
          assigned_partner_id = p_partner_id,
          route_sequence = COALESCE(v_rec.route_sequence, route_sequence),
          version = version + 1,
          updated_at = NOW()
      WHERE id = v_order.id;

      v_assigned_count := v_assigned_count + 1;

    ELSIF v_order.status = 'OUT_FOR_DELIVERY'::public.order_status_enum THEN
      IF NOT COALESCE(p_force_reassign, false) OR v_rec.expected_version IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Reassigning OUT_FOR_DELIVERY order % requires force_reassign = true and expected_version',
          v_order.order_number
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.orders
      SET status = 'ASSIGNED'::public.order_status_enum,
          assigned_partner_id = p_partner_id,
          route_sequence = COALESCE(v_rec.route_sequence, route_sequence),
          version = version + 1,
          updated_at = NOW()
      WHERE id = v_order.id;

      v_force_reassigned_count := v_force_reassigned_count + 1;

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
        'ORDER_FORCE_REASSIGNED',
        'order',
        v_order.id::text,
        pg_catalog.jsonb_build_object(
          'order_number', v_order.order_number,
          'previous_partner_id', v_order.assigned_partner_id,
          'new_partner_id', p_partner_id,
          'old_version', v_order.version,
          'new_version', v_order.version + 1
        ),
        p_ip_address
      );

    ELSE
      RAISE EXCEPTION 'VALIDATION_ERROR: Order % in status % cannot be assigned',
        v_order.order_number, v_order.status::text
        USING ERRCODE = 'P0001';
    END IF;

    v_updated_orders := v_updated_orders || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'assigned_partner_id', p_partner_id,
        'status', 'ASSIGNED',
        'version', v_order.version + 1
      )
    );
  END LOOP;

  IF v_assigned_count > 0 THEN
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
      'ORDERS_ASSIGNED',
      'delivery_partner',
      p_partner_id::text,
      pg_catalog.jsonb_build_object(
        'assigned_count', v_assigned_count,
        'force_reassigned_count', v_force_reassigned_count,
        'order_ids', (
          SELECT pg_catalog.jsonb_agg(elem->>'order_id')
          FROM pg_catalog.jsonb_array_elements(v_updated_orders) AS elem
        )
      ),
      p_ip_address
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'partner_id', p_partner_id,
    'assigned_count', v_assigned_count,
    'force_reassigned_count', v_force_reassigned_count,
    'orders', v_updated_orders
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- RPC #22: public.rpc_fail_order_delivery
-- Delivery Partner doorstep failure logger (PRD-053, PRD-070, PRD-097).
-- Verifies live assigned_partner_id + OUT_FOR_DELIVERY.
-- COMPANY fault: FAILED_UNDELIVERED + automatic 4-mode refund (skip 0-paise).
-- CUSTOMER fault (mandatory failure_reason): DISPUTED_HOLD (prepaid modes) or
-- FAILED_UNDELIVERED directly (COD, ₹0 financial change).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_fail_order_delivery(
  p_partner_id UUID,
  p_order_id UUID,
  p_failure_fault TEXT,
  p_failure_reason TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_partner_role public.user_role_enum;
  v_partner_active BOOLEAN;
  v_partner_anon TIMESTAMPTZ;
  v_order public.orders%ROWTYPE;
  v_clean_reason TEXT;
  v_new_status public.order_status_enum;
  v_new_payment_status public.payment_status_enum;
  v_new_locked_amount BIGINT;
  v_refund_paise BIGINT := 0;
  v_wallet public.wallets%ROWTYPE;
  v_new_available BIGINT;
  v_new_locked BIGINT;
  v_user_phone TEXT;
BEGIN
  IF p_partner_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: partner_id and order_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_failure_fault NOT IN ('COMPANY', 'CUSTOMER') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: failure_fault must be COMPANY or CUSTOMER'
      USING ERRCODE = 'P0001';
  END IF;

  v_clean_reason := NULLIF(pg_catalog.btrim(COALESCE(p_failure_reason, '')), '');

  IF p_failure_fault = 'CUSTOMER' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: failure_reason is mandatory for CUSTOMER-fault doorstep failures'
      USING ERRCODE = 'P0001';
  END IF;

  -- 1. Verify active DELIVERY_PARTNER
  SELECT role, is_active, anonymized_at
  INTO v_partner_role, v_partner_active, v_partner_anon
  FROM public.users
  WHERE id = p_partner_id;

  IF NOT FOUND
     OR NOT v_partner_active
     OR v_partner_anon IS NOT NULL
     OR v_partner_role <> 'DELIVERY_PARTNER'::public.user_role_enum THEN
    RAISE EXCEPTION 'ASSIGNMENT_REVOKED: Delivery partner account is inactive or unauthorized'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock orders FOR UPDATE
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Order not found'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.assigned_partner_id IS DISTINCT FROM p_partner_id THEN
    RAISE EXCEPTION 'ASSIGNMENT_REVOKED: Order is no longer assigned to this delivery partner'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.status = 'DELIVERED'::public.order_status_enum THEN
    RAISE EXCEPTION 'ALREADY_DELIVERED: Cannot fail an already delivered order'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.status <> 'OUT_FOR_DELIVERY'::public.order_status_enum THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Order must be OUT_FOR_DELIVERY to record a doorstep failure'
      USING ERRCODE = 'P0001';
  END IF;

  v_new_locked_amount := v_order.locked_amount_paise;

  -- 3. Branch A: COMPANY fault -> FAILED_UNDELIVERED + 100% 4-mode auto-refund
  IF p_failure_fault = 'COMPANY' THEN
    v_new_status := 'FAILED_UNDELIVERED'::public.order_status_enum;

    IF v_order.payment_mode = 'WALLET'::public.payment_mode_enum THEN
      v_refund_paise := v_order.locked_amount_paise;

      IF v_refund_paise > 0 THEN
        SELECT *
        INTO v_wallet
        FROM public.wallets
        WHERE user_id = v_order.user_id
        FOR UPDATE;

        IF NOT FOUND OR v_wallet.locked_balance_paise < v_refund_paise THEN
          RAISE EXCEPTION 'VALIDATION_ERROR: Insufficient locked wallet balance for company-fault release'
            USING ERRCODE = 'P0001';
        END IF;

        v_new_available := v_wallet.available_balance_paise + v_refund_paise;
        v_new_locked := v_wallet.locked_balance_paise - v_refund_paise;

        UPDATE public.wallets
        SET available_balance_paise = v_new_available,
            locked_balance_paise = v_new_locked,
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
          actor_user_id,
          idempotency_key
        )
        VALUES (
          v_order.user_id,
          v_order.id,
          'RELEASE'::public.wallet_txn_enum,
          v_refund_paise,
          v_new_available,
          v_new_locked,
          'Company-fault delivery failure refund: ' || COALESCE(v_clean_reason, 'Undelivered'),
          p_partner_id,
          'FAIL_COMP_REL_' || v_order.id::text
        );
      END IF;

      v_new_locked_amount := 0;
      v_new_payment_status := 'REFUNDED'::public.payment_status_enum;

    ELSIF v_order.payment_mode IN (
      'ONLINE_PG'::public.payment_mode_enum,
      'PAID_OFFLINE'::public.payment_mode_enum
    ) THEN
      v_refund_paise := v_order.total_amount_paise;

      IF v_refund_paise > 0 THEN
        SELECT *
        INTO v_wallet
        FROM public.wallets
        WHERE user_id = v_order.user_id
        FOR UPDATE;

        v_new_available := v_wallet.available_balance_paise + v_refund_paise;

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
          actor_user_id,
          idempotency_key
        )
        VALUES (
          v_order.user_id,
          v_order.id,
          'REFUND_CREDIT'::public.wallet_txn_enum,
          v_refund_paise,
          v_new_available,
          v_wallet.locked_balance_paise,
          'Company-fault delivery failure refund: ' || COALESCE(v_clean_reason, 'Undelivered'),
          p_partner_id,
          'FAIL_COMP_REF_' || v_order.id::text
        );
      END IF;

      v_new_locked_amount := 0;
      v_new_payment_status := 'REFUNDED'::public.payment_status_enum;

    ELSE
      -- COD: ₹0 wallet change
      v_refund_paise := 0;
      v_new_locked_amount := 0;
      v_new_payment_status := 'FAILED'::public.payment_status_enum;
    END IF;

    INSERT INTO public.user_notifications (user_id, title, body, link_url)
    VALUES (
      v_order.user_id,
      'Delivery Failed — Full Refund Processed',
      'We could not complete delivery for order ' || v_order.order_number || '. '
        || CASE
             WHEN v_order.payment_mode = 'COD'::public.payment_mode_enum THEN 'No COD amount was collected.'
             ELSE 'A 100% refund has been credited to your Eggscellent Wallet.'
           END,
      '/orders'
    );

    IF v_order.payment_mode <> 'COD'::public.payment_mode_enum THEN
      SELECT phone
      INTO v_user_phone
      FROM public.users
      WHERE id = v_order.user_id
        AND anonymized_at IS NULL;

      IF v_user_phone IS NOT NULL THEN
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
          v_user_phone,
          'TRANSACTIONAL',
          'order_company_fault_refund',
          pg_catalog.jsonb_build_object(
            'order_number', v_order.order_number,
            'refund_paise', v_refund_paise
          ),
          'PENDING',
          'NOTIF_FAIL_COMP_' || v_order.id::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
    END IF;

  -- 4. Branch B: CUSTOMER fault -> DISPUTED_HOLD (prepaid) or FAILED_UNDELIVERED (COD)
  ELSE
    IF v_order.payment_mode = 'COD'::public.payment_mode_enum THEN
      v_new_status := 'FAILED_UNDELIVERED'::public.order_status_enum;
      v_new_payment_status := 'FAILED'::public.payment_status_enum;
      v_new_locked_amount := 0;
    ELSE
      v_new_status := 'DISPUTED_HOLD'::public.order_status_enum;
      v_new_payment_status := 'DISPUTED_HOLD'::public.payment_status_enum;
      -- Prepaid WALLET keeps locked_amount_paise frozen; ONLINE_PG/PAID_OFFLINE stays 0
      v_new_locked_amount := v_order.locked_amount_paise;
    END IF;
  END IF;

  -- 5. Commit failure transition & audit log
  UPDATE public.orders
  SET status = v_new_status,
      payment_status = v_new_payment_status,
      locked_amount_paise = v_new_locked_amount,
      failure_fault = p_failure_fault,
      failure_reason = v_clean_reason,
      version = version + 1,
      updated_at = NOW()
  WHERE id = v_order.id;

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
    p_partner_id,
    v_partner_role::text,
    'ORDER_DELIVERY_FAILED',
    'order',
    v_order.id::text,
    pg_catalog.jsonb_build_object(
      'order_number', v_order.order_number,
      'failure_fault', p_failure_fault,
      'failure_reason', v_clean_reason,
      'payment_mode', v_order.payment_mode::text,
      'new_status', v_new_status::text,
      'new_payment_status', v_new_payment_status::text,
      'refund_paise', v_refund_paise
    ),
    p_ip_address
  );

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_new_status::text,
    'payment_status', v_new_payment_status::text,
    'failure_fault', p_failure_fault,
    'refund_paise', v_refund_paise
  );
END;
$$;