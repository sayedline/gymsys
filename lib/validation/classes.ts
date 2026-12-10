import { z } from "zod";
import { classStatusEnum } from "@/db/schema/enums";
import { CLASS_MAX_CAPACITY } from "@/db/schema/gym-classes";
import { isoDateTimeSchema, paginationShape, uuidSchema } from "./common";

const nameSchema = z.string().trim().min(1).max(120);
const descriptionSchema = z.string().trim().max(2000);
const capacitySchema = z.int().min(1).max(CLASS_MAX_CAPACITY);

const isDate = (value: unknown): value is Date => value instanceof Date;

export const createClassSchema = z
  .strictObject({
    name: nameSchema,
    description: descriptionSchema.optional(),
    // Required for ADMIN; a TRAINER may omit it (defaults to themselves).
    trainerId: uuidSchema.optional(),
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    capacity: capacitySchema,
  })
  // Zod 4 can run object refinements after a field already failed, so guard the types.
  .refine((value) => !(isDate(value.startsAt) && isDate(value.endsAt)) || value.endsAt > value.startsAt, {
    error: "endsAt must be after startsAt.",
    path: ["endsAt"],
  })
  .refine((value) => !isDate(value.startsAt) || value.startsAt.getTime() > Date.now(), {
    error: "startsAt must be in the future.",
    path: ["startsAt"],
  });
export type CreateClassInput = z.infer<typeof createClassSchema>;

export const updateClassSchema = z
  .strictObject({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
    trainerId: uuidSchema.optional(),
    startsAt: isoDateTimeSchema.optional(),
    endsAt: isoDateTimeSchema.optional(),
    capacity: capacitySchema.optional(),
    status: z.enum(classStatusEnum.enumValues).optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    error: "Provide at least one field to update.",
  });
export type UpdateClassInput = z.infer<typeof updateClassSchema>;

export const listClassesQuerySchema = z.strictObject({
  ...paginationShape,
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  trainerId: uuidSchema.optional(),
  status: z.enum(classStatusEnum.enumValues).optional(),
});
export type ListClassesQuery = z.infer<typeof listClassesQuerySchema>;
