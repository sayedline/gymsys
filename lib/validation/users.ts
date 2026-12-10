import { z } from "zod";
import { userRoleEnum, userStatusEnum } from "@/db/schema/enums";
import { fullNameSchema, paginationShape } from "./common";

/** Self-service profile update: only the name. Role, status and email are not accepted. */
export const updateProfileSchema = z.strictObject({ fullName: fullNameSchema });
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** ADMIN-only privilege changes. */
export const adminUpdateUserSchema = z
  .strictObject({
    role: z.enum(userRoleEnum.enumValues).optional(),
    status: z.enum(userStatusEnum.enumValues).optional(),
  })
  .refine((value) => value.role !== undefined || value.status !== undefined, {
    error: "Provide role or status.",
  });
export type AdminUpdateUserInput = z.infer<typeof adminUpdateUserSchema>;

export const listUsersQuerySchema = z.strictObject({
  ...paginationShape,
  role: z.enum(userRoleEnum.enumValues).optional(),
  status: z.enum(userStatusEnum.enumValues).optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
