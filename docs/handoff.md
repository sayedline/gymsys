# Handoff Log

Newest entries first. Do not delete or rewrite earlier entries.

## 2026-12-10: Phase 1 — Core schema and authentication (`feat/core-schema-auth`)

**Status:** Complete (all quality gates pass). Uncommitted at the time of writing. Stacked on `feat/docker-compose` (commit `a1cf789`), which must merge first.

### Feature / Task Summary
The foundation for the Gym Management System:
- a Drizzle/PostgreSQL schema with real migrations for users, memberships, gym_classes and bookings;
- server-side sessions in Redis with HttpOnly cookies;
- a central RBAC layer with ownership (IDOR) scoping in every query;
- Zod validation on every input;
- JSON Route Handlers for auth, users, memberships, classes and bookings;
- 139 automated tests, 85 of which run against real PostgreSQL and Redis.

Decisions confirmed with the user:
- Public self-registration creates MEMBER accounts only.
- Booking requires an ACTIVE membership covering the class date.
- This branch stacks on the compose branch.

### Implementation Details
**Layout.** Root-level, because `@/*` maps to `./*`.
- `db/schema/*`: tables, enums, relations
- `db/client.ts`: pg Pool + Drizzle singleton
- `lib/env.ts`: lazily validated environment
- `lib/errors.ts`, `lib/http.ts`: error types, response helpers, the `respond()` wrapper, body/query parsing, Origin check
- `lib/redis.ts`
- `lib/auth/*`: password, session, cookies, guards, rate-limit
- `lib/authorization/policy.ts`: role permission matrix, `authorize()`, `requireRole()`
- `lib/validation/*`: Zod schemas
- `services/*`: all business rules, RBAC and ownership enforcement
- `app/api/**/route.ts`: thin handlers
- `scripts/create-admin.ts`

**Database schema and relationships**

| Table | Key columns | Relationships and constraints |
|---|---|---|
| `users` | `id` uuid (UUIDv7), `full_name` varchar(120), `email` varchar(254), `password_hash` (Argon2id PHC), `role` (ADMIN/TRAINER/MEMBER, default MEMBER), `status` (ACTIVE/INACTIVE/SUSPENDED) | CHECK `email = lower(btrim(email))`; UNIQUE email |
| `memberships` | `user_id`, `plan` (MONTHLY/QUARTERLY/ANNUAL), `start_date`/`end_date` (date), `status` (PENDING/ACTIVE/EXPIRED/CANCELLED) | FK → users; CHECK end ≥ start |
| `gym_classes` | `name`, `description`, `trainer_id`, `starts_at`/`ends_at` (timestamptz), `capacity`, `status` (SCHEDULED/CANCELLED/COMPLETED) | FK → users; CHECK ends > starts; CHECK capacity 1–500 |
| `bookings` | `member_id`, `class_id`, `status` (CONFIRMED/CANCELLED), `booked_at`, `cancelled_at` | FK → users and gym_classes; partial UNIQUE (member, class) WHERE CONFIRMED |

- All tables have `created_at`/`updated_at` (timestamptz). `updated_at` is maintained by Drizzle's `$onUpdate`.
- All FKs are `ON DELETE RESTRICT`: history is kept, so users are deactivated rather than deleted.
- Drizzle `relations()` are defined: user ↔ memberships, bookings, taught classes; class ↔ trainer, bookings.
- Primary keys use `uuidv7()` from **PostgreSQL 18** (compose and CI both run 18). Older servers would need `gen_random_uuid()` instead.

**Indexing strategy (B-tree).** Composite indexes put the equality column first and the range or sort column second, so each one also serves lookups and FK checks on its leading column. Separate single-column indexes on `memberships.user_id`, `gym_classes.trainer_id`, `bookings.member_id` and `bookings.class_id` would be redundant, so there are none.

| Index | Serves |
|---|---|
| `users_email_key` UNIQUE(email) | login lookup, uniqueness |
| `users_role_idx`(role) | admin filtering by role |
| `memberships_user_id_status_idx`(user_id, status) | a user's memberships, the booking eligibility check |
| `gym_classes_trainer_id_starts_at_idx`(trainer_id, starts_at) | a trainer's schedule in order, the trainer booking scope subquery |
| `gym_classes_starts_at_idx`(starts_at) | timetable range queries |
| `bookings_member_id_created_at_idx`(member_id, created_at) | a member's booking history, newest first |
| `bookings_class_id_status_idx`(class_id, status) | class roster, confirmed-count for capacity |
| `bookings_active_member_class_key` UNIQUE(member_id, class_id) WHERE status='CONFIRMED' | no duplicate active booking; rebooking after a cancellation is still allowed |

A standalone `bookings.status` index is omitted (low cardinality; the composites cover status filters).

