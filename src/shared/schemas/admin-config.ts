/**
 * Strict Phase 5 Admin Config schemas (PRD-014, -015, -035, -045..-050, -075, -077, -080, -109, -110,
 * -138, -141, -142, -145, -149, -152). Column names / enums mirror database.types.ts, seed.sql and 0002/0004/0005.
 */
import { z } from "zod";
import { idempotencyKeySchema, istDateSchema, uuidSchema } from "./commerce";
import { normalizeIndianPhone } from "../utils/phone";

export { idempotencyKeySchema, istDateSchema, uuidSchema };

/* ------------------------------------------------------------------ primitives */

const atLeastOneField = (value: Record<string, unknown>): boolean =>
  Object.values(value).some((v) => v !== undefined);
const AT_LEAST_ONE = "At least one field is required";

export const istTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/, "Use 24h HH:MM or HH:MM:SS (00:00-23:59)");

const toSeconds = (t: string): number => {
  const [h, m, s] = t.split(":").map(Number) as [number, number, number?];
  return h * 3600 + m * 60 + (s ?? 0);
};

export const slugSchema = z
  .string()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens");

export const safeProductImageUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((value) => {
    if (value.startsWith("//")) return false;
    if (value.startsWith("/assets/")) return !value.includes("..") && !value.includes("\\") && !value.includes("//");
    if (!value.startsWith("https://")) return false;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname.length > 0;
    } catch {
      return false;
    }
  }, "Image must be a local /assets/ path or an https:// URL");

const paiseSchema = z.number().int().min(0);
const positivePaiseSchema = z.number().int().min(1);
const sortOrderSchema = z.number().int().min(0).max(32767);
const shortText = (max: number) => z.string().trim().min(1).max(max);

/* ------------------------------------------------------------------ catalog */

const parentProductFields = {
  slug: slugSchema,
  name: shortText(160),
  category: shortText(80),
  description: shortText(4000),
  batch_number: shortText(80),
  food_type_symbol: z.enum(["NON_VEG", "VEG"]),
  shelf_life_text: shortText(200),
  storage_instructions: shortText(500),
  packer_details: shortText(500),
  country_of_origin: shortText(80),
  compliance_notes: z.string().trim().max(2000).nullable().optional(),
  image_url: safeProductImageUrlSchema,
  sort_order: sortOrderSchema.optional(),
};

export const createParentProductSchema = z.strictObject(parentProductFields);

export const updateParentProductSchema = z
  .strictObject({
    slug: parentProductFields.slug.optional(),
    name: parentProductFields.name.optional(),
    category: parentProductFields.category.optional(),
    description: parentProductFields.description.optional(),
    batch_number: parentProductFields.batch_number.optional(),
    food_type_symbol: parentProductFields.food_type_symbol.optional(),
    shelf_life_text: parentProductFields.shelf_life_text.optional(),
    storage_instructions: parentProductFields.storage_instructions.optional(),
    packer_details: parentProductFields.packer_details.optional(),
    country_of_origin: parentProductFields.country_of_origin.optional(),
    compliance_notes: parentProductFields.compliance_notes,
    image_url: parentProductFields.image_url.optional(),
    sort_order: sortOrderSchema.optional(),
    is_archived: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE });

const variantFields = {
  label: shortText(80),
  net_quantity: shortText(60),
  mrp_paise: positivePaiseSchema,
  one_time_price_paise: positivePaiseSchema,
  subscription_price_paise: positivePaiseSchema,
  hsn_code: z.string().trim().min(4).max(12),
  gst_rate_bps: z.number().int().min(0).max(2800),
  one_time_stock_count: z.number().int().min(0).nullable(),
  one_time_in_stock: z.boolean(),
  subscription_in_stock: z.boolean(),
  allow_one_time: z.boolean(),
  allow_subscription: z.boolean(),
};

