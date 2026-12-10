import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { DELETE as cancelBookingRoute, GET as getBookingRoute } from "@/app/api/bookings/[id]/route";
import { GET as listBookingsRoute, POST as createBookingRoute } from "@/app/api/bookings/route";
import { PATCH as updateClassRoute } from "@/app/api/classes/[id]/route";
import { GET as getMembershipRoute } from "@/app/api/memberships/[id]/route";
import { GET as listMembershipsRoute } from "@/app/api/memberships/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as getUserRoute, PATCH as adminUpdateUserRoute } from "@/app/api/users/[id]/route";
import { PATCH as updateMeRoute } from "@/app/api/users/me/route";
import { getDb } from "@/db/client";
import { bookings, users } from "@/db/schema";
import type { BookingDto } from "@/services/bookings";
import { cancelBooking, getBooking } from "@/services/bookings";
import {
  createAuthedUser,
  createBookingRow,
  createGymClass,
  createMembership,
  DEFAULT_PASSWORD,
} from "../helpers/factories";
import { buildRequest, readBody, routeContext } from "../helpers/route";

type Authed = Awaited<ReturnType<typeof createAuthedUser>>;

let memberA: Authed;
let memberB: Authed;
let trainerA: Authed;
let trainerB: Authed;
let membershipB: string;
let classOfTrainerB: string;
let bookingB: string;

beforeEach(async () => {
  memberA = await createAuthedUser("MEMBER");
  memberB = await createAuthedUser("MEMBER");
  trainerA = await createAuthedUser("TRAINER");
  trainerB = await createAuthedUser("TRAINER");
  await createMembership(memberA.user.id);
  membershipB = (await createMembership(memberB.user.id)).id;
  classOfTrainerB = (await createGymClass(trainerB.user.id)).id;
  bookingB = (await createBookingRow(memberB.user.id, classOfTrainerB)).id;
});

async function bookingRow(id: string) {
  const [row] = await getDb().select().from(bookings).where(eq(bookings.id, id));
  return row;
}

describe("IDOR: members cannot reach other members' data", () => {
  it("1. Member A cannot view Member B's profile", async () => {
    const response = await getUserRoute(
      buildRequest(`/api/users/${memberB.user.id}`, { token: memberA.token }),
      routeContext({ id: memberB.user.id }),
    );
    expect(response.status).toBe(404);
    expect(JSON.stringify(await readBody(response))).not.toContain(memberB.user.email);
  });

  it("2. Member A cannot view Member B's membership (by id or by userId filter)", async () => {
    const byId = await getMembershipRoute(
      buildRequest(`/api/memberships/${membershipB}`, { token: memberA.token }),
      routeContext({ id: membershipB }),
    );
    expect(byId.status).toBe(404);

    const byFilter = await listMembershipsRoute(
      buildRequest(`/api/memberships?userId=${memberB.user.id}`, { token: memberA.token }),
    );
    expect(byFilter.status).toBe(403);
  });

  it("3. Member A cannot access Member B's bookings", async () => {
    const byId = await getBookingRoute(
      buildRequest(`/api/bookings/${bookingB}`, { token: memberA.token }),
      routeContext({ id: bookingB }),
    );
    expect(byId.status).toBe(404);

    // Filtering by B's class still only returns A's own bookings (none).
    const list = await listBookingsRoute(
      buildRequest(`/api/bookings?classId=${classOfTrainerB}`, { token: memberA.token }),
    );
    expect((await readBody<BookingDto[]>(list)).data).toEqual([]);

    // The service layer enforces the same scope without the route.
    await expect(getBooking(memberA.actor, bookingB)).rejects.toMatchObject({ status: 404 });
  });

  it("4. Member A cannot modify (cancel) Member B's booking", async () => {
    await expect(cancelBooking(memberA.actor, bookingB)).rejects.toMatchObject({ status: 404 });
    expect((await bookingRow(bookingB)).status).toBe("CONFIRMED");
  });

  it("5. Member A cannot delete Member B's booking", async () => {
    const before = await bookingRow(bookingB);
    const response = await cancelBookingRoute(
      buildRequest(`/api/bookings/${bookingB}`, { method: "DELETE", token: memberA.token }),
      routeContext({ id: bookingB }),
    );
    expect(response.status).toBe(404);
    // Indistinguishable from a booking that does not exist.
    const missing = "01a261a5-6f56-7b80-b2ce-6db445231235";
    const missingResponse = await cancelBookingRoute(
      buildRequest(`/api/bookings/${missing}`, { method: "DELETE", token: memberA.token }),
      routeContext({ id: missing }),
    );
    expect(await readBody(response)).toEqual(await readBody(missingResponse));
    expect(await bookingRow(bookingB)).toEqual(before);
  });

  it("cannot book on behalf of another member by sending memberId", async () => {
    const response = await createBookingRoute(
      buildRequest("/api/bookings", {
        method: "POST",
        token: memberA.token,
        body: { classId: classOfTrainerB, memberId: memberB.user.id },
      }),
    );
    expect(response.status).toBe(400);
    expect((await readBody(response)).error?.issues?.[0]?.message).toMatch(/memberId/);
    const rows = await getDb().select().from(bookings).where(eq(bookings.classId, classOfTrainerB));
    expect(rows).toHaveLength(1);
  });
});

