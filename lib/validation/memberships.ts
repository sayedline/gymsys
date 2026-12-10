import { z } from "zod";
import { membershipPlanEnum, membershipStatusEnum } from "@/db/schema/enums";
import { isoDateSchema, paginationShape, uuidSchema } from "./common";

export const createMembershipSchema = z
  .strictObject({
    userId: uuidSchema,
    plan: z.enum(membershipPlanEnum.enumValues),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    status: z.enum(["PENDING", "ACTIVE"]).default("ACTIVE"),
  })
  // ISO dates compare correctly as strings. Zod 4 can run this after a field failed.
  .refine((value) => typeof value.startDate !== "string" || typeof value.endDate !== "string" || value.endDate >= value.startDate, {
    error: "endDate must be on or after startDate.",
    path: ["endDate"],
  });
export type CreateMembershipInput = z.infer<typeof createMembershipSchema>;

export const updateMembershipSchema = z.strictObject({
  status: z.enum(membershipStatusEnum.enumValues),
});
export type UpdateMembershipInput = z.infer<typeof updateMembershipSchema>;

export const listMembershipsQuerySchema = z.strictObject({
  ...paginationShape,
  userId: uuidSchema.optional(),
  status: z.enum(membershipStatusEnum.enumValues).optional(),
});
export type ListMembershipsQuery = z.infer<typeof listMembershipsQuerySchema>;
