# Gym Management System

Next.js 16.5.1 (App Router) · TypeScript (strict) · PostgreSQL 18 + Drizzle ORM · Redis 8 · Zod · pnpm.

Engineering rules for contributors and AI agents are in [CLAUDE.md](CLAUDE.md). Implementation history and test checklists are in [docs/handoff.md](docs/handoff.md).

## Requirements

- Node.js 24.15+ (CI uses 26); pnpm 12
- Docker with Compose v2

## Local setup

```bash
pnpm install
cp .env.example .env            # then replace every "change-me" (and the same values inside the URLs)
docker compose up -d --wait     # PostgreSQL + Redis on 127.0.0.1 only
pnpm db:migrate                 # apply migrations to the development database

# Create the first administrator (values are read from the environment, not arguments)
ADMIN_NAME="Gym Admin" ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='at-least-12-chars' pnpm admin:create

pnpm dev                        # http://localhost:3000
```

The Postgres container creates `gymsys` (development) and `gymsys_test` (integration tests) on first start.

## Quality gates

```bash
pnpm verify    # = pnpm lint && pnpm typecheck && pnpm test
```

`pnpm test` runs three Vitest projects:

| Project | Files | Needs |
|---|---|---|
| `unit` | `**/*.test.ts` (outside `tests/integration`) | nothing |
| `dom` | `**/*.test.tsx` | nothing |
| `integration` | `tests/integration/**/*.test.ts` | Docker services, `TEST_DATABASE_URL`, `TEST_REDIS_URL` |

The integration suite **truncates tables and flushes Redis**. It refuses to run unless the database name ends in `_test` and the Redis database index is not 0. Run one project with `pnpm exec vitest run --project unit`.

## Database migrations

Schema lives in `db/schema/`; generated SQL migrations live in `drizzle/` and are committed.

```bash
pnpm db:generate --name <change_name>   # after editing db/schema: writes drizzle/NNNN_<change_name>.sql
pnpm db:check                           # consistency check of the migration history
pnpm db:migrate                         # apply pending migrations to DATABASE_URL
pnpm db:studio                          # browse data
```

Review every generated SQL file before committing it. CI fails if `db/schema` changes without a matching migration.

## API (Phase 1)

All endpoints are JSON Route Handlers under `/api`. Authentication uses an HttpOnly session cookie set by `POST /api/auth/login`. Mutating requests (`POST`, `PATCH`, `DELETE`) must send an `Origin` header matching the host (browsers do this automatically). With curl:

```bash
curl -i -X POST http://localhost:3000/api/auth/login \
  -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"..."}'
```

| Endpoint | Purpose |
|---|---|
| `POST /api/auth/register` · `login` · `logout`, `GET /api/auth/me` | Account and session |
| `GET`/`PATCH /api/users/me`, `GET /api/users`, `GET`/`PATCH /api/users/:id` | Profiles; role/status changes (ADMIN) |
| `GET`/`POST /api/memberships`, `GET`/`PATCH /api/memberships/:id` | Memberships |
| `GET`/`POST /api/classes`, `GET`/`PATCH /api/classes/:id` | Class timetable |
| `GET`/`POST /api/bookings`, `GET`/`DELETE /api/bookings/:id` | Bookings (DELETE cancels) |

The full permission matrix is in `docs/handoff.md`. Errors use `{ "error": { "code", "message", "issues"? } }`.
