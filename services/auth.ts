import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { hashPassword, verifyAgainstDummyHash, verifyPassword } from "@/lib/auth/password";
import { consumeRateLimit, RATE_LIMITS, resetRateLimit } from "@/lib/auth/rate-limit";
import { createSession, revokeSession } from "@/lib/auth/session";
import { ConflictError, getPgError, PG_UNIQUE_VIOLATION, UnauthorizedError } from "@/lib/errors";
import type { LoginInput, RegisterInput } from "@/lib/validation/auth";
import { userDtoColumns, type UserDto } from "./users";

const INVALID_CREDENTIALS = () =>
  new UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password.");

/** Public self-registration. Always creates an ACTIVE MEMBER. */
export async function register(input: RegisterInput, context: { ip: string | null }): Promise<UserDto> {
  if (context.ip) await consumeRateLimit(RATE_LIMITS.registerPerIp, context.ip);
  const passwordHash = await hashPassword(input.password);
  try {
    const [user] = await getDb()
      .insert(users)
      .values({
        fullName: input.fullName,
        email: input.email,
        passwordHash,
        role: "MEMBER",
        status: "ACTIVE",
      })
      .returning(userDtoColumns);
    return user;
  } catch (error) {
    if (getPgError(error)?.code === PG_UNIQUE_VIOLATION) {
      throw new ConflictError("EMAIL_TAKEN", "An account with this email already exists.");
    }
    throw error;
  }
}

export type LoginResult = { user: UserDto; token: string; maxAge: number };

export async function login(
  input: LoginInput,
  context: { ip: string | null; presentedToken: string | undefined },
): Promise<LoginResult> {
  await consumeRateLimit(RATE_LIMITS.loginPerEmail, input.email);
  if (context.ip) await consumeRateLimit(RATE_LIMITS.loginPerIp, context.ip);

  const [row] = await getDb()
    .select({ ...userDtoColumns, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (!row) {
    await verifyAgainstDummyHash(input.password);
    throw INVALID_CREDENTIALS();
  }
  const valid = await verifyPassword(row.passwordHash, input.password);
  // Inactive and suspended accounts get the same response as a wrong password.
  if (!valid || row.status !== "ACTIVE") throw INVALID_CREDENTIALS();

  // Session fixation defence: never reuse a token presented before login.
  if (context.presentedToken) await revokeSession(context.presentedToken);
  await resetRateLimit(RATE_LIMITS.loginPerEmail, input.email);

  const { token, maxAge } = await createSession(row.id);
  const user: UserDto = {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: row.role,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  return { user, token, maxAge };
}

export async function logout(token: string | undefined): Promise<void> {
  if (token) await revokeSession(token);
}
