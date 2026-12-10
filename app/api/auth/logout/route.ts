import type { NextRequest } from "next/server";
import { clearSessionCookie, sessionCookieName } from "@/lib/auth/cookies";
import { assertSameOrigin, noContent, respond } from "@/lib/http";
import { logout } from "@/services/auth";

/** Idempotent: revokes the server-side session (if any) and clears the cookie. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    await logout(request.cookies.get(sessionCookieName())?.value);
    const response = noContent();
    clearSessionCookie(response);
    return response;
  });
}