type PriceShape = { mrp_paise?: number; one_time_price_paise?: number; subscription_price_paise?: number };
function checkPrices(v: PriceShape, ctx: z.RefinementCtx): void {
  if (v.mrp_paise === undefined) return;
  for (const key of ["one_time_price_paise", "subscription_price_paise"] as const) {
    const price = v[key];
    if (price !== undefined && price > v.mrp_paise) {
      ctx.addIssue({ code: "custom", path: [key], message: "Price cannot exceed MRP" });
    }
  }
}

export const createVariantSchema = z
  .strictObject({
    parent_product_id: uuidSchema,
    ...variantFields,
    one_time_stock_count: variantFields.one_time_stock_count.optional(),
    one_time_in_stock: variantFields.one_time_in_stock.optional(),
    subscription_in_stock: variantFields.subscription_in_stock.optional(),
    allow_one_time: variantFields.allow_one_time.optional(),
    allow_subscription: variantFields.allow_subscription.optional(),
  })
  .superRefine(checkPrices);

export const updateVariantSchema = z
  .strictObject({
    label: variantFields.label.optional(),
    net_quantity: variantFields.net_quantity.optional(),
    mrp_paise: variantFields.mrp_paise.optional(),
    one_time_price_paise: variantFields.one_time_price_paise.optional(),
    subscription_price_paise: variantFields.subscription_price_paise.optional(),
    hsn_code: variantFields.hsn_code.optional(),
    gst_rate_bps: variantFields.gst_rate_bps.optional(),
    one_time_stock_count: variantFields.one_time_stock_count.optional(),
    one_time_in_stock: variantFields.one_time_in_stock.optional(),
    subscription_in_stock: variantFields.subscription_in_stock.optional(),
    allow_one_time: variantFields.allow_one_time.optional(),
    allow_subscription: variantFields.allow_subscription.optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE })
  .superRefine(checkPrices);

/** OPERATIONS_STAFF path: stock flags only; any price/MRP key is rejected by `.strict()`. */
export const staffVariantStockToggleSchema = z
  .strictObject({
    one_time_in_stock: z.boolean().optional(),
    subscription_in_stock: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE });

export const archiveVariantSchema = z.strictObject({
  migrate_to_variant_id: uuidSchema.nullable().optional(),
});

/* ------------------------------------------------------------------ service zones */

const lngSchema = z.number().min(-180).max(180);
const latSchema = z.number().min(-90).max(90);

export const geoJsonPositionSchema = z.tuple([lngSchema, latSchema]);

export const geoJsonLinearRingSchema = z
  .array(geoJsonPositionSchema)
  .min(4, "A ring needs at least 4 positions")
  .superRefine((ring, ctx) => {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) {
      ctx.addIssue({ code: "custom", message: "Ring must be closed (first position equals last)" });
      return;
    }
    const distinct = new Set(ring.slice(0, -1).map((p) => `${p[0]},${p[1]}`));
    if (distinct.size < 3) ctx.addIssue({ code: "custom", message: "Ring is degenerate (needs >= 3 distinct points)" });
  });

const polygonRingsSchema = z.array(geoJsonLinearRingSchema).min(1);

export const serviceZonePolygonSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("Polygon"), coordinates: polygonRingsSchema }),
  z.strictObject({ type: z.literal("MultiPolygon"), coordinates: z.array(polygonRingsSchema).min(1) }),
]);

const zoneName = z.string().trim().min(2).max(120);

export const createServiceZoneSchema = z
  .strictObject({
    name: zoneName,
    hub_lat: latSchema,
    hub_lng: lngSchema,
    polygon_geojson: serviceZonePolygonSchema,
    is_active: z.boolean().optional(),
  })
  .refine((z0) => !(z0.hub_lat === 0 && z0.hub_lng === 0), { path: ["hub_lat"], message: "Hub pin (0, 0) is not valid" });

