import { describe, expect, it } from "vitest";
import { loginSchema, registerSchema } from "@/lib/validation/auth";
import { memberCreateBookingSchema, adminCreateBookingSchema } from "@/lib/validation/bookings";
import { createClassSchema, updateClassSchema } from "@/lib/validation/classes";
import { idParamsSchema } from "@/lib/validation/common";
import { createMembershipSchema } from "@/lib/validation/memberships";
import { adminUpdateUserSchema, listUsersQuerySchema, updateProfileSchema } from "@/lib/validation/users";

const VALID_UUID = "01a261a5-6f56-7b80-b2ce-6db445231235";
const inOneDay = () => new Date(Date.now() + 86_400_000);

describe("identifiers", () => {
  it.each(["", "123", "not-a-uuid", "01a261a5-6f56-7b80-b2ce", `${VALID_UUID}x`, "' OR 1=1 --"])(
    "rejects invalid UUID %j",
    (id) => {
      expect(idParamsSchema.safeParse({ id }).success).toBe(false);
    },
  );

  it("accepts a UUIDv7", () => {
    expect(idParamsSchema.parse({ id: VALID_UUID })).toEqual({ id: VALID_UUID });
  });
});

describe("registration", () => {
  const valid = { fullName: "Ada Lovelace", email: "ada@example.com", password: "long-enough-password" };

  it("normalizes email to trimmed lower case", () => {
    const parsed = registerSchema.parse({ ...valid, email: "  Ada.Lovelace@Example.COM " });
    expect(parsed.email).toBe("ada.lovelace@example.com");
  });

  it.each(["plainaddress", "@example.com", "ada@", "ada@@example.com", "ada example@x.com"])(
    "rejects invalid email %j",
    (email) => {
      expect(registerSchema.safeParse({ ...valid, email }).success).toBe(false);
    },
  );

  it.each(["fullName", "email", "password"] as const)("requires %s", (field) => {
    const input: Record<string, string> = { ...valid };
    delete input[field];
    const result = registerSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.path[0] === field)).toBe(true);
  });

  it("enforces password length", () => {
    expect(registerSchema.safeParse({ ...valid, password: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, password: "x".repeat(129) }).success).toBe(false);
  });

  it.each([{ role: "ADMIN" }, { status: "ACTIVE" }, { id: VALID_UUID }, { passwordHash: "x" }])(
    "rejects sensitive extra field %j (mass assignment)",
    (extra) => {
      const result = registerSchema.safeParse({ ...valid, ...extra });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
    },
  );

  it("login also rejects unknown fields", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x", role: "ADMIN" }).success).toBe(false);
  });
});

describe("profile and admin updates", () => {
  it("profile update accepts only fullName", () => {
    expect(updateProfileSchema.safeParse({ fullName: "New Name" }).success).toBe(true);
    for (const extra of [{ role: "ADMIN" }, { email: "x@y.co" }, { status: "ACTIVE" }]) {
      expect(updateProfileSchema.safeParse({ fullName: "New Name", ...extra }).success).toBe(false);
    }
  });

  it("admin update requires role or status and only known values", () => {
    expect(adminUpdateUserSchema.safeParse({}).success).toBe(false);
    expect(adminUpdateUserSchema.safeParse({ role: "SUPERUSER" }).success).toBe(false);
    expect(adminUpdateUserSchema.safeParse({ role: "TRAINER" }).success).toBe(true);
  });

  it("list query bounds pagination", () => {
    expect(listUsersQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
    expect(listUsersQuerySchema.safeParse({ limit: "1000" }).success).toBe(false);
    expect(listUsersQuerySchema.safeParse({ offset: "-1" }).success).toBe(false);
  });
});

describe("memberships", () => {
  const valid = { userId: VALID_UUID, plan: "MONTHLY", startDate: "2027-01-01", endDate: "2027-01-31" };

  it("accepts a valid membership and defaults status to ACTIVE", () => {
    expect(createMembershipSchema.parse(valid).status).toBe("ACTIVE");
  });

  it.each(["2027-13-01", "2027-02-30", "01/02/2027", "2027-1-1", "tomorrow"])("rejects invalid date %j", (startDate) => {
    expect(createMembershipSchema.safeParse({ ...valid, startDate }).success).toBe(false);
  });

  it("rejects an end date before the start date", () => {
    const result = createMembershipSchema.safeParse({ ...valid, endDate: "2026-12-31" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["endDate"]);
  });

  it("rejects unknown plans and terminal statuses at creation", () => {
    expect(createMembershipSchema.safeParse({ ...valid, plan: "LIFETIME" }).success).toBe(false);
    expect(createMembershipSchema.safeParse({ ...valid, status: "CANCELLED" }).success).toBe(false);
  });
});

describe("classes", () => {
  const startsAt = inOneDay();
  const valid = {
    name: "Spin",
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
    capacity: 12,
  };

  it("accepts a valid class", () => {
    expect(createClassSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects end before start, past start and date-times without a zone", () => {
    expect(createClassSchema.safeParse({ ...valid, endsAt: valid.startsAt }).success).toBe(false);
    expect(
      createClassSchema.safeParse({
        ...valid,
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      }).success,
    ).toBe(false);
    expect(createClassSchema.safeParse({ ...valid, startsAt: "2030-01-01T10:00:00" }).success).toBe(false);
  });

  it.each([0, -1, 501, 2.5, "10"])("rejects capacity %j", (capacity) => {
    expect(createClassSchema.safeParse({ ...valid, capacity }).success).toBe(false);
  });

  it("update requires at least one field", () => {
    expect(updateClassSchema.safeParse({}).success).toBe(false);
  });
});

describe("bookings", () => {
  it("member booking accepts only classId (memberId is rejected)", () => {
    expect(memberCreateBookingSchema.safeParse({ classId: VALID_UUID }).success).toBe(true);
    expect(
      memberCreateBookingSchema.safeParse({ classId: VALID_UUID, memberId: VALID_UUID }).success,
    ).toBe(false);
    expect(memberCreateBookingSchema.safeParse({ classId: "nope" }).success).toBe(false);
    expect(memberCreateBookingSchema.safeParse({}).success).toBe(false);
  });

  it("admin booking requires memberId", () => {
    expect(adminCreateBookingSchema.safeParse({ classId: VALID_UUID }).success).toBe(false);
  });
});
