import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { PATCH as updateClassRoute } from "@/app/api/classes/[id]/route";
import { POST as createBookingRoute } from "@/app/api/bookings/route";
import { getDb } from "@/db/client";
import { bookings, gymClasses } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { cancelBooking, createBooking } from "@/services/bookings";
import {
  createAuthedUser,
  createBookingRow,
  createGymClass,
  createMembership,
  isoDate,
} from "../helpers/factories";
import { buildRequest, readBody, routeContext } from "../helpers/route";

type Authed = Awaited<ReturnType<typeof createAuthedUser>>;

let trainer: Authed;

beforeEach(async () => {
  trainer = await createAuthedUser("TRAINER");
});

async function memberWithMembership() {
  const member = await createAuthedUser("MEMBER");
  await createMembership(member.user.id);
  return member;
}

async function confirmedCount(classId: string) {
  const rows = await getDb()
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.classId, classId), eq(bookings.status, "CONFIRMED")));
  return rows.length;
}

function conflictCode(result: PromiseSettledResult<unknown>) {
  return result.status === "rejected" && result.reason instanceof AppError ? result.reason.code : undefined;
}

describe("capacity under concurrency", () => {
  it("never overbooks: 6 simultaneous bookings for 3 places -> exactly 3 confirmed", async () => {
    const gymClass = await createGymClass(trainer.user.id, { capacity: 3 });
    const members = await Promise.all(Array.from({ length: 6 }, () => memberWithMembership()));

    const results = await Promise.allSettled(
      members.map((member) => createBooking(member.actor, { classId: gymClass.id })),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    expect(results.filter((result) => conflictCode(result) === "CLASS_FULL")).toHaveLength(3);
    expect(await confirmedCount(gymClass.id)).toBe(3);
  });

  it("a member double-submitting gets exactly one booking", async () => {
    const gymClass = await createGymClass(trainer.user.id);
    const member = await memberWithMembership();

    const results = await Promise.allSettled([
      createBooking(member.actor, { classId: gymClass.id }),
      createBooking(member.actor, { classId: gymClass.id }),
      createBooking(member.actor, { classId: gymClass.id }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => conflictCode(result) === "ALREADY_BOOKED")).toHaveLength(2);
    expect(await confirmedCount(gymClass.id)).toBe(1);
  });

  it("a cancelled place can be taken again", async () => {
    const gymClass = await createGymClass(trainer.user.id, { capacity: 1 });
    const first = await memberWithMembership();
    const second = await memberWithMembership();
    const booking = await createBooking(first.actor, { classId: gymClass.id });

    await expect(createBooking(second.actor, { classId: gymClass.id })).rejects.toMatchObject({
      code: "CLASS_FULL",
    });
    await cancelBooking(first.actor, booking.id);
    await expect(createBooking(second.actor, { classId: gymClass.id })).resolves.toMatchObject({
      status: "CONFIRMED",
    });
  });
});

describe("booking rules", () => {
  async function book(member: Authed, classId: string) {
    const response = await createBookingRoute(
      buildRequest("/api/bookings", { method: "POST", token: member.token, body: { classId } }),
    );
    return { status: response.status, code: (await readBody(response)).error?.code };
  }

  it("requires an ACTIVE membership covering the class date", async () => {
    const gymClass = await createGymClass(trainer.user.id);

    const noMembership = await createAuthedUser("MEMBER");
    expect(await book(noMembership, gymClass.id)).toEqual({ status: 409, code: "MEMBERSHIP_REQUIRED" });

    const expired = await createAuthedUser("MEMBER");
    await createMembership(expired.user.id, { startDate: isoDate(-60), endDate: isoDate(-1) });
    expect(await book(expired, gymClass.id)).toEqual({ status: 409, code: "MEMBERSHIP_REQUIRED" });

    const pending = await createAuthedUser("MEMBER");
    await createMembership(pending.user.id, { status: "PENDING" });
    expect(await book(pending, gymClass.id)).toEqual({ status: 409, code: "MEMBERSHIP_REQUIRED" });

    const cancelled = await createAuthedUser("MEMBER");
    await createMembership(cancelled.user.id, { status: "CANCELLED" });
    expect(await book(cancelled, gymClass.id)).toEqual({ status: 409, code: "MEMBERSHIP_REQUIRED" });

    const startsLater = await createAuthedUser("MEMBER");
    await createMembership(startsLater.user.id, { startDate: isoDate(5), endDate: isoDate(40) });
    expect(await book(startsLater, gymClass.id)).toEqual({ status: 409, code: "MEMBERSHIP_REQUIRED" });

    const valid = await memberWithMembership();
    expect((await book(valid, gymClass.id)).status).toBe(201);
  });

  it("rejects past, cancelled and full classes, and unknown class ids", async () => {
    const member = await memberWithMembership();

    const past = await createGymClass(trainer.user.id);
    await getDb()
      .update(gymClasses)
      .set({ startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 3_600_000) })
      .where(eq(gymClasses.id, past.id));
    expect(await book(member, past.id)).toEqual({ status: 409, code: "CLASS_NOT_BOOKABLE" });

    const cancelled = await createGymClass(trainer.user.id, { status: "CANCELLED" });
    expect(await book(member, cancelled.id)).toEqual({ status: 409, code: "CLASS_NOT_BOOKABLE" });

    const full = await createGymClass(trainer.user.id, { capacity: 1 });
    await createBookingRow((await memberWithMembership()).user.id, full.id);
    expect(await book(member, full.id)).toEqual({ status: 409, code: "CLASS_FULL" });

    expect(await book(member, "01a261a5-6f56-7b80-b2ce-6db445231235")).toEqual({
      status: 404,
      code: "NOT_FOUND",
    });
    expect(await book(member, "not-a-uuid")).toEqual({ status: 400, code: "VALIDATION_FAILED" });
  });

  it("cancelling an already cancelled booking is a 409, not a silent success", async () => {
    const gymClass = await createGymClass(trainer.user.id);
    const member = await memberWithMembership();
    const booking = await createBooking(member.actor, { classId: gymClass.id });
    await cancelBooking(member.actor, booking.id);
    await expect(cancelBooking(member.actor, booking.id)).rejects.toMatchObject({
      code: "ALREADY_CANCELLED",
    });
  });
});

describe("class updates that affect bookings", () => {
  it("refuses to cut capacity below the confirmed bookings", async () => {
    const gymClass = await createGymClass(trainer.user.id, { capacity: 5 });
    for (let i = 0; i < 3; i++) await createBookingRow((await memberWithMembership()).user.id, gymClass.id);

    const patch = (capacity: number) =>
      updateClassRoute(
        buildRequest(`/api/classes/${gymClass.id}`, { method: "PATCH", token: trainer.token, body: { capacity } }),
        routeContext({ id: gymClass.id }),
      );

    const tooSmall = await patch(2);
    expect(tooSmall.status).toBe(409);
    expect((await readBody(tooSmall)).error?.code).toBe("CAPACITY_BELOW_BOOKINGS");
    expect((await patch(3)).status).toBe(200);
  });

  it("rejects a schedule change that ends before it starts", async () => {
    const gymClass = await createGymClass(trainer.user.id);
    const response = await updateClassRoute(
      buildRequest(`/api/classes/${gymClass.id}`, {
        method: "PATCH",
        token: trainer.token,
        body: { endsAt: new Date(gymClass.startsAt.getTime() - 60_000).toISOString() },
      }),
      routeContext({ id: gymClass.id }),
    );
    expect(response.status).toBe(400);
    expect((await readBody(response)).error?.code).toBe("INVALID_SCHEDULE");
  });

  it("cancelling a class cancels its confirmed bookings in the same transaction", async () => {
    const gymClass = await createGymClass(trainer.user.id);
    for (let i = 0; i < 2; i++) await createBookingRow((await memberWithMembership()).user.id, gymClass.id);

    const response = await updateClassRoute(
      buildRequest(`/api/classes/${gymClass.id}`, {
        method: "PATCH",
        token: trainer.token,
        body: { status: "CANCELLED" },
      }),
      routeContext({ id: gymClass.id }),
    );
    expect(response.status).toBe(200);
    expect(await confirmedCount(gymClass.id)).toBe(0);
    const rows = await getDb().select().from(bookings).where(eq(bookings.classId, gymClass.id));
    expect(rows.every((row) => row.status === "CANCELLED" && row.cancelledAt !== null)).toBe(true);
  });
});
