import "server-only";
import { and, count, desc, eq, gte, inArray, lte, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { bookings, gymClasses, memberships, users, type BookingRow } from "@/db/schema";
import { authorize, type Actor } from "@/lib/authorization/policy";
import {
  BadRequestError,
  ConflictError,
  getPgError,
  NotFoundError,
  PG_UNIQUE_VIOLATION,
} from "@/lib/errors";
import type { CreateBookingInput, ListBookingsQuery } from "@/lib/validation/bookings";

export type BookingDto = BookingRow;

/**
 * Ownership / assignment scope for every booking query:
 * ADMIN: all bookings; TRAINER: bookings for classes they teach; MEMBER: their own.
 */
function bookingScope(actor: Actor): SQL | undefined {
  switch (actor.role) {
    case "ADMIN":
      return undefined;
    case "TRAINER":
      return inArray(
        bookings.classId,
        getDb()
          .select({ id: gymClasses.id })
          .from(gymClasses)
          .where(eq(gymClasses.trainerId, actor.id)),
      );
    case "MEMBER":
      return eq(bookings.memberId, actor.id);
  }
}

export async function listBookings(actor: Actor, query: ListBookingsQuery): Promise<BookingDto[]> {
  authorize(actor, "bookings:read");
  const filters: (SQL | undefined)[] = [bookingScope(actor)];
  if (query.classId) filters.push(eq(bookings.classId, query.classId));
  if (query.status) filters.push(eq(bookings.status, query.status));
  return getDb()
    .select()
    .from(bookings)
    .where(and(...filters))
    .orderBy(desc(bookings.createdAt))
    .limit(query.limit)
    .offset(query.offset);
}

export async function getBooking(actor: Actor, bookingId: string): Promise<BookingDto> {
  authorize(actor, "bookings:read");
  // Never `WHERE id = ?` alone: the scope is part of the same query, so a
  // booking outside the caller's scope is indistinguishable from a missing one.
  const [booking] = await getDb()
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), bookingScope(actor)))
    .limit(1);
  if (!booking) throw new NotFoundError();
  return booking;
}

export async function createBooking(actor: Actor, input: CreateBookingInput): Promise<BookingDto> {
  authorize(actor, "bookings:create");

  let memberId: string;
  if (actor.role === "ADMIN") {
    if (!input.memberId) throw new BadRequestError("MEMBER_REQUIRED", "memberId is required.");
    const [member] = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.memberId), eq(users.role, "MEMBER"), eq(users.status, "ACTIVE")))
      .limit(1);
    if (!member) {
      throw new BadRequestError("INVALID_MEMBER", "memberId must refer to an active member.");
    }
    memberId = member.id;
  } else {
    // Identity comes from the session only.
    memberId = actor.id;
  }

  try {
    return await getDb().transaction(async (tx) => {
      // Lock the class row: concurrent bookings for this class run one at a time,
      // so the capacity check and the insert cannot interleave.
      const [gymClass] = await tx
        .select()
        .from(gymClasses)
        .where(eq(gymClasses.id, input.classId))
        .for("update");
      if (!gymClass) throw new NotFoundError();
      if (gymClass.status !== "SCHEDULED" || gymClass.startsAt.getTime() <= Date.now()) {
        throw new ConflictError("CLASS_NOT_BOOKABLE", "This class is not open for booking.");
      }

      // Membership must be ACTIVE and cover the class date (UTC calendar date).
      const classDate = gymClass.startsAt.toISOString().slice(0, 10);
      const [membership] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, memberId),
            eq(memberships.status, "ACTIVE"),
            lte(memberships.startDate, classDate),
            gte(memberships.endDate, classDate),
          ),
        )
        .limit(1);
      if (!membership) {
        throw new ConflictError(
          "MEMBERSHIP_REQUIRED",
          "An active membership covering the class date is required.",
        );
      }

      const [existing] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(
          and(
            eq(bookings.memberId, memberId),
            eq(bookings.classId, gymClass.id),
            eq(bookings.status, "CONFIRMED"),
          ),
        )
        .limit(1);
      if (existing) throw new ConflictError("ALREADY_BOOKED", "You already have a booking for this class.");

      const [{ confirmed }] = await tx
        .select({ confirmed: count() })
        .from(bookings)
        .where(and(eq(bookings.classId, gymClass.id), eq(bookings.status, "CONFIRMED")));
      if (confirmed >= gymClass.capacity) {
        throw new ConflictError("CLASS_FULL", "This class is full.");
      }

      const [booking] = await tx
        .insert(bookings)
        .values({ memberId, classId: gymClass.id })
        .returning();
      return booking;
    });
  } catch (error) {
    // Backstop: the partial unique index rejects duplicates even if the check above is bypassed.
    if (getPgError(error)?.code === PG_UNIQUE_VIOLATION) {
      throw new ConflictError("ALREADY_BOOKED", "You already have a booking for this class.");
    }
    throw error;
  }
}

/** Soft cancel. Scoped like reads: out-of-scope bookings are reported as 404. */
export async function cancelBooking(actor: Actor, bookingId: string): Promise<BookingDto> {
  authorize(actor, "bookings:cancel");
  const scope = bookingScope(actor);
  const [cancelled] = await getDb()
    .update(bookings)
    .set({ status: "CANCELLED", cancelledAt: new Date() })
    .where(and(eq(bookings.id, bookingId), scope, eq(bookings.status, "CONFIRMED")))
    .returning();
  if (cancelled) return cancelled;

  const [visible] = await getDb()
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), scope))
    .limit(1);
  if (visible) throw new ConflictError("ALREADY_CANCELLED", "This booking is already cancelled.");
  throw new NotFoundError();
}