export const updateServiceZoneSchema = z
  .strictObject({
    name: zoneName.optional(),
    hub_lat: latSchema.optional(),
    hub_lng: lngSchema.optional(),
    polygon_geojson: serviceZonePolygonSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE })
  .refine((v) => (v.hub_lat === undefined) === (v.hub_lng === undefined), {
    path: ["hub_lat"],
    message: "hub_lat and hub_lng must be supplied together",
  })
  .refine((v) => !(v.hub_lat === 0 && v.hub_lng === 0), { path: ["hub_lat"], message: "Hub pin (0, 0) is not valid" });

/* ------------------------------------------------------------------ delivery slots */

const slotTypeSchema = z.enum(["MORNING_SUB", "ONE_TIME"]);
const expressModifierTypeSchema = z.enum(["NONE", "SURCHARGE", "MIN_FLOOR"]);

interface SlotShape {
  slot_type?: "MORNING_SUB" | "ONE_TIME";
  window_start?: string;
  window_end?: string;
  cutoff_time?: string | null;
  is_express?: boolean;
  express_modifier_type?: "NONE" | "SURCHARGE" | "MIN_FLOOR";
  express_modifier_paise?: number;
}

function checkSlot(v: SlotShape, ctx: z.RefinementCtx): void {
  const add = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (v.window_start !== undefined && v.window_end !== undefined && toSeconds(v.window_end) <= toSeconds(v.window_start)) {
    add("window_end", "window_end must be after window_start");
  }
  if (v.slot_type === "MORNING_SUB") {
    if (v.cutoff_time !== undefined && v.cutoff_time !== null) add("cutoff_time", "MORNING_SUB requires cutoff_time null");
    if (v.is_express !== undefined && v.is_express !== false) add("is_express", "MORNING_SUB cannot be express");
    if (v.express_modifier_type !== undefined && v.express_modifier_type !== "NONE") {
      add("express_modifier_type", "MORNING_SUB requires modifier NONE");
    }
    if (v.express_modifier_paise !== undefined && v.express_modifier_paise !== 0) {
      add("express_modifier_paise", "MORNING_SUB requires modifier 0");
    }
  }
  if (v.slot_type === "ONE_TIME" && v.cutoff_time === null) add("cutoff_time", "ONE_TIME requires a cutoff_time");
  if (v.is_express === false) {
    if (v.express_modifier_type !== undefined && v.express_modifier_type !== "NONE") {
      add("express_modifier_type", "Non-express slot requires modifier NONE");
    }
    if (v.express_modifier_paise !== undefined && v.express_modifier_paise !== 0) {
      add("express_modifier_paise", "Non-express slot requires modifier 0");
    }
  }
}

export const createDeliverySlotSchema = z
  .strictObject({
    name: shortText(80),
    slot_type: slotTypeSchema,
    window_start: istTimeSchema,
    window_end: istTimeSchema,
    cutoff_time: istTimeSchema.nullable(),
    is_express: z.boolean().default(false),
    express_modifier_type: expressModifierTypeSchema.default("NONE"),
    express_modifier_paise: paiseSchema.default(0),
    is_active: z.boolean().optional(),
    sort_order: sortOrderSchema.optional(),
  })
  .superRefine(checkSlot);

export const updateDeliverySlotSchema = z
  .strictObject({
    name: shortText(80).optional(),
    slot_type: slotTypeSchema.optional(),
    window_start: istTimeSchema.optional(),
    window_end: istTimeSchema.optional(),
    cutoff_time: istTimeSchema.nullable().optional(),
    is_express: z.boolean().optional(),
    express_modifier_type: expressModifierTypeSchema.optional(),
    express_modifier_paise: paiseSchema.optional(),
    is_active: z.boolean().optional(),
    sort_order: sortOrderSchema.optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE })
  .superRefine(checkSlot);

/* ------------------------------------------------------------------ delivery fee configs */

export const deliveryFeeSlabSchema = z
  .strictObject({
    min_km: z.number().min(0),
    max_km: z.number().gt(0).nullable(),
    fee_paise: paiseSchema,
  })
  .refine((s) => s.max_km === null || s.max_km > s.min_km, { path: ["max_km"], message: "max_km must exceed min_km" });

