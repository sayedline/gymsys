import { randomUUID } from "node:crypto";
import { getDb } from "@/db/client";
import {
  bookings,
  gymClasses,
  memberships,
  users,
  type BookingStatus,
  type ClassStatus,
  type MembershipStatus,
  type UserRole,
  type UserStatus,
} from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import type { Actor } from "@/lib/authorization/policy";

export const DEFAULT_PASSWORD = "correct-horse-battery-staple";

// Argon2id is deliberately slow; hash the shared default password once per file.
let defaultHash: Promise<string> | undefined;

export async function createUser(
  overrides: Partial<{
    role: UserRole;
    status: UserStatus;
    email: string;
    fullName: string;
    password: string;
  }> = {},
) {
  const password = overrides.password ?? DEFAULT_PASSWORD;
  const passwordHash = overrides.password
    ? await hashPassword(password)
    : await (defaultHash ??= hashPassword(DEFAULT_PASSWORD));
  const [user] = await getDb()
    .insert(users)
    .values({
      fullName: overrides.fullName ?? "Test User",
      email: overrides.email ?? `user-${randomUUID()}@example.com`,
      passwordHash,
      role: overrides.role ?? "MEMBER",
      status: overrides.status ?? "ACTIVE",
    })
    .returning();
  return { ...user, password };
}

/** A user with a live session, ready to call routes or services. */
export async function createAuthedUser(role: UserRole) {
  const user = await createUser({ role });
  const { token } = await createSession(user.id);
  const actor: Actor = { id: user.id, role: user.role };
  return { user, token, actor };
}

/** YYYY-MM-DD for today (UTC) plus an offset in days. */
export function isoDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

export async function createMembership(
  userId: string,
  overrides: Partial<{ status: MembershipStatus; startDate: string; endDate: string }> = {},
) {
  const [membership] = await getDb()
    .insert(memberships)
    .values({
      userId,
      plan: "MONTHLY",
      startDate: overrides.startDate ?? isoDate(-30),
      endDate: overrides.endDate ?? isoDate(60),
      status: overrides.status ?? "ACTIVE",
    })
    .returning();
  return membership;
}

export async function createGymClass(
  trainerId: string,
  overrides: Partial<{ startsAt: Date; endsAt: Date; capacity: number; status: ClassStatus }> = {},
) {
  const startsAt = overrides.startsAt ?? new Date(Date.now() + 2 * 86_400_000);
  const [gymClass] = await getDb()
    .insert(gymClasses)
    .values({
      name: "Strength Basics",
      trainerId,
      startsAt,
      endsAt: overrides.endsAt ?? new Date(startsAt.getTime() + 60 * 60_000),
      capacity: overrides.capacity ?? 10,
      status: overrides.status ?? "SCHEDULED",
    })
    .returning();
  return gymClass;
}

export async function createBookingRow(
  memberId: string,
  classId: string,
  status: BookingStatus = "CONFIRMED",
) {
  const [booking] = await getDb()
    .insert(bookings)
    .values({ memberId, classId, status, cancelledAt: status === "CANCELLED" ? new Date() : null })
    .returning();
  return booking;
}
