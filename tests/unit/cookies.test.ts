import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import {
  clearSessionCookie,
  sessionCookieName,
  sessionCookieOptions,
  setSessionCookie,
} from "@/lib/auth/cookies";

describe("session cookie configuration", () => {
  it("is HttpOnly, SameSite=Lax, Path=/ and host-only in every environment", () => {
    for (const secure of [true, false]) {
      const options = sessionCookieOptions(3600, secure);
      expect(options).toEqual({ httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 3600 });
      expect(options).not.toHaveProperty("domain");
    }
  });

  it("uses the __Host- prefix when Secure (production)", () => {
    expect(sessionCookieName(true)).toBe("__Host-gymsys_session");
    expect(sessionCookieName(false)).toBe("gymsys_session");
  });

  it("is not Secure outside production (tests run with NODE_ENV=test)", () => {
    expect(sessionCookieOptions(60).secure).toBe(false);
  });

  it("serializes the expected Set-Cookie attributes", () => {
    const response = new NextResponse(null);
    setSessionCookie(response, "token-value", 3600);
    const header = response.headers.getSetCookie()[0] ?? "";
    expect(header).toContain("gymsys_session=token-value");
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=lax/i);
    expect(header).toContain("Path=/");
    expect(header).toContain("Max-Age=3600");
    expect(header).not.toMatch(/Domain=/i);
  });

  it("clears the cookie with Max-Age=0", () => {
    const response = new NextResponse(null);
    clearSessionCookie(response);
    const header = response.headers.getSetCookie()[0] ?? "";
    expect(header).toContain("gymsys_session=;");
    expect(header).toContain("Max-Age=0");
  });
});
