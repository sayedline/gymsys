import "server-only";
import type { NextResponse } from "next/server";

const BASE_NAME = "gymsys_session";

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * In production the `__Host-` prefix makes browsers refuse the cookie unless it
 * is Secure, has Path=/ and has no Domain attribute.
 */
export function sessionCookieName(secure: boolean = isProduction()): string {
  return secure ? `__Host-${BASE_NAME}` : BASE_NAME;
}

export type SessionCookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
};

export function sessionCookieOptions(
  maxAgeSeconds: number,
  secure: boolean = isProduction(),
): SessionCookieOptions {
  // No `domain`: the cookie stays host-only.
  return { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: maxAgeSeconds };
}

export function setSessionCookie(response: NextResponse, token: string, maxAgeSeconds: number): void {
  response.cookies.set(sessionCookieName(), token, sessionCookieOptions(maxAgeSeconds));
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(sessionCookieName(), "", sessionCookieOptions(0));
}
