---
name: feature-handoff
description: Write a reproducible handoff for a finished feature or development session. Reviews the changes, builds a role-aware manual test checklist (ADMIN, TRAINER, MEMBER) and appends a dated entry to docs/handoff.md. Use at the end of every session that changed code, or when asked for a "handoff", "session summary", "test checklist" or "what changed".
---

# Feature Handoff

Leave the next developer, or the next session, able to understand, test and deploy the work without reading the whole diff. Report only what is true: an unrun test is never described as passed.

## Step 1: Collect the changes

1. Run `git branch --show-current`, `git status` and `git log --oneline main..HEAD`. If `main` has no commits, use `git log --oneline` instead.
2. Read the diff: `git diff main...HEAD` for commits on the branch plus `git diff` and `git diff --staged` for uncommitted work. List untracked files too.
3. Read each changed file far enough to understand its behaviour. Do not summarize from file names alone.

## Step 2: Map what was affected

Record each item that applies, with file paths:

- **Routes and pages**: `app/**/page.tsx`, `layout.tsx`, `route.ts`, `proxy.ts`.
- **Server Actions**: files or functions with `"use server"`. Note each action's role requirement.
- **APIs**: Route Handlers, with method, path, auth requirement and request/response shape.
- **Database**: Drizzle schema changes, new or changed tables, columns, indexes and constraints, and migration files. Note whether each migration is reversible and whether existing data needs a backfill.
- **Redis**: key patterns, TTLs, rate-limit rules, session data.
- **Configuration**: new or changed env vars (name and purpose only, **never values**), `next.config.ts`, Docker Compose services, new dependencies.
- **Authorization**: which roles reach each new or changed operation, and where the ownership check lives.

## Step 3: Build the manual test checklist

Write concrete, reproducible steps: which user, which URL or action, what input, what result. Cover each category that applies:

- **Positive**: the main flow works for each allowed role.
- **Negative**: missing records, duplicates, conflicting state (for example, booking a full class, renewing an expired plan).
- **Validation**: empty, too long, wrong type, malformed id, extra unexpected fields. Expect a clear error and no partial write.
- **Authorization**: unauthenticated user is rejected; a forbidden role is rejected server-side even when calling the action or endpoint directly (not just a hidden button).
- **IDOR**: a MEMBER requests another member's record by changing the id; a TRAINER requests a member not assigned to them. Expect 403 or 404, with no data leaked.
- **Edge cases**: boundaries (dates, time zones, zero amounts, capacity limits), concurrent submissions, retries.
- **Role matrix**: when roles behave differently, include a table:

  | Scenario | ADMIN | TRAINER | MEMBER |
  |---|---|---|---|

- **Database checks**: SQL or Drizzle queries confirming rows were written or left unchanged, and that a failed transaction rolled back fully.
- **Redis checks**: for example `redis-cli --scan --pattern '<prefix>:*'` and `TTL <key>`; confirm the rate limit triggers and resets, and cached data is invalidated after a write.

Use checkboxes (`- [ ]`). Mark an item `[x]` only if you actually performed it in this session, and say how.

## Step 4: Record verification honestly

- List each command you ran (`pnpm lint`, `pnpm typecheck`, `pnpm test`, migrations) with its real outcome: passed, failed (with the key error) or **not run** (with the reason).
- Separate **completed** work from **pending** work.
- List known limitations, TODOs, shortcuts taken and follow-up tasks.

## Step 5: Update docs/handoff.md

1. If `docs/handoff.md` exists, read it in full first. **Do not delete or rewrite earlier entries**; they are the project history. Add the new entry at the top, below the file's title. Correct an earlier entry only when it is now wrong, and say so in the new entry.
2. If it does not exist, create it with a `# Handoff Log` title followed by the entry.
3. Use this structure for each entry:

```markdown
## YYYY-MM-DD: <feature or task> (`feat/<branch>`)

**Status:** Complete | Partial | Blocked

### Feature / Task Summary
### Implementation Details
### Files and Modules Changed
### Database Changes / Migrations
### API / Server Actions Changes
### Authorization and Security Considerations
### Manual Test Checklist
### Regression Test Recommendations
### Deployment / Configuration Notes
### Known Issues / Follow-up Tasks
```

Write "None" under a heading that does not apply rather than leaving it out. Under Regression Test Recommendations, name the existing flows that the change could break and the automated tests that should be added.

## Step 6: Final response

End the session's reply with:

1. A short summary of what was done.
2. **Completed** and **Pending** lists.
3. The quality gate results exactly as run (or not run).
4. The full Manual Test Checklist.
5. A pointer to the updated `docs/handoff.md` entry.

Never claim a test, migration or gate was executed unless it actually was in this session.
