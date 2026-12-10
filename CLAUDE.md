# Gym Management System

Next.js 16.5.1 (App Router, `cacheComponents` on) · TypeScript strict · PostgreSQL + Drizzle ORM · Redis · Docker Compose · pnpm.

@AGENTS.md

Next.js 16 differs from older versions: read the guide in `node_modules/next/dist/docs/` before using an API. Request interception is `proxy.ts` (formerly middleware).

## Git workflow (mandatory)

- Run `git branch --show-current` before changing any file.
- Never work on, commit to, or push to `main`.
- Every task uses its own `feat/<feature-name>` branch (kebab-case). If on `main`, create or switch to one before editing.
- Run `git status` first. Never overwrite, revert, stash or discard uncommitted changes you did not make; ask if they are in the way.
- Commit only when asked; never force-push or skip hooks.

## Quality gates (mandatory)

A task is complete only when all three pass:

```bash
pnpm lint
pnpm typecheck
pnpm test
```

- Never add `@ts-ignore`, `@ts-expect-error`, `as any`, or `eslint-disable` to get green; fix the cause. A suppression that is truly needed carries a comment explaining why.
- Never skip, delete, `.only` or weaken a failing test to claim completion.
- If a gate script is missing or cannot run, say so plainly and report the gate as not run, never as passed.
- `pnpm verify` runs all three. Vitest projects: `unit` (`*.test.ts`, Node), `dom` (`*.test.tsx`, jsdom), `integration` (`tests/integration/`, real Postgres + Redis; needs `docker compose up -d --wait`). Vitest cannot render `async` Server Components; cover those with E2E tests.
- Schema changes go through `pnpm db:generate`; commit the reviewed SQL in `drizzle/`. Never edit an applied migration.
- Reuse the existing auth layer: `requireAuth()` / `requireAuthFromRequest()` (`lib/auth/guards.ts`), `authorize()` (`lib/authorization/policy.ts`), and scope queries in `services/`.

## Architecture

- Server Components by default. Add `"use client"` only for browser interactivity (state, effects, event handlers, browser APIs), as low in the tree as possible.
- Business logic lives in server-only modules (`import "server-only"`), never in UI components. Components call services; services call the data layer.
- All database access goes through Drizzle. No raw SQL string building; use Drizzle's `sql` template tag if raw SQL is unavoidable.
- Wrap multi-step writes that must be atomic (payments plus subscription changes, bookings, role changes) in `db.transaction()`.
- Redis is for caching, rate limiting and session data only; PostgreSQL is the source of truth. Every key has a namespace and a TTL.
- With Cache Components, never read `cookies()`/`headers()` inside plain `"use cache"`. Resolve the user first, then pass the user id into the cached function so it is part of the cache key.
- Strict TypeScript: no `any`; use `unknown` and narrow. Derive types from Zod schemas and Drizzle tables rather than duplicating them.

## Security and authorization (mandatory)

Roles: `ADMIN`, `TRAINER`, `MEMBER`.

- Enforce RBAC on the server, in a central Data Access Layer (e.g. `requireUser()`, `requireRole()`). Hidden UI, `proxy.ts` redirects and client checks are UX, not security.
- Every Server Action and Route Handler is a public endpoint: authenticate, authorize, then validate, before doing any work.
- Validate all external input with Zod (form data, JSON bodies, params, `searchParams`, headers, webhooks). Use `.strict()` objects; never spread raw input into a DB insert or update (mass assignment).
- Prevent IDOR: scope every query by ownership, e.g. `where(and(eq(t.id, id), eq(t.memberId, session.userId)))`. Trainers may reach only their assigned members. Return 404 or 403 when a resource is not visible.
- Never trust client-supplied user ids, roles, prices or ownership fields; take identity and role from the server-side session only.
- Only ADMIN may change roles; nobody may raise their own privileges.
- Return DTOs with only the fields needed; never send password hashes, tokens or internal fields to the client.
- Secrets live in server-only env vars. Never prefix a secret with `NEXT_PUBLIC_`, never import it into client code, never log it or log personal data.
- Session cookies: `httpOnly`, `secure`, `sameSite=lax` or stricter. Rate-limit auth and other sensitive endpoints via Redis.

## Skills

- `feature-handoff`: run at the end of every session that changed code; updates `docs/handoff.md`.
- `security-audit`: run for security reviews, and before merging auth, RBAC, payment or data-access changes.
