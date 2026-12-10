export type ErrorIssue = { path: string; message: string };

/**
 * Errors that are safe to show to API clients. Anything that is not an AppError
 * is reported as a generic 500 without details.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: ErrorIssue[],
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(issues: ErrorIssue[], message = "Request validation failed.") {
    super(400, "VALIDATION_FAILED", message, issues);
  }
}

export class BadRequestError extends AppError {
  constructor(code: string, message: string) {
    super(400, code, message);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code = "UNAUTHORIZED", message = "Authentication required.") {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(code = "FORBIDDEN", message = "You do not have permission to perform this action.") {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found.") {
    super(404, "NOT_FOUND", message);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export class RateLimitError extends AppError {
  constructor(retryAfterSeconds: number) {
    super(429, "RATE_LIMITED", "Too many requests. Try again later.", undefined, {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
    });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor() {
    super(503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable.");
  }
}

/**
 * Finds the PostgreSQL error inside a (possibly wrapped) error. Drizzle wraps
 * driver errors in DrizzleQueryError, whose message contains the SQL and its
 * parameters, so callers must never log or return the wrapper's message.
 */
export function getPgError(error: unknown): { code: string; constraint?: string } | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (typeof current === "object" && current !== null && "code" in current) {
      const { code } = current as { code: unknown };
      if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
        const constraint = (current as { constraint?: unknown }).constraint;
        return { code, constraint: typeof constraint === "string" ? constraint : undefined };
      }
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
export const PG_CHECK_VIOLATION = "23514";
