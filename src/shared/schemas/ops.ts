/** Strict schemas for Phase 4 delivery/admin ops routes (PRD-040..044, -051..054, -104, -105, -107, -149, -151, -152). */
import { z } from "zod";
import {
  cartItemsSchema,
  handoverModeSchema,
  idempotencyKeySchema,
  indianPincodeSchema,
  istDateSchema,
  uuidSchema,
} from "./commerce";
import { normalizeIndianPhone } from "../utils/phone";
import { getIndianFinancialYear } from "../utils/istTime";

const MAX_FILING_SPAN_DAYS = 92;
const DAY_MS = 86_400_000;

const reasonSchema = z.string().trim().min(3).max(500);
const versionSchema = z.number().int().min(1);
const paiseSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const NULL_ISLAND_MESSAGE = "Coordinates (0, 0) are not a valid location";

/** Inclusive day count between two valid YYYY-MM-DD strings. */
function inclusiveSpanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

function checkDateRange(
  body: { from_date: string; to_date: string },
  ctx: z.RefinementCtx,
  maxDays?: number,
): boolean {
  if (body.from_date > body.to_date) {
    ctx.addIssue({ code: "custom", path: ["from_date"], message: "from_date must be on or before to_date" });
    return false;
  }
  if (maxDays !== undefined && inclusiveSpanDays(body.from_date, body.to_date) > maxDays) {
    ctx.addIssue({ code: "custom", path: ["to_date"], message: `Date range must not exceed ${maxDays} days` });
    return false;
  }
  return true;
}

/** Form-data friendly number: '' -> undefined, numeric strings -> number, anything else -> NaN (rejected). */
const optionalCoord = (min: number, max: number) =>
  z.preprocess(
    (v) => {
      if (v === "" || v === null || v === undefined) return undefined;
      if (typeof v === "string") return v.trim() === "" ? undefined : Number(v);
      return v;
    },
    z.number().finite().min(min).max(max).optional(),
  );

/* ───────────── Delivery partner ───────────── */

export const deliveryShiftQuerySchema = z.strictObject({
  date: istDateSchema,
  slot_id: uuidSchema.optional(),
});

export const deliveryDispatchSchema = z.strictObject({
  order_ids: z
    .array(uuidSchema)
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, "order_ids must be unique"),
});

export const deliveryPodMetadataSchema = z
  .strictObject({
    pod_source: z.enum(["CAMERA", "GALLERY"]),
    gps_lat: optionalCoord(-90, 90),
    gps_lng: optionalCoord(-180, 180),
  })
  .superRefine((body, ctx) => {
    if ((body.gps_lat === undefined) !== (body.gps_lng === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [body.gps_lat === undefined ? "gps_lat" : "gps_lng"],
        message: "gps_lat and gps_lng must be provided together",
      });
    }
  });

export const deliveryCompleteSchema = z.strictObject({ idempotency_key: idempotencyKeySchema });

export const deliveryFailSchema = z
  .strictObject({
    fault: z.enum(["COMPANY", "CUSTOMER"]),
    reason: z.string().trim().max(500).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .superRefine((body, ctx) => {
    if (body.fault === "CUSTOMER" && (body.reason === undefined || body.reason.length < 3)) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "reason (min 3 chars) is required for CUSTOMER fault" });
    }
  });

/* ───────────── Admin orders, dispatch & finance ───────────── */

export const adminOrderTabSchema = z.enum([
  "UNASSIGNED",
  "ASSIGNED",
  "OUT_FOR_DELIVERY",
  "DISPUTED_HOLD",
  "DELIVERED",
  "PENDING_PAYMENT",
  "CANCELLED_FAILED",
  "ALL",
]);

export const adminPaymentModeSchema = z.enum(["WALLET", "COD", "ONLINE_PG", "PAID_OFFLINE"]);

