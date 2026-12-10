import { relations } from "drizzle-orm";
import { bookings } from "./bookings";
import { gymClasses } from "./gym-classes";
import { memberships } from "./memberships";
import { users } from "./users";

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
  bookings: many(bookings),
  taughtClasses: many(gymClasses),
}));

export const membershipsRelations = relations(memberships, ({ one }) => ({
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
}));

export const gymClassesRelations = relations(gymClasses, ({ one, many }) => ({
  trainer: one(users, { fields: [gymClasses.trainerId], references: [users.id] }),
  bookings: many(bookings),
}));

export const bookingsRelations = relations(bookings, ({ one }) => ({
  member: one(users, { fields: [bookings.memberId], references: [users.id] }),
  gymClass: one(gymClasses, { fields: [bookings.classId], references: [gymClasses.id] }),
}));
