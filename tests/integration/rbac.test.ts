import { beforeEach, describe, expect, it } from "vitest";
import { DELETE as cancelBookingRoute } from "@/app/api/bookings/[id]/route";
import { GET as listBookingsRoute, POST as createBookingRoute } from "@/app/api/bookings/route";
import { PATCH as updateClassRoute } from "@/app/api/classes/[id]/route";
import { GET as listClassesRoute, POST as createClassRoute } from "@/app/api/classes/route";
import { GET as listMembershipsRoute, POST as createMembershipRoute } from "@/app/api/memberships/route";
import { PATCH as adminUpdateUserRoute } from "@/app/api/users/[id]/route";
import { GET as meRoute } from "@/app/api/users/me/route";
import { GET as listUsersRoute } from "@/app/api/users/route";
import type { UserRole } from "@/db/schema";
import type { BookingDto } from "@/services/bookings";
import type { MembershipDto } from "@/services/memberships";
import type { UserDto } from "@/services/users";
import {
  createAuthedUser,
  createBookingRow,
  createGymClass,
  createMembership,
} from "../helpers/factories";
import { buildRequest, readBody, routeContext } from "../helpers/route";

type Authed = Awaited<ReturnType<typeof createAuthedUser>>;

let admin: Authed;
let trainer: Authed;
let otherTrainer: Authed;
let member: Authed;
let classId: string;
let bookingId: string;

beforeEach(async () => {
  admin = await createAuthedUser("ADMIN");
  trainer = await createAuthedUser("TRAINER");
  otherTrainer = await createAuthedUser("TRAINER");
  member = await createAuthedUser("MEMBER");
  await createMembership(member.user.id);
  const gymClass = await createGymClass(trainer.user.id);
  classId = gymClass.id;
  bookingId = (await createBookingRow(member.user.id, classId)).id;
});

const tokenFor = (role: UserRole) =>
  ({ ADMIN: admin.token, TRAINER: trainer.token, MEMBER: member.token })[role];

const futureClass = (extra: Record<string, unknown> = {}) => {
  const startsAt = new Date(Date.now() + 3 * 86_400_000);
  return {
    name: "Mobility",
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
    capacity: 8,
    ...extra,
  };
};

describe("users", () => {
  it.each([
    ["ADMIN", 200],
    ["TRAINER", 403],
    ["MEMBER", 403],
  ] as const)("GET /api/users as %s -> %i", async (role, status) => {
    const response = await listUsersRoute(buildRequest("/api/users", { token: tokenFor(role) }));
    expect(response.status).toBe(status);
  });

  it.each(["ADMIN", "TRAINER", "MEMBER"] as const)("every role can view its own profile (%s)", async (role) => {
    const response = await meRoute(buildRequest("/api/users/me", { token: tokenFor(role) }));
    expect(response.status).toBe(200);
    const self = { ADMIN: admin, TRAINER: trainer, MEMBER: member }[role];
    expect((await readBody<UserDto>(response)).data?.id).toBe(self.user.id);
  });

  it.each([
    ["ADMIN", 200],
    ["TRAINER", 403],
    ["MEMBER", 403],
  ] as const)("PATCH /api/users/:id (role change) as %s -> %i", async (role, status) => {
    const response = await adminUpdateUserRoute(
      buildRequest(`/api/users/${otherTrainer.user.id}`, {
        method: "PATCH",
        token: tokenFor(role),
        body: { status: "SUSPENDED" },
      }),
      routeContext({ id: otherTrainer.user.id }),
    );
    expect(response.status).toBe(status);
  });

  it("an admin cannot change their own role or status", async () => {
    const response = await adminUpdateUserRoute(
      buildRequest(`/api/users/${admin.user.id}`, {
        method: "PATCH",
        token: admin.token,
        body: { role: "MEMBER" },
      }),
      routeContext({ id: admin.user.id }),
    );
    expect(response.status).toBe(403);
    expect((await readBody(response)).error?.code).toBe("SELF_MODIFICATION");
  });
});

describe("memberships", () => {
  it("ADMIN lists all, MEMBER lists only their own, TRAINER is forbidden", async () => {
    const otherMember = await createAuthedUser("MEMBER");
    await createMembership(otherMember.user.id);

    const asAdmin = await readBody<MembershipDto[]>(
      await listMembershipsRoute(buildRequest("/api/memberships", { token: admin.token })),
    );
    expect(asAdmin.data).toHaveLength(2);

    const asMember = await readBody<MembershipDto[]>(
      await listMembershipsRoute(buildRequest("/api/memberships", { token: member.token })),
    );
    expect(asMember.data?.map((row) => row.userId)).toEqual([member.user.id]);

    const asTrainer = await listMembershipsRoute(buildRequest("/api/memberships", { token: trainer.token }));
    expect(asTrainer.status).toBe(403);
  });

  it.each([
    ["ADMIN", 201],
    ["TRAINER", 403],
    ["MEMBER", 403],
  ] as const)("POST /api/memberships as %s -> %i", async (role, status) => {
    const response = await createMembershipRoute(
      buildRequest("/api/memberships", {
        method: "POST",
        token: tokenFor(role),
        body: { userId: member.user.id, plan: "ANNUAL", startDate: "2027-01-01", endDate: "2027-12-31" },
      }),
    );
    expect(response.status).toBe(status);
  });
});

