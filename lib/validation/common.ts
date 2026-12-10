import { z } from "zod";

export const uuidSchema = z.uuid({ error: "Must be a valid UUID." });

export const idParamsSchema = z.strictObject({ id: uuidSchema });

/** Trimmed and lower-cased before format validation; matches the DB CHECK constraint. */
export const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Must be a valid email address." }).max(254));

export const newPasswordSchema = z
  .string({ error: "Password is required." })
  .min(12, { error: "Password must be at least 12 characters." })
  .max(128, { error: "Password must be at most 128 characters." });

export const fullNameSchema = z
  .string({ error: "Full name is required." })
  .trim()
  .min(1, { error: "Full name is required." })
  .max(120, { error: "Full name must be at most 120 characters." });

export const isoDateSchema = z.iso.date({ error: "Must be a date in YYYY-MM-DD format." });

export const isoDateTimeSchema = z.iso
  .datetime({ offset: true, error: "Must be an ISO 8601 date-time with a time zone." })
  .transform((value) => new Date(value));

export const paginationShape = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
};

export const paginationSchema = z.strictObject(paginationShape);
export type Pagination = z.infer<typeof paginationSchema>;
