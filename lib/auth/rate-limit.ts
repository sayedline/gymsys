import "server-only";
import { createHash } from "node:crypto";
import { RateLimitError } from "@/lib/errors";
import { withRedis } from "@/lib/redis";

export type RateLimitRule = { name: string; limit: number; windowSeconds: number };

export const RATE_LIMITS = {
  loginPerEmail: { name: "login:email", limit: 5, windowSeconds: 15 * 60 },
  loginPerIp: { name: "login:ip", limit: 20, windowSeconds: 15 * 60 },
  registerPerIp: { name: "register:ip", limit: 5, windowSeconds: 60 * 60 },
} as const satisfies Record<string, RateLimitRule>;

// Identifiers (emails, IPs) are hashed so Redis never holds them in clear text.
function rateLimitKey(rule: RateLimitRule, identifier: string): string {
  const digest = createHash("sha256").update(identifier).digest("hex");
  return `rl:${rule.name}:${digest}`;
}

/** Fixed-window counter. Throws RateLimitError (429) once the limit is exceeded. */
export async function consumeRateLimit(rule: RateLimitRule, identifier: string): Promise<void> {
  const key = rateLimitKey(rule, identifier);
  const [count, , ttl] = await withRedis((redis) =>
    redis.multi().incr(key).expire(key, rule.windowSeconds, "NX").ttl(key).exec(),
  );
  if (Number(count) > rule.limit) {
    const retryAfter = Number(ttl);
    throw new RateLimitError(retryAfter > 0 ? retryAfter : rule.windowSeconds);
  }
}

export async function resetRateLimit(rule: RateLimitRule, identifier: string): Promise<void> {
  await withRedis((redis) => redis.del(rateLimitKey(rule, identifier)));
}
