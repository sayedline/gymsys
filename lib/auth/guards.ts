import "server-only";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { cache } from "react";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { sessionCookieName } from "@/lib/auth/cookies";
import { getSession, revokeAllSessions } from "@/lib/auth/session";
import type { Actor } from "@/lib/authorization/policy";
import { UnauthorizedError } from "@/lib/errors";

/**
 * Resolves a session token to the acting user. Role and status are read from
 * the database on every call, so role changes and suspensions apply
 * immediately. Any infrastructure failure propagates: it never authenticates.
 */
export async function authenticate(token: string | undefined): Promise<Actor> {
  if (!token) throw new UnauthorizedError();
  const session = await getSession(token);
  if (!session) throw new UnauthorizedError();

  const [user] = await getDb()
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!user || user.status !== "ACTIVE") {
    await revokeAllSessions(session.userId);
    throw new UnauthorizedError();
  }
  return { id: user.id, role: user.role };
}

/** For Route Handlers: reads the session cookie from the incoming request. */
export function requireAuthFromRequest(request: NextRequest): Promise<Actor> {
  return authenticate(request.cookies.get(sessionCookieName())?.value);
}

/** For Server Components and Server Actions. Memoized per request. */
export const requireAuth = cache(async (): Promise<Actor> => {
  const cookieStore = await cookies();
  return authenticate(cookieStore.get(sessionCookieName())?.value);
});
