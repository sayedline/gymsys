import { z } from "zod";
import { bookingStatusEnum } from "@/db/schema/enums";
import { paginationShape, uuidSchema } from "./common";

/** MEMBER bookings are always for the caller: a `memberId` field is rejected. */
export const memberCreateBookingSchema = z.strictObject({ classId: uuidSchema });

/** ADMIN books on behalf of a member. */
export const adminCreateBookingSchema = z.strictObject({
  classId: uuidSchema,
  memberId: uuidSchema,
});

export type CreateBookingInput = { classId: string; memberId?: string };

export const listBookingsQuerySchema = z.strictObject({
  ...paginationShape,
  classId: uuidSchema.optional(),
  status: z.enum(bookingStatusEnum.enumValues).optional(),
});
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
