import { sql } from "drizzle-orm";
import { check, date, index, pgTable, uuid } from "drizzle-orm/pg-core";
import { primaryId, timestamps } from "./columns";
import { membershipPlanEnum, membershipStatusEnum } from "./enums";
import { users } from "./users";

export const memberships = pgTable(
  "memberships",
  {
    id: primaryId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    plan: membershipPlanEnum("plan").notNull(),
    // Calendar dates (no time zone); mode "string" keeps them as YYYY-MM-DD.
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    status: membershipStatusEnum("status").notNull().default("PENDING"),
    ...timestamps(),
  },
  (t) => [
    // Leading user_id also serves plain user_id lookups and the FK, so no separate index.
    index("memberships_user_id_status_idx").on(t.userId, t.status),
    check("memberships_date_range_chk", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

export type MembershipRow = typeof memberships.$inferSelect;
