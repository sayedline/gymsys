import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { primaryId, timestamps } from "./columns";
import { classStatusEnum } from "./enums";
import { users } from "./users";

export const CLASS_MAX_CAPACITY = 500;

export const gymClasses = pgTable(
  "gym_classes",
  {
    id: primaryId(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    trainerId: uuid("trainer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    capacity: integer("capacity").notNull(),
    status: classStatusEnum("status").notNull().default("SCHEDULED"),
    ...timestamps(),
  },
  (t) => [
    // Equality (trainer) first, then range/sort (time): a trainer's schedule in order.
    // Also serves plain trainer_id lookups and the FK.
    index("gym_classes_trainer_id_starts_at_idx").on(t.trainerId, t.startsAt),
    index("gym_classes_starts_at_idx").on(t.startsAt),
    check("gym_classes_time_range_chk", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "gym_classes_capacity_chk",
      sql`${t.capacity} BETWEEN 1 AND ${sql.raw(String(CLASS_MAX_CAPACITY))}`,
    ),
  ],
);

export type GymClassRow = typeof gymClasses.$inferSelect;
