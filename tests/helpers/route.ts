import { NextRequest } from "next/server";
import { sessionCookieName } from "@/lib/auth/cookies";

export const TEST_ORIGIN = "http://localhost";

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  token?: string;
  /** Origin header for mutations; null omits it. */
  origin?: string | null;
  headers?: Record<string, string>;
};

/** Builds the request a browser on the app's own origin would send. */
export function buildRequest(path: string, options: RequestOptions = {}): NextRequest {
  const { method = "GET", body, token, origin = TEST_ORIGIN, headers = {} } = options;
  const requestHeaders = new Headers({ host: "localhost", ...headers });
  if (method !== "GET" && origin !== null) requestHeaders.set("origin", origin);
  if (body !== undefined && !requestHeaders.has("content-type")) {
    requestHeaders.set("content-type", "application/json");
  }
  if (token) requestHeaders.set("cookie", `${sessionCookieName()}=${token}`);
  return new NextRequest(new URL(path, TEST_ORIGIN), {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

export function routeContext<P extends Record<string, string>>(params: P) {
  return { params: Promise.resolve(params) };
}

export type ApiError = { code: string; message: string; issues?: { path: string; message: string }[] };
export type ApiBody<T> = { data?: T; error?: ApiError; pagination?: { limit: number; offset: number } };

export async function readBody<T>(response: Response): Promise<ApiBody<T>> {
  return (await response.json()) as ApiBody<T>;
}

/** Extracts the session token from a Set-Cookie header, if present. */
export function sessionTokenFrom(response: Response): string | undefined {
  const header = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${sessionCookieName()}=`));
  const value = header?.split(";")[0]?.split("=")[1];
  return value ? value : undefined;
}
