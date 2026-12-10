import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { PATCH as adminUpdateUserRoute } from "@/app/api/users/[id]/route";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { hashSessionToken, sessionKey, userSessionsKey } from "@/lib/auth/session";
import { getRedis } from "@/lib/redis";
import type { UserDto } from "@/services/users";
import { createAuthedUser, createUser, DEFAULT_PASSWORD } from "../helpers/factories";
import { buildRequest, readBody, routeContext, sessionTokenFrom } from "../helpers/route";

function login(email: string, password: string, token?: string) {
  return loginRoute(
    buildRequest("/api/auth/login", { method: "POST", body: { email, password }, token }),
  );
}

function me(token?: string) {
  return meRoute(buildRequest("/api/auth/me", { token }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("registration", () => {
  it("creates an ACTIVE MEMBER with a normalized email and never returns the hash", async () => {
    const response = await registerRoute(
      buildRequest("/api/auth/register", {
        method: "POST",
        body: { fullName: "New Member", email: "  New.Member@Example.COM ", password: DEFAULT_PASSWORD },
      }),
    );
    expect(response.status).toBe(201);
    const body = await readBody<UserDto>(response);
    expect(body.data).toMatchObject({ email: "new.member@example.com", role: "MEMBER", status: "ACTIVE" });
    expect(JSON.stringify(body)).not.toMatch(/password/i);

    const [row] = await getDb().select().from(users).where(eq(users.email, "new.member@example.com"));
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    // Registration does not log the user in.
    expect(sessionTokenFrom(response)).toBeUndefined();
  });

  it("rejects a duplicate email with 409", async () => {
    await createUser({ email: "taken@example.com" });
    const response = await registerRoute(
      buildRequest("/api/auth/register", {
        method: "POST",
        body: { fullName: "Copy", email: "TAKEN@example.com", password: DEFAULT_PASSWORD },
      }),
    );
    expect(response.status).toBe(409);
    expect((await readBody(response)).error?.code).toBe("EMAIL_TAKEN");
  });
});

describe("login", () => {
  it("sets a secure session cookie and stores only the token hash in Redis", async () => {
    const user = await createUser({ email: "login@example.com" });
    const response = await login("LOGIN@example.com", DEFAULT_PASSWORD);

    expect(response.status).toBe(200);
    const body = await readBody<UserDto>(response);
    expect(body.data?.id).toBe(user.id);

    const setCookie = response.headers.getSetCookie()[0] ?? "";
    expect(setCookie).toMatch(/^gymsys_session=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=3600");
    expect(setCookie).not.toMatch(/Domain=/i);

    const token = sessionTokenFrom(response)!;
    // The token is never in the response body.
    expect(JSON.stringify(body)).not.toContain(token);

    const redis = await getRedis();
    const stored = await redis.get(sessionKey(hashSessionToken(token)));
    expect(stored).not.toBeNull();
    expect(stored).not.toContain(token);
    const ttl = await redis.ttl(sessionKey(hashSessionToken(token)));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);
    const keys = await redis.keys("*");
    expect(keys.some((key) => key.includes(token))).toBe(false);
    expect(await redis.sMembers(userSessionsKey(user.id))).toEqual([hashSessionToken(token)]);

    const meResponse = await me(token);
    expect(meResponse.status).toBe(200);
    expect((await readBody<UserDto>(meResponse)).data?.id).toBe(user.id);
  });

  it("returns the same 401 for a wrong password and an unknown email", async () => {
    await createUser({ email: "known@example.com" });
    const wrongPassword = await login("known@example.com", "wrong-password-123");
    const unknownEmail = await login("nobody@example.com", "wrong-password-123");

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    const wrongBody = await readBody(wrongPassword);
    expect(wrongBody).toEqual(await readBody(unknownEmail));
    expect(wrongBody.error?.code).toBe("INVALID_CREDENTIALS");
    expect(sessionTokenFrom(wrongPassword)).toBeUndefined();
    expect(sessionTokenFrom(unknownEmail)).toBeUndefined();
  });

  it.each(["SUSPENDED", "INACTIVE"] as const)("refuses a %s account with the generic 401", async (status) => {
    await createUser({ email: "blocked@example.com", status });
    const response = await login("blocked@example.com", DEFAULT_PASSWORD);
    expect(response.status).toBe(401);
    expect((await readBody(response)).error?.code).toBe("INVALID_CREDENTIALS");
  });

  it("regenerates the session: a token presented at login is revoked", async () => {
    await createUser({ email: "fixation@example.com" });
    const first = sessionTokenFrom(await login("fixation@example.com", DEFAULT_PASSWORD))!;
    const second = sessionTokenFrom(await login("fixation@example.com", DEFAULT_PASSWORD, first))!;

    expect(second).not.toBe(first);
    expect((await me(first)).status).toBe(401);
    expect((await me(second)).status).toBe(200);
  });

  it("rate-limits repeated attempts for one email with 429 and Retry-After", async () => {
    await createUser({ email: "brute@example.com" });
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await login("brute@example.com", "wrong-password-123")).status).toBe(401);
    }
    const limited = await login("brute@example.com", DEFAULT_PASSWORD);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(sessionTokenFrom(limited)).toBeUndefined();
  });

  it("rejects cross-origin and origin-less login requests (CSRF)", async () => {
    await createUser({ email: "csrf@example.com" });
    for (const origin of ["https://evil.example", null]) {
      const response = await loginRoute(
        buildRequest("/api/auth/login", {
          method: "POST",
          origin,
          body: { email: "csrf@example.com", password: DEFAULT_PASSWORD },
        }),
      );
      expect(response.status).toBe(403);
      expect((await readBody(response)).error?.code).toBe("CSRF_REJECTED");
    }
  });

  it("rejects non-JSON and malformed bodies", async () => {
    const form = await loginRoute(
      buildRequest("/api/auth/login", {
        method: "POST",
        body: "email=a@b.co&password=x",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );
    expect(form.status).toBe(415);
    const broken = await loginRoute(
      buildRequest("/api/auth/login", { method: "POST", body: "{not json" }),
    );
    expect(broken.status).toBe(400);
    expect((await readBody(broken)).error?.code).toBe("INVALID_JSON");
  });
});

describe("sessions", () => {
  it("returns 401 without a session cookie or with a forged token", async () => {
    expect((await me()).status).toBe(401);
    expect((await me("forged-token")).status).toBe(401);
    expect((await me("A".repeat(43))).status).toBe(401);
  });

  it("rejects an expired session", async () => {
    const { token } = await createAuthedUser("MEMBER");
    const redis = await getRedis();
    await redis.pExpire(sessionKey(hashSessionToken(token)), 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await me(token)).status).toBe(401);
  });

  it("logout revokes the session server-side and clears the cookie", async () => {
    const { token, user } = await createAuthedUser("MEMBER");
    const response = await logoutRoute(buildRequest("/api/auth/logout", { method: "POST", token }));

    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()[0]).toMatch(/^gymsys_session=;.*Max-Age=0/);
    const redis = await getRedis();
    expect(await redis.exists(sessionKey(hashSessionToken(token)))).toBe(0);
    expect(await redis.sIsMember(userSessionsKey(user.id), hashSessionToken(token))).toBe(0);
    // Replaying the old cookie no longer works.
    expect((await me(token)).status).toBe(401);
  });

  it("logout without a session is a harmless no-op", async () => {
    const response = await logoutRoute(buildRequest("/api/auth/logout", { method: "POST" }));
    expect(response.status).toBe(204);
  });

  it("rejects a session as soon as the account is suspended in the database", async () => {
    const { token, user } = await createAuthedUser("MEMBER");
    await getDb().update(users).set({ status: "SUSPENDED" }).where(eq(users.id, user.id));
    expect((await me(token)).status).toBe(401);
    // ...and cleans up the user's sessions.
    const redis = await getRedis();
    expect(await redis.exists(sessionKey(hashSessionToken(token)))).toBe(0);
  });

  it("revokes every session of a user whose role is changed by an admin", async () => {
    const admin = await createAuthedUser("ADMIN");
    const member = await createAuthedUser("MEMBER");
    const otherDevice = sessionTokenFrom(await login(member.user.email, DEFAULT_PASSWORD))!;

    const response = await adminUpdateUserRoute(
      buildRequest(`/api/users/${member.user.id}`, {
        method: "PATCH",
        token: admin.token,
        body: { role: "TRAINER" },
      }),
      routeContext({ id: member.user.id }),
    );
    expect(response.status).toBe(200);
    expect((await me(member.token)).status).toBe(401);
    expect((await me(otherDevice)).status).toBe(401);
  });

  it("fails closed with 503 when Redis is unavailable", async () => {
    const { token } = await createAuthedUser("MEMBER");
    const redis = await getRedis();
    vi.spyOn(redis, "get").mockRejectedValue(new Error("connection lost"));

    const response = await me(token);
    expect(response.status).toBe(503);
    expect((await readBody(response)).error?.code).toBe("SERVICE_UNAVAILABLE");
  });
});
