-- =============================================================================
-- 0007_rpc_admin_reporting.sql
-- Phase 4 Gemini-Authored SQL Reporting RPCs (PRD-040, PRD-105, PRD-149):
--   #28 public.rpc_admin_packing_summary
--   #29 public.rpc_admin_filing_summary
-- Strictly SECURITY INVOKER + SET search_path = '' (service_role only).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- #28: public.rpc_admin_packing_summary
-- Aggregates net packs required per variant_id + parent product batch_number
-- for active fulfillment orders (CONFIRMED, ASSIGNED, OUT_FOR_DELIVERY) in a
-- given (delivery_date, slot_id) 100% inside SQL (zero PostgREST truncation).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_packing_summary(
  p_delivery_date DATE,
  p_slot_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_slot RECORD;
  v_items JSONB;
  v_total_orders BIGINT := 0;
  v_confirmed_orders BIGINT := 0;
  v_assigned_orders BIGINT := 0;
  v_out_for_delivery_orders BIGINT := 0;
  v_total_packs BIGINT := 0;
BEGIN
  IF p_delivery_date IS NULL OR p_slot_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: delivery_date and slot_id are required'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT id, name, slot_type, window_start, window_end
  INTO v_slot
  FROM public.delivery_slots
  WHERE id = p_slot_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Delivery slot not found'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COUNT(*)::BIGINT,
    COUNT(*) FILTER (WHERE o.status = 'CONFIRMED')::BIGINT,
    COUNT(*) FILTER (WHERE o.status = 'ASSIGNED')::BIGINT,
    COUNT(*) FILTER (WHERE o.status = 'OUT_FOR_DELIVERY')::BIGINT
  INTO
    v_total_orders,
    v_confirmed_orders,
    v_assigned_orders,
    v_out_for_delivery_orders
  FROM public.orders o
  WHERE o.delivery_date = p_delivery_date
    AND o.slot_id = p_slot_id
    AND o.status IN ('CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY');

  WITH grouped AS (
    SELECT
      oi.variant_id,
      oi.product_name_snapshot,
      oi.variant_label_snapshot,
      oi.net_quantity_snapshot,
      oi.hsn_code_snapshot,
      COALESCE(NULLIF(pp.batch_number, ''), oi.batch_number_snapshot) AS batch_number,
      SUM(oi.quantity - oi.oos_refunded_qty)::BIGINT AS total_packs,
      SUM(CASE WHEN o.status = 'CONFIRMED' THEN (oi.quantity - oi.oos_refunded_qty) ELSE 0 END)::BIGINT AS unassigned_packs,
      SUM(CASE WHEN o.status = 'ASSIGNED' THEN (oi.quantity - oi.oos_refunded_qty) ELSE 0 END)::BIGINT AS assigned_packs,
      SUM(CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN (oi.quantity - oi.oos_refunded_qty) ELSE 0 END)::BIGINT AS out_for_delivery_packs,
      COUNT(DISTINCT o.id)::BIGINT AS order_count
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
    LEFT JOIN public.parent_products pp ON pp.id = pv.parent_product_id
    WHERE o.delivery_date = p_delivery_date
      AND o.slot_id = p_slot_id
      AND o.status IN ('CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY')
      AND (oi.quantity - oi.oos_refunded_qty) > 0
    GROUP BY
      oi.variant_id,
      oi.product_name_snapshot,
      oi.variant_label_snapshot,
      oi.net_quantity_snapshot,
      oi.hsn_code_snapshot,
      COALESCE(NULLIF(pp.batch_number, ''), oi.batch_number_snapshot)
  )
  SELECT
    COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'variant_id', g.variant_id,
          'product_name', g.product_name_snapshot,
          'variant_label', g.variant_label_snapshot,
          'net_quantity', g.net_quantity_snapshot,
          'hsn_code', g.hsn_code_snapshot,
          'batch_number', g.batch_number,
          'total_packs', g.total_packs,
          'unassigned_packs', g.unassigned_packs,
          'assigned_packs', g.assigned_packs,
          'out_for_delivery_packs', g.out_for_delivery_packs,
          'order_count', g.order_count
        )
        ORDER BY
          g.product_name_snapshot ASC,
          g.variant_label_snapshot ASC,
          g.variant_id ASC
      ),
      '[]'::JSONB
    ),
    COALESCE(SUM(g.total_packs), 0)::BIGINT
  INTO v_items, v_total_packs
  FROM grouped g;

  RETURN pg_catalog.jsonb_build_object(
    'delivery_date', p_delivery_date,
    'slot', pg_catalog.jsonb_build_object(
      'id', v_slot.id,
      'name', v_slot.name,
      'slot_type', v_slot.slot_type,
      'window_start', v_slot.window_start,
      'window_end', v_slot.window_end
    ),
    'order_counts', pg_catalog.jsonb_build_object(
      'total', v_total_orders,
      'confirmed', v_confirmed_orders,
      'assigned', v_assigned_orders,
      'out_for_delivery', v_out_for_delivery_orders
    ),
    'total_packs', v_total_packs,
    'items', v_items
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- #29: public.rpc_admin_filing_summary
-- Computes the 4-line on-screen GST & ITR-4 SQL Summary Card (PRD-044, PRD-105)
-- strictly over DELIVERED orders with non-null invoice_number by IST date.
-- GST mode enforces <= 92 inclusive days; ITR4 enforces a single Apr-Mar FY.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_filing_summary(
  p_from_date DATE,
  p_to_date DATE,
  p_mode TEXT DEFAULT 'GST'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_mode TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_mode), ''), 'GST');
  v_from_fy_start INT;
  v_to_fy_start INT;
  v_exempt_paise BIGINT := 0;
  v_taxable_paise BIGINT := 0;
  v_cgst_paise BIGINT := 0;
  v_sgst_paise BIGINT := 0;
  v_gross_paise BIGINT := 0;
  v_digital_paise BIGINT := 0;
  v_cash_paise BIGINT := 0;
  v_doc_count BIGINT := 0;
  v_first_invoice TEXT := NULL;
  v_last_invoice TEXT := NULL;
  v_hsn_0407_packs BIGINT := 0;
  v_hsn_0407_value_paise BIGINT := 0;
  v_cash_pct NUMERIC(6,2) := 0.00;
