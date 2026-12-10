# Handoff Log

Newest entries first. Do not delete or rewrite earlier entries.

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