export type DeliveryFeeSlab = z.infer<typeof deliveryFeeSlabSchema>;

export type SlabValidation = { ok: true } | { ok: false; index: number; message: string };

/** Pure check: starts at 0, strictly contiguous, only the last slab open-ended (`max_km: null`). */
export function validateContiguousSlabs(slabs: readonly DeliveryFeeSlab[]): SlabValidation {
  if (slabs.length === 0) return { ok: false, index: 0, message: "At least one slab is required" };
  if (slabs[0]!.min_km !== 0) return { ok: false, index: 0, message: "First slab must start at 0 km" };
  for (let i = 0; i < slabs.length; i += 1) {
    const slab = slabs[i]!;
    const isLast = i === slabs.length - 1;
    if (!isLast && slab.max_km === null) {
      return { ok: false, index: i, message: "Only the final slab may be open-ended" };
    }
    if (isLast && slab.max_km !== null) {
      return { ok: false, index: i, message: "Final slab must be open-ended (max_km null)" };
    }
    if (i > 0 && slab.min_km !== slabs[i - 1]!.max_km) {
      return { ok: false, index: i, message: "Slabs must be contiguous (no gaps or overlaps)" };
    }
  }
  return { ok: true };
}

export const updateDeliveryFeeConfigSchema = z
  .strictObject({
    applies_to: z.enum(["SUBSCRIPTION", "ONE_TIME"]),
    mov_free_above_paise: paiseSchema,
    grace_buffer_km: z.number().min(0).max(10),
    pricing_mode: z.enum(["SLABS", "BASE_PLUS_KM"]),
    slabs_json: z.array(deliveryFeeSlabSchema).default([]),
    base_fee_paise: paiseSchema.default(0),
    per_km_fee_paise: paiseSchema.default(0),
  })
  .superRefine((v, ctx) => {
    if (v.pricing_mode !== "SLABS") return;
    const result = validateContiguousSlabs(v.slabs_json);
    if (!result.ok) ctx.addIssue({ code: "custom", path: ["slabs_json", result.index], message: result.message });
  });

/* ------------------------------------------------------------------ CMS settings & legal profiles */

export const POLICY_SLUGS = ["privacy", "terms", "shipping", "refund-policy", "wallet-subscriptions", "grievance"] as const;
export const policySlugSchema = z.enum(POLICY_SLUGS);
export type PolicySlug = z.infer<typeof policySlugSchema>;

export const walletCapsValueSchema = z.strictObject({
  global_max_wallet_balance_paise: positivePaiseSchema,
  type1_low_balance_warning_paise: paiseSchema,
});

export const codLimitsValueSchema = z.strictObject({
  max_cod_order_paise: positivePaiseSchema,
  max_open_cod_orders: z.number().int().min(1).max(50),
  cod_cooldown_seconds: z.number().int().min(0).max(86400),
});

export const consumerCareProfileValueSchema = z.strictObject({
  legal_entity: shortText(200),
  trade_name: shortText(200),
  customer_care_phone: shortText(40),
  customer_care_email: z.email().max(200),
  support_hours_ist: shortText(120),
  grievance_officer_name: shortText(200),
  grievance_officer_email: z.email().max(200),
  grievance_policy_path: z.string().trim().regex(/^\/policies\/[a-z0-9-]+$/),
  address: shortText(500),
});

export const cmsBannersValueSchema = z.strictObject({
  announcement_bar: z.string().trim().max(300),
  hero_headline: shortText(200),
  hero_subheadline: shortText(500),
  doorstep_rejection_notice: shortText(2000),
});

export const policyValueSchema = z.strictObject({
  slug: policySlugSchema,
  title: shortText(160),
  version: shortText(20),
  effective_date: istDateSchema,
  markdown: z.string().min(1).max(30000),
});