BEGIN
  IF p_from_date IS NULL OR p_to_date IS NULL OR p_from_date > p_to_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid date range'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_mode NOT IN ('GST', 'ITR4') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Filing mode must be GST or ITR4'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_mode = 'GST' THEN
    IF (p_to_date - p_from_date + 1) > 92 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: GST date range cannot exceed 92 days'
        USING ERRCODE = 'P0001';
    END IF;
  ELSE
    v_from_fy_start := CASE
      WHEN EXTRACT(MONTH FROM p_from_date) >= 4 THEN EXTRACT(YEAR FROM p_from_date)::INT
      ELSE EXTRACT(YEAR FROM p_from_date)::INT - 1
    END;
    v_to_fy_start := CASE
      WHEN EXTRACT(MONTH FROM p_to_date) >= 4 THEN EXTRACT(YEAR FROM p_to_date)::INT
      ELSE EXTRACT(YEAR FROM p_to_date)::INT - 1
    END;
    IF v_from_fy_start <> v_to_fy_start THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: ITR-4 range must fall within a single Indian Financial Year'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT
    COALESCE(SUM(o.exempt_total_paise), 0)::BIGINT,
    COALESCE(SUM(o.taxable_total_paise), 0)::BIGINT,
    COALESCE(SUM(o.cgst_total_paise), 0)::BIGINT,
    COALESCE(SUM(o.sgst_total_paise), 0)::BIGINT,
    COALESCE(SUM(o.total_amount_paise), 0)::BIGINT,
    COALESCE(SUM(CASE WHEN o.payment_mode IN ('WALLET', 'ONLINE_PG') THEN o.total_amount_paise ELSE 0 END), 0)::BIGINT,
    COALESCE(SUM(CASE WHEN o.payment_mode IN ('COD', 'PAID_OFFLINE') THEN o.total_amount_paise ELSE 0 END), 0)::BIGINT,
    COUNT(*)::BIGINT
  INTO
    v_exempt_paise,
    v_taxable_paise,
    v_cgst_paise,
    v_sgst_paise,
    v_gross_paise,
    v_digital_paise,
    v_cash_paise,
    v_doc_count
  FROM public.orders o
  WHERE o.status = 'DELIVERED'
    AND o.invoice_number IS NOT NULL
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::DATE BETWEEN p_from_date AND p_to_date;

  IF v_doc_count > 0 THEN
    SELECT o.invoice_number
    INTO v_first_invoice
    FROM public.orders o
    WHERE o.status = 'DELIVERED'
      AND o.invoice_number IS NOT NULL
      AND o.delivered_at IS NOT NULL
      AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::DATE BETWEEN p_from_date AND p_to_date
    ORDER BY
      pg_catalog.split_part(o.invoice_number, '/', 2) ASC,
      CASE
        WHEN o.invoice_number ~ '^EG/[0-9]{4}/[0-9]+$'
          THEN pg_catalog.split_part(o.invoice_number, '/', 3)::BIGINT
        ELSE 0
      END ASC,
      o.invoice_number ASC
    LIMIT 1;

    SELECT o.invoice_number
    INTO v_last_invoice
    FROM public.orders o
    WHERE o.status = 'DELIVERED'
      AND o.invoice_number IS NOT NULL
      AND o.delivered_at IS NOT NULL
      AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::DATE BETWEEN p_from_date AND p_to_date
    ORDER BY
      pg_catalog.split_part(o.invoice_number, '/', 2) DESC,
      CASE
        WHEN o.invoice_number ~ '^EG/[0-9]{4}/[0-9]+$'
          THEN pg_catalog.split_part(o.invoice_number, '/', 3)::BIGINT
        ELSE 0
      END DESC,
      o.invoice_number DESC
    LIMIT 1;
  END IF;

  SELECT
    COALESCE(SUM(oi.quantity - oi.oos_refunded_qty), 0)::BIGINT
  INTO v_hsn_0407_packs
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.status = 'DELIVERED'
    AND o.invoice_number IS NOT NULL
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::DATE BETWEEN p_from_date AND p_to_date
    AND oi.hsn_code_snapshot = '0407'
    AND (oi.quantity - oi.oos_refunded_qty) > 0;

  -- CGST Composite Supply: pure-0407 orders take the whole exempt_total_paise (incl. bundled delivery fee); mixed-HSN orders take only their 0407 line totals.
  SELECT
    COALESCE(SUM(
      CASE
        WHEN NOT EXISTS (
          SELECT 1
          FROM public.order_items oi_other
          WHERE oi_other.order_id = o.id
            AND oi_other.hsn_code_snapshot <> '0407'
            AND (oi_other.quantity - oi_other.oos_refunded_qty) > 0
        ) THEN o.exempt_total_paise
        ELSE (
          SELECT COALESCE(SUM(oi_0407.line_total_paise), 0)
          FROM public.order_items oi_0407
          WHERE oi_0407.order_id = o.id
            AND oi_0407.hsn_code_snapshot = '0407'
            AND (oi_0407.quantity - oi_0407.oos_refunded_qty) > 0
        )
      END
    ), 0)::BIGINT
  INTO v_hsn_0407_value_paise
  FROM public.orders o
  WHERE o.status = 'DELIVERED'
    AND o.invoice_number IS NOT NULL
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::DATE BETWEEN p_from_date AND p_to_date
    AND EXISTS (
      SELECT 1
      FROM public.order_items oi
      WHERE oi.order_id = o.id
        AND oi.hsn_code_snapshot = '0407'
        AND (oi.quantity - oi.oos_refunded_qty) > 0
    );

  IF v_gross_paise > 0 THEN
    v_cash_pct := pg_catalog.round((v_cash_paise::NUMERIC * 100.0) / v_gross_paise::NUMERIC, 2);
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'from_date', p_from_date,
    'to_date', p_to_date,
    'mode', v_mode,
    'place_of_supply', '36-Telangana',
    'gstr1_table_8', pg_catalog.jsonb_build_object(
      'exempt_total_paise', v_exempt_paise,
      'taxable_total_paise', v_taxable_paise,
      'cgst_total_paise', v_cgst_paise,
      'sgst_total_paise', v_sgst_paise
    ),
    'gstr1_table_12', pg_catalog.jsonb_build_object(
      'hsn_code', '0407',
      'total_packs', v_hsn_0407_packs,
      'total_value_paise', v_hsn_0407_value_paise
    ),
    'gstr1_table_13', pg_catalog.jsonb_build_object(
      'first_invoice_number', v_first_invoice,
      'last_invoice_number', v_last_invoice,
      'total_issued', v_doc_count,
      'cancelled_count', 0
    ),
    'itr4_turnover', pg_catalog.jsonb_build_object(
      'gross_delivered_paise', v_gross_paise,
      'digital_paise', v_digital_paise,
      'cash_paise', v_cash_paise,
      'cash_percentage', v_cash_pct
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_packing_summary(DATE, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_packing_summary(DATE, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_filing_summary(DATE, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_filing_summary(DATE, DATE, TEXT) TO service_role;