import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { primaryId, timestamps } from "./columns";
import { userRoleEnum, userStatusEnum } from "./enums";

export const users = pgTable(
  "users",
  {
    id: primaryId(),
    fullName: varchar("full_name", { length: 120 }).notNull(),
    // Stored normalized (trimmed, lower-case); enforced by users_email_normalized_chk.
    email: varchar("email", { length: 254 }).notNull(),
    // Argon2id PHC string. Never selected into API responses.
    passwordHash: text("password_hash").notNull(),
    role: userRoleEnum("role").notNull().default("MEMBER"),
    status: userStatusEnum("status").notNull().default("ACTIVE"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("users_email_key").on(t.email),
    index("users_role_idx").on(t.role),
    check("users_email_normalized_chk", sql`${t.email} = lower(btrim(${t.email}))`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
