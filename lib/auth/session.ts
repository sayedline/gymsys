import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import { withRedis } from "@/lib/redis";

// 32 random bytes, base64url without padding.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const sessionRecordSchema = z.object({
  userId: z.uuid(),
  createdAt: z.iso.datetime(),
});

export type SessionRecord = z.infer<typeof sessionRecordSchema>;

/** Redis keys use the SHA-256 of the token, so a Redis dump cannot be replayed as cookies. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const sessionKey = (tokenHash: string) => `sess:${tokenHash}`;
export const userSessionsKey = (userId: string) => `user-sess:${userId}`;

export async function createSession(userId: string): Promise<{ token: string; maxAge: number }> {
  const maxAge = env().SESSION_TTL_SECONDS;
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  const record: SessionRecord = { userId, createdAt: new Date().toISOString() };

  await withRedis((redis) =>
    redis
      .multi()
      .set(sessionKey(tokenHash), JSON.stringify(record), {
        expiration: { type: "EX", value: maxAge },
      })
      .sAdd(userSessionsKey(userId), tokenHash)
      .expire(userSessionsKey(userId), maxAge)
      .exec(),
  );

  return { token, maxAge };
}

/** Returns the session for a token, or null when it is malformed, unknown or expired. */
export async function getSession(token: string): Promise<SessionRecord | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const raw = await withRedis((redis) => redis.get(sessionKey(hashSessionToken(token))));
  if (!raw) return null;
  try {
    const parsed = sessionRecordSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function revokeSession(token: string): Promise<void> {
  if (!TOKEN_PATTERN.test(token)) return;
  const tokenHash = hashSessionToken(token);
  const session = await getSession(token);
  await withRedis(async (redis) => {
    const multi = redis.multi().del(sessionKey(tokenHash));
    if (session) multi.sRem(userSessionsKey(session.userId), tokenHash);
    await multi.exec();
  });
}

/** Revokes every session of a user (role or status change, suspension). */
export async function revokeAllSessions(userId: string): Promise<void> {
  await withRedis(async (redis) => {
    const hashes = await redis.sMembers(userSessionsKey(userId));
    const multi = redis.multi();
    for (const tokenHash of hashes) multi.del(sessionKey(tokenHash));
    multi.del(userSessionsKey(userId));
    await multi.exec();
  });
}