**Authentication architecture**
- **Password:** Argon2id via `@node-rs/argon2` (m=19456 KiB, t=2, p=1, the OWASP baseline). An unknown email is checked against a dummy hash, so timing doesn't reveal which accounts exist. Wrong password, unknown email and inactive or suspended accounts all get the same 401 `INVALID_CREDENTIALS`.
- **Login:**
  1. Origin check, then Zod validation (email normalized).
  2. Rate limit (5 per 15 minutes per email; plus 20 per 15 minutes per IP only when `TRUST_PROXY=true`).
  3. Verify the password.
  4. Revoke any session token sent with the request (session fixation defence).
  5. Reset the email counter and create a new session.
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`, `Max-Age` = TTL. In production it is also `Secure` and named `__Host-gymsys_session`; in development and tests the name is `gymsys_session` without `Secure`. The token never appears in a response body.
- **Guards:**
  - `authenticate(token)` → `Actor {id, role}`.
  - `requireAuthFromRequest(req)` is for Route Handlers.
  - `requireAuth()` (reads `cookies()`, memoized per request) is ready for Server Components and Actions.
  - Role and status are re-read from PostgreSQL on every request.

**Redis session implementation**
- Token: 32 bytes from `crypto.randomBytes`, base64url (43 characters).
- Key `sess:<sha256(token)>` holds `{userId, createdAt}` with `EX` = `SESSION_TTL_SECONDS` (default 604800). The raw token is never stored.
- Set `user-sess:<userId>` indexes a user's sessions, so `revokeAllSessions` can remove them all.
- Logout deletes the session and clears the cookie (204, idempotent).
- An ADMIN role or status change revokes all of the target's sessions. A user found SUSPENDED or INACTIVE at authentication time is rejected, and their sessions are revoked.
- **Fail closed:** `disableOfflineQueue`, and every Redis failure becomes 503 (`withRedis`). A database failure is a generic 500. Neither ever authenticates.
- Rate-limit keys are `rl:<rule>:<sha256(identifier)>` (fixed window: `INCR` + `EXPIRE NX`).

**RBAC matrix (as implemented)**

| Operation | ADMIN | TRAINER | MEMBER |
|---|---|---|---|
| View or update own profile (`fullName` only) | ✓ | ✓ | ✓ |
| List users / view any user | ✓ | ✗ 403 / own only, else 404 | ✗ 403 / own only, else 404 |
| Change role or status of another user (revokes their sessions) | ✓ (never self) | ✗ 403 | ✗ 403 |
| View memberships | all | ✗ 403 | own only (other ids → 404) |
| Create or update memberships | ✓ | ✗ 403 | ✗ 403 |
| View classes | ✓ | ✓ | ✓ |
| Create class | for any active TRAINER | for self only | ✗ 403 |
| Update class (cancelling one cancels its bookings) | any | own classes (others → 403; cannot reassign) | ✗ 403 |
| View bookings | all | bookings in classes they teach | own |
| Create booking | for any active MEMBER (`memberId`) | ✗ 403 (deferred) | self only (`memberId` rejected) |
| Cancel booking (`DELETE`, soft) | any | classes they teach | own |

The role matrix lives in `lib/authorization/policy.ts` (`PERMISSIONS`). Ownership and assignment scoping lives in the service queries.

**IDOR prevention**
- The actor always comes from the validated session. Services never accept a client-supplied owner id as proof of ownership.
- Each read and mutation puts the resource id **and** the scope in the same `WHERE`:
  - bookings: `member_id = actor` for a MEMBER, or `class_id IN (classes WHERE trainer_id = actor)` for a TRAINER;
  - memberships: `user_id = actor`;
  - profiles: `id = actor` unless ADMIN.
- Out-of-scope resources return **404, identical to missing ones**, so other users' records can't be discovered. Role-level denials return 403.
- Cancellation is a scoped `UPDATE … RETURNING`. When no row comes back, a scoped re-select decides 404 (not visible) or 409 (already cancelled).
- Mass assignment is blocked by `z.strictObject`: unknown keys such as `role`, `status`, `memberId` or `userId` give 400. The booking body schema is chosen by the server-side role, so only ADMIN may send `memberId`.
- **Booking concurrency:**
  1. Lock the class row with `SELECT … FOR UPDATE` inside a transaction.
  2. Check that the class is SCHEDULED and in the future.
  3. Check for an ACTIVE membership covering the class date (UTC).
  4. Check for a duplicate booking, then count confirmed bookings against capacity.
  5. Insert. The partial unique index is the backstop (23505 → 409 `ALREADY_BOOKED`).

  Reducing capacity takes the same lock and is refused with 409 if it would go below the confirmed count.

### Files and Modules Changed
- **New:**
  - `db/schema/{enums,columns,users,memberships,gym-classes,bookings,relations,index}.ts`, `db/client.ts`
  - `drizzle.config.ts`, `drizzle/0000_init_core_schema.sql`, `drizzle/meta/*`
  - `lib/{env,errors,http,redis}.ts`, `lib/auth/{password,session,cookies,guards,rate-limit}.ts`, `lib/authorization/policy.ts`, `lib/validation/{common,auth,users,memberships,classes,bookings}.ts`
  - `services/{auth,users,memberships,classes,bookings}.ts`
  - 13 handlers under `app/api/` (auth/register, login, logout, me; users, users/me, users/[id]; memberships, memberships/[id]; classes, classes/[id]; bookings, bookings/[id])
  - `scripts/create-admin.ts`
  - `pnpm-workspace.yaml` (`allowBuilds: esbuild: true`; pnpm 12 blocks dependency install scripts by default, and drizzle-kit/tsx need esbuild's)
  - `tests/helpers/{test-env,global-setup,integration-setup,factories,route,server-only-stub}.ts`, `tests/unit/*.test.ts` (3 files), `tests/integration/*.test.ts` (5 files)
- **Modified:**
  - `package.json`: dependencies, plus `db:*` and `admin:create` scripts
  - `pnpm-lock.yaml`
  - `vitest.config.mts`: `integration` project, `server-only` alias, `unit` project excludes `tests/integration`
  - `.env.example`
  - `.github/workflows/ci.yml`: `TEST_*` env vars, migration-drift step
  - `README.md`: replaced the boilerplate with setup, migrations and API notes
  - `CLAUDE.md`: test projects, migration rule, reuse of the auth layer; 61 lines
- **Dependencies added:**
  - runtime: `drizzle-orm` 0.45.4, `pg` 8.23.1, `redis` 6.4.0, `zod` 4.6.7, `@node-rs/argon2` 2.2.2, `server-only`
  - dev: `drizzle-kit` 0.31.11, `@types/pg`, `tsx` 4.23.15

### Database Changes / Migrations
- `drizzle/0000_init_core_schema.sql`: 6 enums, 4 tables, 4 FKs, 5 CHECKs and 8 indexes, plus primary keys. It is the first migration, so there is no backfill. It can be reversed only by dropping the tables.
- Apply with `pnpm db:migrate`. The integration `globalSetup` applies the same migrations to `gymsys_test` on every test run.
- Workflow for future changes: edit `db/schema`, run `pnpm db:generate --name <change>`, review the SQL, commit. CI fails when the schema and `drizzle/` disagree.

### API / Server Actions Changes
- **Route Handlers:**
  - `POST /api/auth/register|login|logout`, `GET /api/auth/me`
  - `GET`/`PATCH /api/users/me`, `GET /api/users`, `GET`/`PATCH /api/users/[id]`
  - `GET`/`POST /api/memberships`, `GET`/`PATCH /api/memberships/[id]`
  - `GET`/`POST /api/classes`, `GET`/`PATCH /api/classes/[id]`
  - `GET`/`POST /api/bookings`, `GET`/`DELETE /api/bookings/[id]`
- **Responses:**
  - Success: `{ data }`; lists also carry `pagination {limit, offset}` (limit 1–100, default 20).
  - Errors: `{ error: { code, message, issues? } }`.
  - All responses send `Cache-Control: no-store`.
- **Request requirements:** mutations need a same-host `Origin` header and `Content-Type: application/json`, with a body of at most 64 KiB.
- **Status codes:**
  - 401 when unauthenticated; 403 for a role-level denial or failed CSRF check.
  - 404 for missing or out-of-scope resources; 409 for business conflicts.
  - 415 for the wrong content type, 429 when rate-limited, 503 when Redis is down.
- **Error handling:** `respond()` calls `unstable_rethrow` first, so Next.js control-flow errors aren't swallowed. A production build first exposed this: prerender bail-outs were being converted into logged 500s.
- **Server Actions:** none yet. `requireAuth()` exists for them.

### Authorization and Security Considerations
See the RBAC matrix and the IDOR section above. **Security audit (security-audit skill, read-only, this session):** 0 CRITICAL, 0 HIGH, 3 MEDIUM, 3 LOW, 6 INFO.
- **M1:** `clientIp()` takes the *first* `X-Forwarded-For` entry ([lib/http.ts:125](../lib/http.ts)). With `TRUST_PROXY=true` behind a proxy that appends to the header, the per-IP limit can be bypassed. Fix: use the right-most entry or a hop count.
- **M2:** the per-email login limit allows targeted lockout of an account for 15 minutes (confirmed by test).
- **M3:** with `TRUST_PROXY=false` there is no per-IP limit, so password spraying across emails and bulk registration are unthrottled.
- **L1:** registration reveals existing emails (409).
- **L2:** the body is read fully before the 64 KiB check.
- **L3:** the documented `ADMIN_PASSWORD=… pnpm admin:create` puts the password in shell history, and the script comment wrongly says otherwise.
- **INFO:** no idle timeout; no security headers yet (no UI); classes can be rescheduled into the past; dev-only esbuild advisory through drizzle-kit; UUIDv7 ids reveal creation time.
- **Audit checks:** no `NEXT_PUBLIC_` use, no `dangerouslySetInnerHTML`, no Server Actions, one `sql.raw` (on a code constant). Logs record only error names and codes, because Drizzle errors carry SQL parameters. `pnpm audit --prod` is clean.

### Manual Test Checklist
Performed this session against `next start` (production build) on port 3100 with curl:
- [x] Register a MEMBER → 201; the email comes back normalized and no password field is returned.
- [x] Register with `"role":"ADMIN"` → 400 `Unrecognized key: "role"`.
- [x] Login → 200 with `Set-Cookie: __Host-gymsys_session=…; Path=/; Max-Age=604800; Secure; HttpOnly; SameSite=lax` (no `Domain`) and `Cache-Control: no-store`.
- [x] ADMIN promotes a user to TRAINER (200), creates a membership (201) and creates a class for that trainer (201). The member books it (201).
- [x] Another member requests GET and DELETE on that booking → 404 `NOT_FOUND` both times.
- [x] Owner DELETE with `Origin: https://evil.example` → 403 `CSRF_REJECTED`.
- [x] Redis database 0 holds only `sess:<64-hex>` keys, with TTL ≈ 604798.
- [x] Logout → 204, and replaying the old cookie on `/api/auth/me` → 401.
- [x] `pnpm admin:create` creates an ADMIN (email normalized, `$argon2id$` hash) and refuses a duplicate email with exit code 1.

Not yet performed:
- [ ] Browser flow once there is UI: confirm the cookie is invisible to `document.cookie` and that a cross-site form POST is rejected.
- [ ] As TRAINER: list bookings shows only your classes; PATCH another trainer's class → 403.
- [ ] As MEMBER without a membership: book → 409 `MEMBERSHIP_REQUIRED`.
- [ ] Stop Redis (`docker compose stop redis`) and call `/api/auth/me` → 503, not 200. Then start it again.
- [ ] Six wrong logins for one email → 429 with `Retry-After`; then wait for the window to expire.
- [ ] Database checks after the flows: `SELECT status, count(*) FROM bookings GROUP BY 1`; confirm no row has two CONFIRMED bookings for the same member and class.

### Regression Test Recommendations
**Automated results (executed this session):** `pnpm verify` exits 0, with lint clean, typecheck clean, and **139/139 tests passed** in 9 files.

| File | Tests |
|---|---|
| unit/validation | 43 |
| unit/cookies | 5 |
| unit/password | 4 |
| integration/schema | 19 |
| integration/auth | 17 |
| integration/rbac | 29 |
| integration/idor | 12 |
| integration/bookings | 9 |
| dom/page | 1 |

Other checks run this session:
- `pnpm build` succeeds, with all 13 API routes dynamic.
- `pnpm db:check` and `pnpm db:generate` report no drift.

**Mutation checks (run, then reverted):**
- Removing the MEMBER booking scope → 4 tests fail.
- Removing the membership ownership scope → 2 tests fail.
- Removing the booking row lock → the concurrency test fails in 3 of 3 runs (6 bookings on a 3-place class).

**Test safety guards (verified):** the suite refuses a database not named `*_test` and Redis database 0.

Keep these green whenever a service query changes: `tests/integration/idor.test.ts`, `tests/integration/rbac.test.ts`, and the concurrency tests in `tests/integration/bookings.test.ts`.

Add when the related feature arrives:
- tests for password change and reset (which must revoke all sessions);
- Playwright E2E for the browser cookie and CSRF behaviour;
- a test for the M1 fix.

### Deployment / Configuration Notes
- **Environment** (`.env.example`):
  - `DATABASE_URL`, `REDIS_URL` (Redis database 0 for the app)
  - `SESSION_TTL_SECONDS` (default 604800, allowed 300–2592000)
  - `TRUST_PROXY` (default false; set true only behind a proxy that **overwrites** `X-Forwarded-*`, and see M1)
  - `TEST_DATABASE_URL` (must end in `_test`), `TEST_REDIS_URL` (database ≥ 1)
- **Startup:**
  1. `cp .env.example .env`
  2. `docker compose up -d --wait`
  3. `pnpm db:migrate`
  4. `ADMIN_NAME=… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm admin:create`
  5. `pnpm dev`
- **Production requirements:**
  - PostgreSQL 18+ (for `uuidv7()`).
  - HTTPS (`__Host-` cookies need `Secure`).
  - Redis with a password or ACL and TLS (`rediss://`).
  - Run `pnpm db:migrate` before starting a new release.
- **Local `.env`:** a local `.env` with randomly generated passwords was created this session (gitignored). The dev database contains smoke-test users, all `@example.com`.

### Known Issues / Follow-up Tasks
- Fix the audit findings M1 (X-Forwarded-For parsing), M2 (lockout keyed on email + IP, or back-off), M3 (edge or global rate limit, CAPTCHA or email verification), L2 (`Content-Length` pre-check) and L3 (admin password prompt; correct the comment and the README).
- Not built in Phase 1:
  - password change, reset and email verification;
  - a membership expiry job, plus a partial index `(end_date) WHERE status='ACTIVE'` for it;
  - overlap prevention for memberships and trainer schedules (`btree_gist` exclusion constraints);
  - TRAINER booking on a member's behalf; waitlists;
  - gym time zone (membership coverage uses UTC dates);
  - a plans table instead of the enum;
  - a DB trigger for `updated_at`;
  - idle or sliding sessions; an audit log;
  - security headers and CSP once there is UI;
  - membership status-transition rules;
  - stopping classes from being rescheduled into the past.
- Business rules needing clarification:
  - May members cancel after a class has started?
  - What should happen to bookings when a trainer is demoted?
  - Should one user be allowed several ACTIVE memberships at once?
- **Dependency notes:**
  - `drizzle-kit` 0.31 pulls in the deprecated `@esbuild-kit/*`, which brings a dev-only moderate advisory.
  - The ESLint 10 peer warning from `eslint-config-next` was there before this work.

## 2026-12-10: Docker Compose for PostgreSQL and Redis (`feat/docker-compose`)

**Status:** Complete

### Feature / Task Summary
Added `docker-compose.yml` with PostgreSQL and Redis for local development, an `.env.example` template, and an init script that creates a separate test database.

Context: the earlier work was committed as `cc2523c` and pushed to `origin/main` and `origin/feat/engineering-standards`. This task branched from `main`.

### Implementation Details
- **postgres:** `postgres:18-alpine`, the same major version as CI. Healthcheck is `pg_isready`. The named volume `postgres-data` is mounted at `/var/lib/postgresql`, the parent directory, because Postgres 18 images keep data in `/var/lib/postgresql/18/docker` (verified). Mounting the old `/var/lib/postgresql/data` path is wrong for 18+.
- **Test database:** `docker/postgres/init/01-create-test-database.sql` creates `gymsys_test` (the name CI uses) on first initialisation only.
- **redis:** `redis:8-alpine`, the same major version as CI. Password set with `--requirepass`; AOF persistence on (`--appendonly yes`) in the `redis-data` volume. `REDISCLI_AUTH` lets the healthcheck and `docker compose exec redis redis-cli` authenticate.
- **Ports:** both bound to `127.0.0.1` only. The host ports can be changed with `POSTGRES_PORT` and `REDIS_PORT`.
- **Required passwords:** `POSTGRES_PASSWORD` and `REDIS_PASSWORD` use `${VAR:?}`, so Compose refuses to start without them instead of falling back to a default password.
- **`.gitignore`:** added `!.env.example`, because the existing `.env*` rule would otherwise ignore the template. Real `.env` files are still ignored (verified with `git check-ignore`).

### Files and Modules Changed
- `docker-compose.yml` (new)
- `docker/postgres/init/01-create-test-database.sql` (new)
- `.env.example` (new)
- `.gitignore`: one exception line added

### Database Changes / Migrations
No schema changes. Two databases now exist after the first `up`: `gymsys` (development) and `gymsys_test` (tests). Init scripts run **only when the volume is empty**. To re-run them, or to change `POSTGRES_USER` or `POSTGRES_PASSWORD` after the first start, run `docker compose down -v` (this **deletes local data**).

### API / Server Actions Changes
None.

### Authorization and Security Considerations
- Database and Redis ports are not exposed beyond localhost.
- Redis requires a password. Without one, the server answers `NOAUTH Authentication required` (verified).
- Postgres rejects a wrong password on network connections (verified from a second container). Loopback connections *inside* the container are trusted by the official image. That is expected and is not reachable from the host.
- Limitation: the Redis password appears in the container command line (`docker inspect`, `ps` inside the container). This is acceptable for local development only. Production should use Docker secrets or a managed service with ACLs and TLS.
- `.env.example` contains only `change-me` placeholders.

### Manual Test Checklist
- [x] `docker compose config -q` with the variables set: valid.
- [x] Without `.env`: Compose fails with `required variable REDIS_PASSWORD is missing a value: Set REDIS_PASSWORD in .env`.
- [x] `up -d --wait` (throwaway project, ports 55432/56379): both services healthy and bound to `127.0.0.1`.
- [x] Databases `gymsys` and `gymsys_test` exist; server version 18.7; data directory `/var/lib/postgresql/18/docker`.
- [x] Redis: `PING` without a password gives `NOAUTH`; with the password gives `PONG`; `appendonly` is `yes`.
- [x] Postgres over the network: wrong password rejected, correct password connects to `gymsys_test`.
- [x] Throwaway containers, volumes, network and temporary env file removed afterwards.
- [ ] `cp .env.example .env`, set real passwords (and update them inside `DATABASE_URL` and `REDIS_URL`), then `docker compose up -d --wait`. Both services report healthy.
- [ ] Connect from the host with a GUI or CLI client using `DATABASE_URL`.
- [ ] `docker compose restart`. Data and Redis keys survive.
- [ ] `docker compose down` then `up`. Data survives. `down -v` wipes it and re-runs the init script.
- [ ] From another machine on the LAN, ports 5432 and 6379 should be unreachable.

### Regression Test Recommendations
- CI service containers in `.github/workflows/ci.yml` must stay on the same major versions as this file (Postgres 18, Redis 8). Update both together.
- Once Drizzle and a Redis client are added, add integration tests that connect using `DATABASE_URL` and `REDIS_URL` (pointing at `gymsys_test` locally).

### Deployment / Configuration Notes
- New env vars (see `.env.example`): `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `REDIS_PASSWORD`, `REDIS_PORT`, `DATABASE_URL`, `REDIS_URL`. Next.js also loads `.env`; none of these are `NEXT_PUBLIC_`, so they stay server-side.
- **Difference from CI:** CI's Redis has no password (`redis://localhost:6379`), while local Redis does (`redis://:<password>@localhost:6379`). App code must take the full `REDIS_URL` rather than assuming either form.
- Quality gates: `pnpm verify` passed (lint, typecheck, 1 test). No app code changed.

### Known Issues / Follow-up Tasks
- This compose file is development-only. A production deployment needs secrets management, TLS, backups and resource limits.
- `README.md` is still the create-next-app default. Add a "Local setup" section (copy `.env`, `docker compose up -d --wait`, `pnpm dev`).
- Consider an app service, or a `pnpm db:up` script, once there is a migration command to run after start-up.

## 2026-12-10: Typecheck script and Vitest setup (`feat/engineering-standards`)

**Status:** Complete

### Feature / Task Summary
Added the missing `typecheck` and `test` scripts so that `pnpm verify` (and therefore CI) can pass, and set up Vitest following the Next.js 16.5.1 bundled guide (`node_modules/next/dist/docs/app/guides/testing/vitest.md`).

**Supersedes:** the "Blocking" item in the CI workflow entry below. `pnpm verify` now passes locally.

### Implementation Details
- `typecheck`: `next typegen && tsc --noEmit`. Typegen must run first because `.next/` and `next-env.d.ts` are gitignored, so a clean checkout has no `LayoutProps`, `PageProps` or `RouteContext` types.
- `test`: `vitest run` (single run, used by `verify` and CI). `test:watch`: `vitest`.
- `vitest.config.mts` defines two projects:
  - `unit`: Node environment, `**/*.test.ts`, for business logic, services, Zod schemas and data access.
  - `dom`: jsdom environment, `**/*.test.tsx`, for React components. `vitest.setup.ts` registers Testing Library `cleanup` after each test, since globals are off.
- `@/*` imports resolve through Vite 8's native `resolve.tsconfigPaths`. The guide's `vite-tsconfig-paths` plugin was installed, then removed: it is redundant on Vite 8 and pulled in the deprecated `tsconfck`.
- `@types/node` was bumped from 20 to 26 to match the Node 26 runtime used locally and in CI (the guide asks for types that match the runtime; Vitest 5 needs newer Node types).
- CI: the separate `next typegen` step was removed from `.github/workflows/ci.yml`, because `pnpm typecheck` now runs it.
- `CLAUDE.md`: added one line on the test file conventions and the async Server Component limitation.

### Files and Modules Changed
- `package.json`: scripts `typecheck`, `test`, `test:watch`. New dev dependencies: `vitest` 5.1.2, `@vitejs/plugin-react` 6.3.1, `jsdom` 31.0.1, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2. `@types/node` changed from ^20 to ^26.
- `pnpm-lock.yaml`
- `vitest.config.mts` (new)
- `vitest.setup.ts` (new)
- `__tests__/page.test.tsx` (new): smoke test that the home page renders an `h1`.
- `.github/workflows/ci.yml`: typegen step removed.
- `CLAUDE.md`: one line added under Quality gates.

### Database Changes / Migrations
None.

### API / Server Actions Changes
None.

### Authorization and Security Considerations
None at runtime; the changes are dev dependencies only. The pnpm install reported "Lockfile passes supply-chain policies". `pnpm audit` was not run.

### Manual Test Checklist
- [x] `pnpm verify` run locally: exit 0. Lint passed, typecheck passed (types generated, then `tsc` clean), 1 test file / 1 test passed.
- [x] `pnpm test --reporter=verbose`: the page test ran in the `dom` (jsdom) project.
- [ ] Delete `.next/` and run `pnpm typecheck`. It should regenerate the types and pass, as on a clean CI checkout.
- [ ] Add a deliberately failing assertion and run `pnpm verify`. It should exit non-zero; then revert the change.
- [ ] Add a `*.test.ts` file and confirm it runs in the `unit` project (`pnpm test --reporter=verbose` shows `|unit|`).
- [ ] Run `pnpm test:watch`. It should stay in watch mode and re-run on save.
- [ ] Open a PR into `main`. The CI check should now pass.

### Regression Test Recommendations
- `__tests__/page.test.tsx` tests the create-next-app placeholder page. Replace it when the real home page is built.
- Add `unit` tests with the first service, Zod schema or authorization helper (`requireRole`, ownership checks), including the negative and IDOR cases from `CLAUDE.md`.

### Deployment / Configuration Notes
- Requires Node 24.15+ (Vitest 5 and jsdom 31). Both local (26.15.0) and CI (26) meet this. Next.js on its own needs only 20.9.
- No environment variables were added.

### Known Issues / Follow-up Tasks
- When `server-only` is installed, importing it in Vitest will throw. Add an alias in `vitest.config.mts` (for example `resolve.alias: { "server-only": <empty module> }`) at that point.
- Vitest cannot render `async` Server Components. Add Playwright for E2E coverage of those.
- Database and Redis integration tests need a Postgres and Redis client and a test database setup (migrate, then truncate between tests). CI already provides `DATABASE_URL` and `REDIS_URL`.
- Pre-existing, not caused by this change: `pnpm peers check` reports that ESLint 10 is outside the peer range of `eslint-plugin-import`, `eslint-plugin-jsx-a11y` and `eslint-plugin-react`, which come from `eslint-config-next`. Lint still runs cleanly.

## 2026-12-10: CI workflow for pull requests (`feat/engineering-standards`)

**Status:** Partial. The workflow exists, but `pnpm verify` cannot pass until the `typecheck` and `test` scripts are added.

### Feature / Task Summary
Added a GitHub Actions workflow that runs on every pull request targeting `main`. It starts PostgreSQL and Redis service containers and runs `pnpm verify` (lint, typecheck, test).

### Implementation Details
- Trigger: `pull_request` with `branches: [main]` (opened, synchronize and reopened events). It does not run on pushes.
- One job, `verify`, on `ubuntu-latest` with a 20-minute timeout.
- Service containers: `postgres:18-alpine` (user, password and database `gymsys` / `gymsys` / `gymsys_test`, port 5432, `pg_isready` health check) and `redis:8-alpine` (port 6379, `redis-cli ping` health check). Steps start only after both are healthy.
- Toolchain: `pnpm/action-setup@v6` (pnpm 12) and `actions/setup-node@v7` (Node 26, with the pnpm store cached), then `pnpm install --frozen-lockfile`.
- `pnpm exec next typegen` runs before `pnpm verify`. `.next/` and `next-env.d.ts` are gitignored, so without it `tsc` cannot resolve `LayoutProps`, `PageProps` and `RouteContext` on a clean checkout.
- `permissions: contents: read` (least privilege). A concurrency group per PR cancels superseded runs.

### Files and Modules Changed
- `.github/workflows/ci.yml` (new)

### Database Changes / Migrations
None. The CI database is empty and thrown away after each run. When Drizzle migrations exist, add a `pnpm db:migrate` step before `pnpm verify`.

### API / Server Actions Changes
None.

### Authorization and Security Considerations
- The token has read-only repository scope; no write permissions are granted.
- The trigger is `pull_request`, not `pull_request_target`, so PRs from forks run without repository secrets.
- `POSTGRES_PASSWORD` and the URLs in the workflow are throwaway credentials for ephemeral containers. Real secrets must go in GitHub Actions secrets, never in the workflow file.
- Actions are pinned to major tags (`@v7`, `@v6`). Pinning to commit SHAs would harden this against a tag being moved.

### Manual Test Checklist
- [ ] Open a PR from a `feat/*` branch into `main`. The **CI / Lint, typecheck and test** check appears and starts.
- [ ] In the run log, the Postgres and Redis containers report healthy before "Check out code".
- [ ] The "Generate Next.js types" step prints `Types generated successfully`.
- [ ] Until the `typecheck` script exists, "Verify" fails with `Command "typecheck" not found`. This confirms the gate blocks the PR.
- [ ] After adding the `typecheck` and `test` scripts, push again. "Verify" passes and the check turns green.
- [ ] Push two commits quickly to the same PR. The first run is cancelled (concurrency).
- [ ] Open a PR targeting a branch other than `main`. CI does not run.
- [ ] A direct push to a branch (no PR) does not trigger CI.
- [ ] Once a test connects to the database, a test using `DATABASE_URL` and `REDIS_URL` reaches the services (for example, `SELECT 1` and `PING`).
- [x] `pnpm exec next typegen` run locally: succeeded.
- [x] `pnpm exec tsc --noEmit` run locally after typegen: exit 0.
- [x] `pnpm verify` run locally: **failed**, `Command "typecheck" not found` (expected; see Known Issues).

### Regression Test Recommendations
- Make the "CI / Lint, typecheck and test" check required in `main`'s branch protection so a failing PR cannot merge.
- When the test runner is added, include at least one integration test that touches Postgres and Redis, so that a broken service configuration fails CI instead of passing silently.

### Deployment / Configuration Notes
- Env vars set in CI: `DATABASE_URL`, `REDIS_URL`, `NODE_ENV=test`, `NEXT_TELEMETRY_DISABLED`. The app must read its connection settings from these names.
- `package.json` has no `packageManager` field, so the workflow sets pnpm 12 explicitly. Adding `"packageManager": "pnpm@12.x.y"` would let `pnpm/action-setup` read it, and the `version:` input should then be removed.
- Postgres 18, Redis 8 and Node 26 are assumptions. Align them with `docker-compose.yml` when it is created.

### Known Issues / Follow-up Tasks
- **Blocking:** `package.json` has no `typecheck` or `test` script, so `pnpm verify` fails. Suggested: `"typecheck": "next typegen && tsc --noEmit"` (which makes the CI typegen step redundant) plus a test runner (Vitest suggested).
- The workflow YAML was reviewed by hand but not run through a parser or `actionlint` locally. The first PR run will confirm it.
- Add a migration step once Drizzle is set up.
- Consider pinning actions to commit SHAs.

## 2026-12-10: Engineering standards and Claude skills (`feat/engineering-standards`)

**Status:** Complete

### Feature / Task Summary
Set up project governance for Claude Code: root `CLAUDE.md` (git workflow, quality gates, architecture, RBAC and security rules) and two project skills, `feature-handoff` and `security-audit`.

### Implementation Details
- `CLAUDE.md` (58 lines) imports `@AGENTS.md` so the Next.js-managed agent rules still apply.
- `feature-handoff` produces this file. `security-audit` produces severity-ranked reports, is read-only by default, and separates Confirmed findings from Potential ones and Assumptions.
- Rules are adapted to Next.js 16: `proxy.ts` (not middleware) is only for quick checks, authorization belongs in a Data Access Layer, and with `cacheComponents` enabled cached data must be keyed by user id.

### Files and Modules Changed
- `CLAUDE.md` (new)
- `.claude/skills/feature-handoff/SKILL.md` (new)
- `.claude/skills/security-audit/SKILL.md` (new)

### Database Changes / Migrations
None.

### API / Server Actions Changes
None.

### Authorization and Security Considerations
These are documentation only. They define the required RBAC, IDOR, Zod and secret-handling rules for `ADMIN`, `TRAINER` and `MEMBER`; no code enforces them yet.

### Manual Test Checklist
- [x] Both skills are picked up by Claude Code. Confirmed this session: the harness listed `feature-handoff` and `security-audit`, and `feature-handoff` was launched to write this entry.
- [x] `CLAUDE.md` is under 80 lines (`wc -l` gives 58).
- [ ] In a new session on `main`, ask for a code change. Claude should create a `feat/*` branch before editing.
- [ ] Ask Claude for a "security audit". The `security-audit` skill should activate and produce the 10-section report without editing code.

### Regression Test Recommendations
None (no runtime code changed).

### Deployment / Configuration Notes
None.

### Known Issues / Follow-up Tasks
- The quality gates reference `pnpm typecheck` and `pnpm test`, which do not exist yet (see the CI entry above).
- Zod, Drizzle, `server-only`, a Redis client and Docker Compose are referenced in the rules but not yet installed or set up.
- Nothing is committed. The repository has no commits; the first commit on this branch should include the scaffold plus these files.
