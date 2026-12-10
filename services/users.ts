import "server-only";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { users, type UserRow } from "@/db/schema";
import { revokeAllSessions } from "@/lib/auth/session";
import { authorize, type Actor } from "@/lib/authorization/policy";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import type {
  AdminUpdateUserInput,
  ListUsersQuery,
  UpdateProfileInput,
} from "@/lib/validation/users";

/** Public shape of a user. Never includes the password hash. */
export type UserDto = Pick<
  UserRow,
  "id" | "fullName" | "email" | "role" | "status" | "createdAt" | "updatedAt"
>;

export const userDtoColumns = {
  id: users.id,
  fullName: users.fullName,
  email: users.email,
  role: users.role,
  status: users.status,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

export async function getMe(actor: Actor): Promise<UserDto> {
  const [user] = await getDb()
    .select(userDtoColumns)
    .from(users)
    .where(eq(users.id, actor.id))
    .limit(1);
  if (!user) throw new UnauthorizedError();
  return user;
}

export async function updateMe(actor: Actor, input: UpdateProfileInput): Promise<UserDto> {
  // Scoped to the caller's own id; the input schema only allows fullName.
  const [user] = await getDb()
    .update(users)
    .set({ fullName: input.fullName })
    .where(eq(users.id, actor.id))
    .returning(userDtoColumns);
  if (!user) throw new UnauthorizedError();
  return user;
}

export async function listUsers(actor: Actor, query: ListUsersQuery): Promise<UserDto[]> {
  authorize(actor, "users:list");
  const filters: SQL[] = [];
  if (query.role) filters.push(eq(users.role, query.role));
  if (query.status) filters.push(eq(users.status, query.status));
  return getDb()
    .select(userDtoColumns)
    .from(users)
    .where(and(...filters))
    .orderBy(desc(users.createdAt))
    .limit(query.limit)
    .offset(query.offset);
}

/** ADMIN sees anyone; everyone else sees only themselves (404 otherwise, not 403). */
export async function getUserById(actor: Actor, userId: string): Promise<UserDto> {
  if (actor.role !== "ADMIN" && userId !== actor.id) throw new NotFoundError();
  const [user] = await getDb()
    .select(userDtoColumns)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new NotFoundError();
  return user;
}

export async function adminUpdateUser(
  actor: Actor,
  userId: string,
  input: AdminUpdateUserInput,
): Promise<UserDto> {
  authorize(actor, "users:manage");
  if (userId === actor.id) {
    // Prevents an admin from locking themselves (and possibly the system) out.
    throw new ForbiddenError("SELF_MODIFICATION", "Administrators cannot change their own role or status.");
  }
  const [user] = await getDb()
    .update(users)
    .set({
      ...(input.role ? { role: input.role } : {}),
      ...(input.status ? { status: input.status } : {}),
    })
    .where(eq(users.id, userId))
    .returning(userDtoColumns);
  if (!user) throw new NotFoundError();

  // Privilege change: invalidate existing sessions. Authorization already reads
  // role and status from the database per request, so this is defence in depth.
  await revokeAllSessions(userId);
  return user;
}
