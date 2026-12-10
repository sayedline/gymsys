import { z } from "zod";
import { emailSchema, fullNameSchema, newPasswordSchema } from "./common";

// strictObject: unknown keys such as `role` or `status` are rejected, not ignored.
export const registerSchema = z.strictObject({
  fullName: fullNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.strictObject({
  email: emailSchema,
  // Login does not apply the new-password policy; it only bounds the input size.
  password: z.string({ error: "Password is required." }).min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;
