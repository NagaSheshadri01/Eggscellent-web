/** Strict request-body schemas for auth and profile routes (PRD-123, PRD-125, PRD-150, PRD-182). */
import { z } from "zod";
import { normalizeIndianPhone } from "../utils/phone";

const phoneSchema = z
  .string()
  .max(32)
  .transform((raw, ctx) => {
    const phone = normalizeIndianPhone(raw);
    if (phone === null) {
      ctx.addIssue({ code: "custom", message: "Enter a valid Indian mobile number" });
      return z.NEVER;
    }
    return phone;
  });

const sixDigitSchema = z.string().regex(/^\d{6}$/, "Enter a 6-digit code");

export const otpRequestSchema = z.strictObject({
  phone: phoneSchema,
  turnstile_token: z.string().min(1).max(2048),
});

export const otpVerifySchema = z.strictObject({
  challenge_id: z.uuid(),
  phone: phoneSchema,
  otp: sixDigitSchema,
});

export const pinVerifySchema = z.strictObject({
  pin: sixDigitSchema,
});

export const logoutSchema = z.strictObject({
  all_devices: z.boolean().optional(),
});

/** Terms acceptance and marketing opt-in are unbundled; neither field has a default. */
export const updateMeSchema = z
  .strictObject({
    full_name: z.string().trim().min(1).max(100).optional(),
    accept_terms: z.strictObject({ policy_version: z.string().trim().min(1).max(32) }).optional(),
    marketing_whatsapp_opt_in: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "At least one field is required",
  });

export type OtpRequestInput = z.infer<typeof otpRequestSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type PinVerifyInput = z.infer<typeof pinVerifySchema>;
export type LogoutInput = z.infer<typeof logoutSchema>;
export type UpdateMeInput = z.infer<typeof updateMeSchema>;
