/** Strict request-body schemas for Phase 3 commerce routes (PRD-017, -020, -021, -023..026, -028, -029, -034, -036, -091, -150). */
import { z } from "zod";

export const uuidSchema = z.uuid();

export const istDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const [y, m, d] = value.split("-").map(Number) as [number, number, number];
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, "Not a real calendar date");

export const indianPincodeSchema = z.string().regex(/^[1-9]\d{5}$/, "Enter a 6-digit pincode");
export const idempotencyKeySchema = z.string().trim().min(8).max(128);
export const handoverModeSchema = z.enum(["DOORSTEP_DROP", "HAND_TO_HAND"]);
/** Customer one-time checkout excludes PAID_OFFLINE (admin-only settlement mode). */
export const oneTimePaymentModeSchema = z.enum(["WALLET", "COD", "ONLINE_PG"]);
export const subscriptionFrequencySchema = z.enum(["DAILY", "ALTERNATE_DAYS", "CUSTOM_WEEKDAYS"]);
export const orphanAddonActionSchema = z.enum(["CANCEL", "KEEP_ONE_TIME"]);

export const paginationQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(256).optional(),
});

const quantitySchema = z.number().int().min(1).max(50);

export const cartItemsSchema = z
  .array(z.strictObject({ variant_id: uuidSchema, quantity: quantitySchema }))
  .min(1)
  .max(20)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.variant_id)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "variant_id"],
          message: "Duplicate variant_id",
        });
      }
      seen.add(item.variant_id);
    });
  });

const latSchema = z.number().min(-90).max(90);
const lngSchema = z.number().min(-180).max(180);

const addressFields = {
  tag: z.string().trim().min(1).max(40),
  recipient_name: z.string().trim().min(1).max(100),
  flat_floor: z.string().trim().min(1).max(120),
  building_street: z.string().trim().min(1).max(200),
  landmark: z.string().trim().max(160).nullable().optional(),
  pincode: indianPincodeSchema,
  lat: latSchema,
  lng: lngSchema,
  is_default: z.boolean().optional(),
};

const NULL_ISLAND_MESSAGE = "Coordinates (0, 0) are not a valid location";

export const createAddressSchema = z
  .strictObject(addressFields)
  .refine((a) => !(a.lat === 0 && a.lng === 0), { path: ["lat"], message: NULL_ISLAND_MESSAGE });

export const updateAddressSchema = z
  .strictObject({
    tag: addressFields.tag.optional(),
    recipient_name: addressFields.recipient_name.optional(),
    flat_floor: addressFields.flat_floor.optional(),
    building_street: addressFields.building_street.optional(),
    landmark: addressFields.landmark,
    pincode: addressFields.pincode.optional(),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
    is_default: z.boolean().optional(),
  })
  .superRefine((body, ctx) => {
    if (!Object.values(body).some((value) => value !== undefined)) {
      ctx.addIssue({ code: "custom", message: "At least one field is required" });
    }
    if ((body.lat === undefined) !== (body.lng === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [body.lat === undefined ? "lat" : "lng"],
        message: "lat and lng must be provided together",
      });
    } else if (body.lat === 0 && body.lng === 0) {
      ctx.addIssue({ code: "custom", path: ["lat"], message: NULL_ISLAND_MESSAGE });
    }
  });

export const cartQuoteSchema = z.strictObject({
  items: cartItemsSchema,
  address_id: uuidSchema,
  slot_id: uuidSchema,
  delivery_date: istDateSchema,
});

export const oneTimeCheckoutSchema = z.strictObject({
  items: cartItemsSchema,
  address_id: uuidSchema,
  slot_id: uuidSchema,
  delivery_date: istDateSchema,
  handover_mode: handoverModeSchema,
  payment_mode: oneTimePaymentModeSchema,
  expected_total_paise: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  idempotency_key: idempotencyKeySchema,
});

export const walletTopupSchema = z.strictObject({
  amount_paise: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  idempotency_key: idempotencyKeySchema,
});

const weekdaysMaskSchema = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .refine((mask) => new Set(mask).size === mask.length, "weekdays_mask must be unique");