export const adminOrdersQuerySchema = z.strictObject({
  tab: adminOrderTabSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  delivery_date: istDateSchema.optional(),
  date_from: istDateSchema.optional(),
  date_to: istDateSchema.optional(),
  slot_id: uuidSchema.optional(),
  partner_id: uuidSchema.optional(),
  payment_mode: adminPaymentModeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).max(256).optional(),
});

export const packingSummaryQuerySchema = z.strictObject({
  delivery_date: istDateSchema,
  slot_id: uuidSchema,
});

/** Mirrors `rpc_assign_or_reassign_orders(p_partner_id, p_assignments[{order_id,route_sequence,expected_version}])`. */
const assignmentItemSchema = z.strictObject({
  order_id: uuidSchema,
  route_sequence: z.number().int().min(1).max(32767).optional(),
  expected_version: versionSchema.optional(),
});

export const bulkAssignOrdersSchema = z.strictObject({
  partner_id: uuidSchema,
  assignments: z
    .array(assignmentItemSchema)
    .min(1)
    .max(200)
    .refine((items) => new Set(items.map((i) => i.order_id)).size === items.length, "Duplicate order_id"),
});

export const forceReassignOrderSchema = z.strictObject({
  partner_id: uuidSchema,
  order_id: uuidSchema,
  route_sequence: z.number().int().min(1).max(32767).optional(),
  expected_version: versionSchema,
  force_reassign: z.literal(true),
});

const manualPhoneSchema = z
  .string()
  .trim()
  .transform((raw, ctx) => {
    const phone = normalizeIndianPhone(raw);
    if (phone === null) {
      ctx.addIssue({ code: "custom", message: "Enter a valid +91 mobile number" });
      return z.NEVER;
    }
    return phone;
  });

export const manualOrderSchema = z
  .strictObject({
    phone: manualPhoneSchema,
    full_name: z.string().trim().min(1).max(100).optional(),
    address_id: uuidSchema.optional(),
    flat_floor: z.string().trim().min(1).max(120).optional(),
    building_street: z.string().trim().min(1).max(200).optional(),
    landmark: z.string().trim().max(160).nullable().optional(),
    pincode: indianPincodeSchema.optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    items: cartItemsSchema,
    slot_id: uuidSchema,
    delivery_date: istDateSchema,
    handover_mode: handoverModeSchema,
    payment_mode: z.enum(["COD", "PAID_OFFLINE"]),
    waive_delivery_fee: z.boolean().default(false),
    idempotency_key: idempotencyKeySchema,
  })
  .superRefine((body, ctx) => {
    const inlineKeys = ["flat_floor", "building_street", "pincode", "lat", "lng"] as const;
    const inlineProvided = inlineKeys.filter((k) => body[k] !== undefined);
    if (body.address_id !== undefined) {
      if (inlineProvided.length > 0 || body.landmark !== undefined) {
        ctx.addIssue({ code: "custom", path: ["address_id"], message: "Provide address_id or an inline address, not both" });
      }
      return;
    }
    for (const key of inlineKeys) {
      if (body[key] === undefined) {
        ctx.addIssue({ code: "custom", path: [key], message: "Required for an inline address" });
      }
    }
    if (body.lat === 0 && body.lng === 0) {
      ctx.addIssue({ code: "custom", path: ["lat"], message: NULL_ISLAND_MESSAGE });
    }
  });

/** Mirrors `rpc_admin_mark_order_oos(p_oos_items[{variant_id,oos_qty}], p_reason, p_idempotency_key)`. */
export const adminOosSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        variant_id: uuidSchema,
        oos_qty: z.number().int().min(1).max(32767),
      }),
    )
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.variant_id)).size === items.length, "Duplicate variant_id"),
  reason: reasonSchema,
  idempotency_key: idempotencyKeySchema,
  expected_version: versionSchema.optional(),
});

export const adminCancelOrderSchema = z.strictObject({
  reason: reasonSchema,
  restore_stock: z.boolean(),
  expected_version: versionSchema.optional(),
  idempotency_key: idempotencyKeySchema,
});

