import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { getPgError } from "@/lib/errors";
import { createBookingRow, createGymClass, createMembership, createUser } from "../helpers/factories";

/** Runs a statement that must fail and returns the PostgreSQL error code and constraint. */
async function pgFailure(statement: Promise<unknown>) {
  try {
    await statement;
  } catch (error) {
    return getPgError(error);
  }
  throw new Error("Expected the statement to fail");
}

describe("migrations", () => {
  it("applied every migration in the journal", async () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: unknown[];
    };
    const result = await getDb().execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`,
    );
    expect(result.rows[0]?.count).toBe(journal.entries.length);
  });

  it("created exactly the designed indexes", async () => {
    const result = await getDb().execute<{ indexname: string }>(
      sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`,
    );
    expect(result.rows.map((row) => row.indexname)).toEqual([
      "bookings_active_member_class_key",
      "bookings_class_id_status_idx",
      "bookings_member_id_created_at_idx",
      "bookings_pkey",
      "gym_classes_pkey",
      "gym_classes_starts_at_idx",
      "gym_classes_trainer_id_starts_at_idx",
      "memberships_pkey",
      "memberships_user_id_status_idx",
      "users_email_key",
      "users_pkey",
      "users_role_idx",
    ]);
  });

  it("generates time-ordered UUIDv7 primary keys", async () => {
    const user = await createUser();
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("users constraints", () => {
  it("enforces unique email", async () => {
    await createUser({ email: "dup@example.com" });
    const error = await pgFailure(createUser({ email: "dup@example.com" }));
    expect(error).toMatchObject({ code: "23505", constraint: "users_email_key" });
  });

  it("rejects non-normalized email at the database level", async () => {
    for (const email of ["Mixed@Example.com", " spaced@example.com"]) {
      const error = await pgFailure(createUser({ email }));
      expect(error).toMatchObject({ code: "23514", constraint: "users_email_normalized_chk" });
    }
  });

  it("restricts deleting a user who has memberships (history is kept)", async () => {
    const member = await createUser();
    await createMembership(member.id);
    const error = await pgFailure(getDb().delete(users).where(eq(users.id, member.id)));
    // ON DELETE RESTRICT raises restrict_violation (23001).
    expect(error?.code).toBe("23001");
  });
});

describe("memberships constraints and relations", () => {
  it("rejects a membership for a user that does not exist", async () => {
    const error = await pgFailure(createMembership(randomUUID()));
    expect(error).toMatchObject({ code: "23503", constraint: "memberships_user_id_users_id_fk" });
  });

  it("rejects an end date before the start date", async () => {
    const member = await createUser();
    const error = await pgFailure(
      createMembership(member.id, { startDate: "2027-02-01", endDate: "2027-01-31" }),
    );
    expect(error).toMatchObject({ code: "23514", constraint: "memberships_date_range_chk" });
  });

  it("loads a user's memberships through the Drizzle relation", async () => {
    const member = await createUser();
    await createMembership(member.id);
    await createMembership(member.id, { status: "EXPIRED", startDate: "2025-01-01", endDate: "2025-01-31" });
    const loaded = await getDb().query.users.findFirst({
      where: eq(users.id, member.id),
      with: { memberships: true },
    });
    expect(loaded?.memberships).toHaveLength(2);
    expect(loaded?.memberships.every((membership) => membership.userId === member.id)).toBe(true);
  });
});

describe("gym_classes constraints", () => {
  it("rejects a class that ends before it starts", async () => {
    const trainer = await createUser({ role: "TRAINER" });
    const startsAt = new Date(Date.now() + 86_400_000);
    const error = await pgFailure(createGymClass(trainer.id, { startsAt, endsAt: startsAt }));
    expect(error).toMatchObject({ code: "23514", constraint: "gym_classes_time_range_chk" });
  });

  it.each([0, -5, 501])("rejects capacity %i", async (capacity) => {
    const trainer = await createUser({ role: "TRAINER" });
    const error = await pgFailure(createGymClass(trainer.id, { capacity }));
    expect(error).toMatchObject({ code: "23514", constraint: "gym_classes_capacity_chk" });
  });

  it("rejects an unknown trainer", async () => {
    const error = await pgFailure(createGymClass(randomUUID()));
    expect(error?.code).toBe("23503");
  });
});

describe("bookings constraints", () => {
  async function setup() {
    const trainer = await createUser({ role: "TRAINER" });
    const member = await createUser();
    const gymClass = await createGymClass(trainer.id);
    return { member, gymClass };
  }

  it("rejects bookings for unknown members or classes", async () => {
    const { member, gymClass } = await setup();
    expect((await pgFailure(createBookingRow(randomUUID(), gymClass.id)))?.code).toBe("23503");
    expect((await pgFailure(createBookingRow(member.id, randomUUID())))?.code).toBe("23503");
  });

  it("prevents a duplicate active booking for the same member and class", async () => {
    const { member, gymClass } = await setup();
    await createBookingRow(member.id, gymClass.id);
    const error = await pgFailure(createBookingRow(member.id, gymClass.id));
    expect(error).toMatchObject({ code: "23505", constraint: "bookings_active_member_class_key" });
  });

  it("allows rebooking after a cancellation (partial unique index)", async () => {
    const { member, gymClass } = await setup();
    await createBookingRow(member.id, gymClass.id, "CANCELLED");
    await createBookingRow(member.id, gymClass.id, "CANCELLED");
    await expect(createBookingRow(member.id, gymClass.id)).resolves.toMatchObject({ status: "CONFIRMED" });
    const rows = await getDb().select().from(bookings).where(eq(bookings.memberId, member.id));
    expect(rows).toHaveLength(3);
  });

  it("restricts deleting a class that has bookings", async () => {
    const { member, gymClass } = await setup();
    await createBookingRow(member.id, gymClass.id);
    const error = await pgFailure(getDb().delete(gymClasses).where(eq(gymClasses.id, gymClass.id)));
    expect(error?.code).toBe("23001");
  });

  it("defaults a new membership to PENDING", async () => {
    const { member } = await setup();
    const [row] = await getDb().insert(memberships).values({
      userId: member.id,
      plan: "ANNUAL",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    }).returning();
    expect(row.status).toBe("PENDING");
  });
});
