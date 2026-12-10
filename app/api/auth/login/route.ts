import type { NextRequest } from "next/server";
import { sessionCookieName, setSessionCookie } from "@/lib/auth/cookies";
import { assertSameOrigin, clientIp, json, parseJsonBody, respond } from "@/lib/http";
import { loginSchema } from "@/lib/validation/auth";
import { login } from "@/services/auth";

export async function POST(request: NextRequest) {
  return respond(async () => {
    assertSameOrigin(request);
    const input = await parseJsonBody(request, loginSchema);
    const { user, token, maxAge } = await login(input, {
      ip: clientIp(request),
      presentedToken: request.cookies.get(sessionCookieName())?.value,
    });
    // The token is only ever sent as an HttpOnly cookie, never in the body.
    const response = json({ data: user });
    setSessionCookie(response, token, maxAge);
    return response;
  });
}