describe("gym classes", () => {
  it.each(["ADMIN", "TRAINER", "MEMBER"] as const)("%s can view the timetable", async (role) => {
    const response = await listClassesRoute(buildRequest("/api/classes", { token: tokenFor(role) }));
    expect(response.status).toBe(200);
    expect((await readBody<unknown[]>(response)).data).toHaveLength(1);
  });

  it("ADMIN creates a class for a trainer; TRAINER only for themselves; MEMBER cannot", async () => {
    const asAdmin = await createClassRoute(
      buildRequest("/api/classes", {
        method: "POST",
        token: admin.token,
        body: futureClass({ trainerId: trainer.user.id }),
      }),
    );
    expect(asAdmin.status).toBe(201);

    const asTrainer = await createClassRoute(
      buildRequest("/api/classes", { method: "POST", token: trainer.token, body: futureClass() }),
    );
    expect(asTrainer.status).toBe(201);
    expect((await readBody<{ trainerId: string }>(asTrainer)).data?.trainerId).toBe(trainer.user.id);

    const forOtherTrainer = await createClassRoute(
      buildRequest("/api/classes", {
        method: "POST",
        token: trainer.token,
        body: futureClass({ trainerId: otherTrainer.user.id }),
      }),
    );
    expect(forOtherTrainer.status).toBe(403);

    const asMember = await createClassRoute(
      buildRequest("/api/classes", { method: "POST", token: member.token, body: futureClass() }),
    );
    expect(asMember.status).toBe(403);
  });

  it("ADMIN cannot assign a class to a non-trainer", async () => {
    const response = await createClassRoute(
      buildRequest("/api/classes", {
        method: "POST",
        token: admin.token,
        body: futureClass({ trainerId: member.user.id }),
      }),
    );
    expect(response.status).toBe(400);
    expect((await readBody(response)).error?.code).toBe("INVALID_TRAINER");
  });

  it.each([
    ["ADMIN", () => admin.token, 200],
    ["assigned TRAINER", () => trainer.token, 200],
    ["other TRAINER", () => otherTrainer.token, 403],
    ["MEMBER", () => member.token, 403],
  ] as const)("PATCH /api/classes/:id as %s -> %i", async (_label, token, status) => {
    const response = await updateClassRoute(
      buildRequest(`/api/classes/${classId}`, { method: "PATCH", token: token(), body: { name: "Renamed" } }),
      routeContext({ id: classId }),
    );
    expect(response.status).toBe(status);
  });
});

describe("bookings", () => {
  it("visibility: ADMIN all, TRAINER their classes, MEMBER their own", async () => {
    const otherMember = await createAuthedUser("MEMBER");
    const otherClass = await createGymClass(otherTrainer.user.id);
    await createBookingRow(otherMember.user.id, otherClass.id);

    const ids = async (token: string) =>
      (await readBody<BookingDto[]>(await listBookingsRoute(buildRequest("/api/bookings", { token }))))
        .data?.map((booking) => booking.id) ?? [];

    expect(await ids(admin.token)).toHaveLength(2);
    expect(await ids(trainer.token)).toEqual([bookingId]);
    expect(await ids(member.token)).toEqual([bookingId]);
    expect(await ids(otherTrainer.token)).not.toContain(bookingId);
  });

  it("MEMBER books for themselves; ADMIN books for a member; TRAINER cannot book", async () => {
    const secondClass = await createGymClass(trainer.user.id);
    const asMember = await createBookingRoute(
      buildRequest("/api/bookings", { method: "POST", token: member.token, body: { classId: secondClass.id } }),
    );
    expect(asMember.status).toBe(201);
    expect((await readBody<BookingDto>(asMember)).data?.memberId).toBe(member.user.id);

    const thirdClass = await createGymClass(trainer.user.id);
    const asAdmin = await createBookingRoute(
      buildRequest("/api/bookings", {
        method: "POST",
        token: admin.token,
        body: { classId: thirdClass.id, memberId: member.user.id },
      }),
    );
    expect(asAdmin.status).toBe(201);

    const asTrainer = await createBookingRoute(
      buildRequest("/api/bookings", { method: "POST", token: trainer.token, body: { classId: thirdClass.id } }),
    );
    expect(asTrainer.status).toBe(403);
  });

  it.each([
    ["assigned TRAINER", () => trainer.token, 200],
    ["other TRAINER", () => otherTrainer.token, 404],
    ["ADMIN", () => admin.token, 200],
  ] as const)("DELETE /api/bookings/:id as %s -> %i", async (_label, token, status) => {
    const response = await cancelBookingRoute(
      buildRequest(`/api/bookings/${bookingId}`, { method: "DELETE", token: token() }),
      routeContext({ id: bookingId }),
    );
    expect(response.status).toBe(status);
  });

  it("unauthenticated requests get 401 on every protected endpoint", async () => {
    const responses = await Promise.all([
      listUsersRoute(buildRequest("/api/users")),
      listMembershipsRoute(buildRequest("/api/memberships")),
      listClassesRoute(buildRequest("/api/classes")),
      listBookingsRoute(buildRequest("/api/bookings")),
      createBookingRoute(buildRequest("/api/bookings", { method: "POST", body: { classId } })),
    ]);
    expect(responses.map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);
  });
});
