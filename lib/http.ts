import "server-only";
import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { env } from "@/lib/env";
import {
  AppError,
  BadRequestError,
  ForbiddenError,
  getPgError,
  ValidationError,
  type ErrorIssue,
} from "@/lib/errors";

const MAX_JSON_BODY_BYTES = 64 * 1024;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export function json<T>(body: T, init: ResponseInit = {}): NextResponse {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(NO_STORE)) headers.set(key, value);
  return NextResponse.json(body, { ...init, headers });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}

export function errorResponse(error: AppError): NextResponse {
  return json(
    {
      error: {
        code: error.code,
        message: error.message,
        ...(error.issues ? { issues: error.issues } : {}),
      },
    },
    { status: error.status, headers: error.headers },
  );
}

/**
 * Runs a Route Handler body and converts thrown errors into the standard error
 * response. Unknown errors become a generic 500. Only the error class name and
 * PostgreSQL code are logged: messages can contain SQL parameters or tokens.
 */
export async function respond(handler: () => Promise<Response>): Promise<Response> {
  try {
    return await handler();
  } catch (error) {
    // Let Next.js control-flow errors through (prerender bail-outs on request
    // data, redirect(), notFound()); catching them would turn them into 500s.
    unstable_rethrow(error);
    if (error instanceof AppError) return errorResponse(error);
    const name = error instanceof Error ? error.name : typeof error;
    console.error("[api] unhandled error", { name, pgCode: getPgError(error)?.code });
    return errorResponse(new AppError(500, "INTERNAL_ERROR", "An unexpected error occurred."));
  }
}

export function toIssues(error: z.ZodError): ErrorIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

export function parseWith<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(toIssues(result.error));
  return result.data;
}

export async function parseJsonBody<S extends z.ZodType>(
  request: NextRequest,
  schema: S,
): Promise<z.output<S>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_JSON_BODY_BYTES) {
    throw new AppError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new BadRequestError("INVALID_JSON", "Request body must be valid JSON.");
  }
  return parseWith(schema, body);
}

export function parseQuery<S extends z.ZodType>(request: NextRequest, schema: S): z.output<S> {
  return parseWith(schema, Object.fromEntries(request.nextUrl.searchParams));
}

/**
 * CSRF defence for cookie-authenticated mutations: the browser-set Origin header
 * must match the host the request was sent to. Requests without Origin are
 * rejected (fail closed); non-browser clients must send it explicitly.
 */
export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");
  const forwardedHost = env().TRUST_PROXY ? request.headers.get("x-forwarded-host") : null;
  const host = forwardedHost ?? request.headers.get("host");
  if (!origin || !host) {
    throw new ForbiddenError("CSRF_REJECTED", "Cross-origin request rejected.");
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new ForbiddenError("CSRF_REJECTED", "Cross-origin request rejected.");
  }
  if (originHost.toLowerCase() !== host.toLowerCase()) {
    throw new ForbiddenError("CSRF_REJECTED", "Cross-origin request rejected.");
  }
}

/** Client IP, only when a trusted reverse proxy sets X-Forwarded-For. */
export function clientIp(request: NextRequest): string | null {
  if (!env().TRUST_PROXY) return null;
  const first = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first ? first : null;
}