const policySettingVariants = POLICY_SLUGS.map((slug) =>
  z.strictObject({
    key: z.literal(`policy:${slug}`),
    value_json: policyValueSchema.refine((v) => v.slug === slug, { path: ["slug"], message: "slug must match key" }),
  }),
);

export const updateCmsSettingSchema = z.discriminatedUnion("key", [
  z.strictObject({ key: z.literal("wallet_caps"), value_json: walletCapsValueSchema }),
  z.strictObject({ key: z.literal("cod_limits"), value_json: codLimitsValueSchema }),
  z.strictObject({ key: z.literal("consumer_care_profile"), value_json: consumerCareProfileValueSchema }),
  z.strictObject({ key: z.literal("cms_banners"), value_json: cmsBannersValueSchema }),
  ...policySettingVariants,
]);

export const GSTIN_REGEX = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Append-only insert into `store_legal_profiles` (id/created_by/effective_from are server-assigned).
 * `effective_from` is never client-controlled: `.strict()` rejects it and the server stamps NOW().
 */
export const createStoreLegalProfileSchema = z
  .strictObject({
    legal_name: shortText(200),
    trade_name: shortText(200),
    gstin: z.string().trim().regex(GSTIN_REGEX, "Invalid 15-character GSTIN"),
    fssai_number: z.string().trim().regex(/^\d{14}$/, "FSSAI must be 14 digits"),
    address_text: shortText(500),
    state_code: z.string().trim().regex(/^\d{2}$/, "State code must be 2 digits"),
  })
  .refine((v) => v.gstin.slice(0, 2) === v.state_code, { path: ["state_code"], message: "state_code must match GSTIN prefix" });

/* ------------------------------------------------------------------ staff, customers, DPDP */

export const staffRoleSchema = z.enum(["DELIVERY_PARTNER", "OPERATIONS_STAFF", "SUPER_ADMIN"]);
export const staffPinSchema = z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits");

const canonicalPhoneSchema = z.string().transform((raw, ctx) => {
  const phone = normalizeIndianPhone(raw);
  if (!phone) {
    ctx.addIssue({ code: "custom", message: "Enter a valid Indian mobile number" });
    return z.NEVER;
  }
  return phone;
});

export const createStaffSchema = z.strictObject({
  phone: canonicalPhoneSchema,
  full_name: shortText(100),
  role: staffRoleSchema,
  pin: staffPinSchema,
  is_active: z.boolean().optional(),
});

export const updateStaffSchema = z
  .strictObject({
    full_name: shortText(100).optional(),
    role: staffRoleSchema.optional(),
    pin: staffPinSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE });

export const updateCustomerCodBlockedSchema = z.strictObject({
  cod_blocked: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});

export const approveAccountDeletionSchema = z.strictObject({
  confirm_no_recent_pg_refund_or_debit: z.literal(true),
});

/* ------------------------------------------------------------------ campaigns & automation */

export const campaignChannelSchema = z.enum(["IN_APP", "WHATSAPP", "BOTH"]);
export const campaignScheduleTypeSchema = z.enum(["INSTANT", "ONCE", "RECURRING_DAILY"]);

/** Keys read by `rpc_fanout_campaign` from `notification_campaigns.filter_json`. */
export const campaignFilterJsonSchema = z.strictObject({
  audience: z.enum(["ALL_CUSTOMERS", "ACTIVE_SUBSCRIBERS", "LOW_BALANCE_SUBSCRIBERS"]).optional(),
  variant_id: uuidSchema.optional(),
  parent_product_id: uuidSchema.optional(),
  service_zone_id: uuidSchema.optional(),
  max_balance_paise: paiseSchema.optional(),
  link_url: z
    .string()
    .trim()
    .max(500)
    .refine((v) => (v.startsWith("/") && !v.startsWith("//")) || v.startsWith("https://"), "Use a relative path or https:// URL")
    .optional(),
  category: z.enum(["MARKETING", "TRANSACTIONAL"]).optional(),
});

