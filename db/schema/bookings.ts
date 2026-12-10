import { sql } from "drizzle-orm";
import { index, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { primaryId, timestamps } from "./columns";
import { bookingStatusEnum } from "./enums";
import { gymClasses } from "./gym-classes";
import { users } from "./users";

export const bookings = pgTable(
  "bookings",
  {
    id: primaryId(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => gymClasses.id, { onDelete: "restrict" }),
    status: bookingStatusEnum("status").notNull().default("CONFIRMED"),
    bookedAt: timestamp("booked_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    // Member booking history, newest first; also serves member_id lookups and the FK.
    index("bookings_member_id_created_at_idx").on(t.memberId, t.createdAt),
    // Class roster and capacity counts (class_id = ? AND status = 'CONFIRMED'); serves the FK.
    index("bookings_class_id_status_idx").on(t.classId, t.status),
    // At most one active booking per member and class; cancelled rows do not block rebooking.
    uniqueIndex("bookings_active_member_class_key")
      .on(t.memberId, t.classId)
      .where(sql`${t.status} = 'CONFIRMED'`),
  ],
);

export type BookingRow = typeof bookings.$inferSelect;