export const resolveDisputeSchema = z.strictObject({
  deduction_paise: paiseSchema,
  note: reasonSchema,
  idempotency_key: idempotencyKeySchema,
});

export const manualWalletAdjustSchema = z.strictObject({
  user_id: uuidSchema,
  direction: z.enum(["CREDIT", "DEBIT"]),
  amount_paise: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reason: reasonSchema,
  external_ref: z.string().trim().min(1).max(120).nullable().optional(),
  idempotency_key: idempotencyKeySchema,
});

export const codShiftQuerySchema = z.strictObject({
  partner_id: uuidSchema,
  shift_date: istDateSchema,
  slot_id: uuidSchema,
});

export const settleShiftCodSchema = z
  .strictObject({
    partner_id: uuidSchema,
    shift_date: istDateSchema,
    slot_id: uuidSchema,
    collected_paise: paiseSchema,
    status: z.enum(["RECONCILED", "SHORTFALL"]),
    shortfall_note: z.string().trim().max(500).nullable().optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .superRefine((body, ctx) => {
    if (body.status === "SHORTFALL" && (body.shortfall_note ?? "").length < 3) {
      ctx.addIssue({ code: "custom", path: ["shortfall_note"], message: "shortfall_note (min 3 chars) is required for SHORTFALL" });
    }
  });

export const filingSummaryQuerySchema = z
  .strictObject({
    from_date: istDateSchema,
    to_date: istDateSchema,
    mode: z.enum(["GST", "ITR4"]).default("GST"),
  })
  .superRefine((body, ctx) => {
    if (!checkDateRange(body, ctx, body.mode === "GST" ? MAX_FILING_SPAN_DAYS : undefined)) return;
    if (body.mode === "ITR4" && getIndianFinancialYear(body.from_date) !== getIndianFinancialYear(body.to_date)) {
      ctx.addIssue({ code: "custom", path: ["to_date"], message: "ITR4 range must stay within one Indian financial year" });
    }
  });

export const gstr1ExportQuerySchema = z
  .strictObject({ from_date: istDateSchema, to_date: istDateSchema })
  .superRefine((body, ctx) => {
    checkDateRange(body, ctx, MAX_FILING_SPAN_DAYS);
  });

export const shiftSheetQuerySchema = z.strictObject({
  delivery_date: istDateSchema,
  slot_id: uuidSchema.optional(),
});

export type DeliveryShiftQuery = z.infer<typeof deliveryShiftQuerySchema>;
export type DeliveryDispatchInput = z.infer<typeof deliveryDispatchSchema>;
export type DeliveryPodMetadata = z.infer<typeof deliveryPodMetadataSchema>;
export type DeliveryCompleteInput = z.infer<typeof deliveryCompleteSchema>;
export type DeliveryFailInput = z.infer<typeof deliveryFailSchema>;
export type AdminOrderTab = z.infer<typeof adminOrderTabSchema>;
export type AdminOrdersQuery = z.infer<typeof adminOrdersQuerySchema>;
export type PackingSummaryQuery = z.infer<typeof packingSummaryQuerySchema>;
export type BulkAssignOrdersInput = z.infer<typeof bulkAssignOrdersSchema>;
export type ForceReassignOrderInput = z.infer<typeof forceReassignOrderSchema>;
export type ManualOrderInput = z.infer<typeof manualOrderSchema>;
export type AdminOosInput = z.infer<typeof adminOosSchema>;
export type AdminCancelOrderInput = z.infer<typeof adminCancelOrderSchema>;
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;
export type ManualWalletAdjustInput = z.infer<typeof manualWalletAdjustSchema>;
export type CodShiftQuery = z.infer<typeof codShiftQuerySchema>;
export type SettleShiftCodInput = z.infer<typeof settleShiftCodSchema>;
export type FilingSummaryQuery = z.infer<typeof filingSummaryQuerySchema>;
export type Gstr1ExportQuery = z.infer<typeof gstr1ExportQuerySchema>;
export type ShiftSheetQuery = z.infer<typeof shiftSheetQuerySchema>;
