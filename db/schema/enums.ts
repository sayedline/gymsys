import { pgEnum } from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["ADMIN", "TRAINER", "MEMBER"]);
export const userStatusEnum = pgEnum("user_status", ["ACTIVE", "INACTIVE", "SUSPENDED"]);

// Assumption for Phase 1: a fixed set of plans. A plans table (pricing, duration) is deferred.
export const membershipPlanEnum = pgEnum("membership_plan", ["MONTHLY", "QUARTERLY", "ANNUAL"]);
export const membershipStatusEnum = pgEnum("membership_status", [
  "PENDING",
  "ACTIVE",
  "EXPIRED",
  "CANCELLED",
]);

export const classStatusEnum = pgEnum("class_status", ["SCHEDULED", "CANCELLED", "COMPLETED"]);
export const bookingStatusEnum = pgEnum("booking_status", ["CONFIRMED", "CANCELLED"]);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type UserStatus = (typeof userStatusEnum.enumValues)[number];
export type MembershipPlan = (typeof membershipPlanEnum.enumValues)[number];
export type MembershipStatus = (typeof membershipStatusEnum.enumValues)[number];
export type ClassStatus = (typeof classStatusEnum.enumValues)[number];
export type BookingStatus = (typeof bookingStatusEnum.enumValues)[number];