export const createCampaignSchema = z
  .strictObject({
    name: shortText(120),
    channel: campaignChannelSchema,
    template_name: z.string().trim().min(1).max(120).nullable().optional(),
    message_body: shortText(1000),
    filter_json: campaignFilterJsonSchema.default({}),
    schedule_type: campaignScheduleTypeSchema,
    scheduled_date: istDateSchema.nullable().optional(),
    run_time_ist: istTimeSchema.nullable().optional(),
    is_enabled: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if ((v.channel === "WHATSAPP" || v.channel === "BOTH") && !v.template_name) {
      add("template_name", "template_name is required for WHATSAPP/BOTH");
    }
    if (v.schedule_type === "ONCE" && !v.scheduled_date) add("scheduled_date", "scheduled_date is required for ONCE");
    if (v.schedule_type !== "ONCE" && v.scheduled_date) add("scheduled_date", "scheduled_date is only allowed for ONCE");
    if (v.schedule_type !== "INSTANT" && !v.run_time_ist) add("run_time_ist", "run_time_ist is required for ONCE/RECURRING_DAILY");
  });

export const toggleCampaignSchema = z.strictObject({ is_enabled: z.boolean() });

export const AUTOMATION_JOB_KEYS = [
  "MORNING_CUTOFF",
  "PG_EXPIRY",
  "POD_CLEANUP",
  "WHATSAPP_OUTBOX",
  "SHIFT_SHEET_EXPORT",
  "DB_HYGIENE_CLEANUP",
  "CAMPAIGN_DISPATCHER",
] as const;
export const automationJobKeySchema = z.enum(AUTOMATION_JOB_KEYS);

export const updateAutomationScheduleSchema = z
  .strictObject({
    is_enabled: z.boolean().optional(),
    run_time_ist: istTimeSchema.nullable().optional(),
    interval_minutes: z.number().int().min(1).max(1440).nullable().optional(),
    config_json: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  })
  .refine(atLeastOneField, { message: AT_LEAST_ONE });

export const runAutomationJobSchema = z.strictObject({ target_delivery_date: istDateSchema.optional() });

/* ------------------------------------------------------------------ inferred types */

export type CreateParentProductInput = z.infer<typeof createParentProductSchema>;
export type UpdateParentProductInput = z.infer<typeof updateParentProductSchema>;
export type CreateVariantInput = z.infer<typeof createVariantSchema>;
export type UpdateVariantInput = z.infer<typeof updateVariantSchema>;
export type StaffVariantStockToggleInput = z.infer<typeof staffVariantStockToggleSchema>;
export type ArchiveVariantInput = z.infer<typeof archiveVariantSchema>;
export type ServiceZonePolygon = z.infer<typeof serviceZonePolygonSchema>;
export type CreateServiceZoneInput = z.infer<typeof createServiceZoneSchema>;
export type UpdateServiceZoneInput = z.infer<typeof updateServiceZoneSchema>;
export type CreateDeliverySlotInput = z.infer<typeof createDeliverySlotSchema>;
export type UpdateDeliverySlotInput = z.infer<typeof updateDeliverySlotSchema>;
export type UpdateDeliveryFeeConfigInput = z.infer<typeof updateDeliveryFeeConfigSchema>;
export type UpdateCmsSettingInput = z.infer<typeof updateCmsSettingSchema>;
export type CreateStoreLegalProfileInput = z.infer<typeof createStoreLegalProfileSchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type UpdateCustomerCodBlockedInput = z.infer<typeof updateCustomerCodBlockedSchema>;
export type ApproveAccountDeletionInput = z.infer<typeof approveAccountDeletionSchema>;
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
export type ToggleCampaignInput = z.infer<typeof toggleCampaignSchema>;
export type AutomationJobKey = z.infer<typeof automationJobKeySchema>;
export type UpdateAutomationScheduleInput = z.infer<typeof updateAutomationScheduleSchema>;
export type RunAutomationJobInput = z.infer<typeof runAutomationJobSchema>;