export const createSubscriptionSchema = z
  .strictObject({
    variant_id: uuidSchema,
    frequency: subscriptionFrequencySchema,
    weekdays_mask: weekdaysMaskSchema.optional(),
    quantity: quantitySchema,
    handover_mode: handoverModeSchema,
    start_date: istDateSchema,
    address_id: uuidSchema,
  })
  .superRefine((body, ctx) => {
    const custom = body.frequency === "CUSTOM_WEEKDAYS";
    if (custom && body.weekdays_mask === undefined) {
      ctx.addIssue({ code: "custom", path: ["weekdays_mask"], message: "weekdays_mask is required for CUSTOM_WEEKDAYS" });
    }
    if (!custom && body.weekdays_mask !== undefined) {
      ctx.addIssue({ code: "custom", path: ["weekdays_mask"], message: "weekdays_mask is only allowed for CUSTOM_WEEKDAYS" });
    }
  });

export const updateSubscriptionSchema = z
  .strictObject({
    action: z.enum(["PAUSE", "RESUME", "CANCEL"]),
    orphan_addon_action: orphanAddonActionSchema.optional(),
    effective_resume_date: istDateSchema.optional(),
  })
  .superRefine((body, ctx) => {
    if (body.orphan_addon_action !== undefined && body.action === "RESUME") {
      ctx.addIssue({ code: "custom", path: ["orphan_addon_action"], message: "Only allowed on PAUSE or CANCEL" });
    }
    if (body.effective_resume_date !== undefined && body.action !== "RESUME") {
      ctx.addIssue({ code: "custom", path: ["effective_resume_date"], message: "Only allowed on RESUME" });
    }
  });

export const updateSubscriptionAddressSchema = z.strictObject({ address_id: uuidSchema });

/** Only same-origin absolute paths; blocks //host, backslashes, control chars, and staff portals. */
export function sanitizeNotificationLink(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url.length === 0) return null;
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(url)) return null;
  if (/^\/admin(?:\/|$|\?|#)/i.test(url) || /^\/delivery(?:\/|$|\?|#)/i.test(url)) return null;
  return url;
}

export const upsertLedgerOverrideSchema = z
  .strictObject({
    delivery_date: istDateSchema,
    override_type: z.enum(["SKIP", "QTY_CHANGE", "ONE_TIME_ADDON"]),
    subscription_id: uuidSchema.optional(),
    variant_id: uuidSchema.optional(),
    quantity: z.number().int().min(0).max(50).optional(),
  })
  .superRefine((body, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    const inRange = body.quantity !== undefined && body.quantity >= 1;
    switch (body.override_type) {
      case "SKIP":
        if (body.subscription_id === undefined) issue("subscription_id", "Required for SKIP");
        if (body.quantity !== undefined && body.quantity !== 0) issue("quantity", "Must be omitted or 0 for SKIP");
        break;
      case "QTY_CHANGE":
        if (body.subscription_id === undefined) issue("subscription_id", "Required for QTY_CHANGE");
        if (!inRange) issue("quantity", "Must be 1..50 for QTY_CHANGE");
        break;
      case "ONE_TIME_ADDON":
        if (body.variant_id === undefined) issue("variant_id", "Required for ONE_TIME_ADDON");
        if (body.quantity === undefined) issue("quantity", "Must be 0..50 for ONE_TIME_ADDON (0 removes)");
        if (body.subscription_id !== undefined) issue("subscription_id", "Must be omitted for ONE_TIME_ADDON");
        break;
    }
  });

export const markNotificationsReadSchema = z.union([
  z.strictObject({ mark_all: z.literal(true) }),
  z.strictObject({ notification_ids: z.array(uuidSchema).min(1).max(100) }),
]);

export const accountDeletionRequestSchema = z.strictObject({ confirm: z.literal(true) });

export type CartItemsInput = z.infer<typeof cartItemsSchema>;
export type CreateAddressInput = z.infer<typeof createAddressSchema>;
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;
export type CartQuoteInput = z.infer<typeof cartQuoteSchema>;
export type OneTimeCheckoutInput = z.infer<typeof oneTimeCheckoutSchema>;
export type WalletTopupInput = z.infer<typeof walletTopupSchema>;
export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>;
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;
export type UpdateSubscriptionAddressInput = z.infer<typeof updateSubscriptionAddressSchema>;
export type UpsertLedgerOverrideInput = z.infer<typeof upsertLedgerOverrideSchema>;
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;
export type AccountDeletionRequestInput = z.infer<typeof accountDeletionRequestSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
