import "server-only";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { memberships, users, type MembershipRow } from "@/db/schema";
import { authorize, type Actor } from "@/lib/authorization/policy";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type {
  CreateMembershipInput,
  ListMembershipsQuery,
  UpdateMembershipInput,
} from "@/lib/validation/memberships";

export type MembershipDto = MembershipRow;

/** Ownership scope: MEMBER sees only their own memberships; ADMIN sees all. */
function ownershipScope(actor: Actor): SQL | undefined {
  return actor.role === "ADMIN" ? undefined : eq(memberships.userId, actor.id);
}

export async function listMemberships(
  actor: Actor,
  query: ListMembershipsQuery,
): Promise<MembershipDto[]> {
  authorize(actor, "memberships:read");
  if (actor.role !== "ADMIN" && query.userId && query.userId !== actor.id) {
    throw new ForbiddenError();
  }
  const filters: (SQL | undefined)[] = [ownershipScope(actor)];
  if (actor.role === "ADMIN" && query.userId) filters.push(eq(memberships.userId, query.userId));
  if (query.status) filters.push(eq(memberships.status, query.status));
  return getDb()
    .select()
    .from(memberships)
    .where(and(...filters))
    .orderBy(desc(memberships.startDate), desc(memberships.createdAt))
    .limit(query.limit)
    .offset(query.offset);
}

export async function getMembership(actor: Actor, membershipId: string): Promise<MembershipDto> {
  authorize(actor, "memberships:read");
  // The id and the owner are matched in one query: another member's id is a 404.
  const [membership] = await getDb()
    .select()
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), ownershipScope(actor)))
    .limit(1);
  if (!membership) throw new NotFoundError();
  return membership;
}

export async function createMembership(
  actor: Actor,
  input: CreateMembershipInput,
): Promise<MembershipDto> {
  authorize(actor, "memberships:manage");
  const [member] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.role, "MEMBER")))
    .limit(1);
  if (!member) {
    throw new BadRequestError("INVALID_MEMBER", "userId must refer to a member account.");
  }
  const [membership] = await getDb()
    .insert(memberships)
    .values({
      userId: member.id,
      plan: input.plan,
      startDate: input.startDate,
      endDate: input.endDate,
      status: input.status,
    })
    .returning();
  return membership;
}

export async function updateMembership(
  actor: Actor,
  membershipId: string,
  input: UpdateMembershipInput,
): Promise<MembershipDto> {
  authorize(actor, "memberships:manage");
  const [membership] = await getDb()
    .update(memberships)
    .set({ status: input.status })
    .where(eq(memberships.id, membershipId))
    .returning();
  if (!membership) throw new NotFoundError();
  return membership;
}