describe("IDOR: privilege escalation through request data", () => {
  async function roleOf(id: string) {
    const [row] = await getDb().select({ role: users.role }).from(users).where(eq(users.id, id));
    return row.role;
  }

  it("6a. a role field in the profile update is rejected and the role is unchanged", async () => {
    const response = await updateMeRoute(
      buildRequest("/api/users/me", {
        method: "PATCH",
        token: memberA.token,
        body: { fullName: "Mallory", role: "ADMIN" },
      }),
    );
    expect(response.status).toBe(400);
    expect(await roleOf(memberA.user.id)).toBe("MEMBER");
  });

  it("6b. a role field at registration is rejected", async () => {
    const response = await registerRoute(
      buildRequest("/api/auth/register", {
        method: "POST",
        body: { fullName: "Mallory", email: "mallory@example.com", password: DEFAULT_PASSWORD, role: "ADMIN" },
      }),
    );
    expect(response.status).toBe(400);
    const rows = await getDb().select().from(users).where(eq(users.email, "mallory@example.com"));
    expect(rows).toHaveLength(0);
  });

  it("6c. a member cannot use the admin endpoint to promote themselves", async () => {
    const response = await adminUpdateUserRoute(
      buildRequest(`/api/users/${memberA.user.id}`, {
        method: "PATCH",
        token: memberA.token,
        body: { role: "ADMIN" },
      }),
      routeContext({ id: memberA.user.id }),
    );
    expect(response.status).toBe(403);
    expect(await roleOf(memberA.user.id)).toBe("MEMBER");
  });
});

describe("IDOR: trainers stay within their assigned scope", () => {
  it("7a. a trainer cannot read or cancel bookings of another trainer's class", async () => {
    const read = await getBookingRoute(
      buildRequest(`/api/bookings/${bookingB}`, { token: trainerA.token }),
      routeContext({ id: bookingB }),
    );
    expect(read.status).toBe(404);

    const list = await listBookingsRoute(
      buildRequest(`/api/bookings?classId=${classOfTrainerB}`, { token: trainerA.token }),
    );
    expect((await readBody<BookingDto[]>(list)).data).toEqual([]);

    const cancel = await cancelBookingRoute(
      buildRequest(`/api/bookings/${bookingB}`, { method: "DELETE", token: trainerA.token }),
      routeContext({ id: bookingB }),
    );
    expect(cancel.status).toBe(404);
    expect((await bookingRow(bookingB)).status).toBe("CONFIRMED");
  });

  it("7b. a trainer cannot edit another trainer's class or take it over", async () => {
    const edit = await updateClassRoute(
      buildRequest(`/api/classes/${classOfTrainerB}`, {
        method: "PATCH",
        token: trainerA.token,
        body: { capacity: 1 },
      }),
      routeContext({ id: classOfTrainerB }),
    );
    expect(edit.status).toBe(403);

    const reassignOwn = await updateClassRoute(
      buildRequest(`/api/classes/${classOfTrainerB}`, {
        method: "PATCH",
        token: trainerB.token,
        body: { trainerId: trainerA.user.id },
      }),
      routeContext({ id: classOfTrainerB }),
    );
    expect(reassignOwn.status).toBe(403);
  });

  it("7c. a trainer cannot read member profiles or memberships", async () => {
    const profile = await getUserRoute(
      buildRequest(`/api/users/${memberB.user.id}`, { token: trainerB.token }),
      routeContext({ id: memberB.user.id }),
    );
    expect(profile.status).toBe(404);

    const membership = await getMembershipRoute(
      buildRequest(`/api/memberships/${membershipB}`, { token: trainerB.token }),
      routeContext({ id: membershipB }),
    );
    expect(membership.status).toBe(403);
  });
});
