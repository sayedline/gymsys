---
name: security-audit
description: Systematic security review of the Gym Management System (Next.js App Router, Drizzle/PostgreSQL, Redis). Checks server-side RBAC for ADMIN/TRAINER/MEMBER, IDOR and ownership checks, Zod validation, sessions, cookies, secrets and dependencies, and produces a severity-ranked report with evidence. Use when asked for a "security audit", "security review", "pentest the code", "check for IDOR/RBAC issues", or before merging auth, payment or data-access changes. Read-only unless fixes are explicitly requested.
---

# Security Audit

Audit the code as an attacker would: assume every Server Action and Route Handler can be called directly with any payload, by any logged-in role or by nobody.

## Ground rules

- **Read-only by default.** Do not modify production code during an audit unless the user explicitly asks for fixes. If fixes are requested, follow the CLAUDE.md git workflow and quality gates.
- **Evidence or it is not a finding.** A finding is **Confirmed** only when you can point at the exact code path (file:line) that allows the attack, and ideally reproduce it. Anything else is **Potential**, stating what would need to be true, or an **Assumption**, stating what you could not see. Never present a hypothetical issue as confirmed.
- Never print real secret values in the report; give the file and variable name only.

## Step 1: Define the scope and map the attack surface

1. Agree the scope: the whole repo, a branch diff (`git diff main...HEAD`) or named modules. Record the commit (`git rev-parse HEAD`) audited.
2. Enumerate entry points:
   - Server Actions: search for the `use server` directive in `.ts`/`.tsx` files, excluding `node_modules` and `.next`
   - Route Handlers: `app/**/route.ts`; Proxy: `proxy.ts`
   - Pages that fetch data: `app/**/page.tsx`, `layout.tsx`
3. Locate the auth/session module, the Data Access Layer (`requireUser`, `requireRole`, etc.), the Drizzle schema, Redis usage and env var access.
4. For each entry point, record: auth required? role required? which resource ids it accepts? where the ownership check lives?

## Step 2: Run the checks

### Authentication and authorization
- Entry points that do work without verifying the session server-side (authentication bypass).
- RBAC enforced only in `proxy.ts`, layouts, hidden UI or client components. Layouts do not re-run on every navigation, and Server Actions are reachable without the page.
- Role taken from the client (form field, header, query, JWT claim not verified server-side).
- Privilege escalation: a user able to set their own `role`, or a TRAINER/MEMBER reaching ADMIN operations.
- Insecure role assignment: default role on sign-up, invite or role-change flows without an ADMIN check.

### IDOR
For every operation that takes an id, confirm the database query itself is scoped to the caller:
- A MEMBER reading or changing another member's profile, subscriptions, payments, attendance or personal or health records.
- A TRAINER reaching members not assigned to them; check that the trainer-member assignment is in the query.
- Update and delete by id alone (`where(eq(t.id, id))`) with no owner or role condition.
- Fetch-then-check patterns where the check can be skipped, or where list endpoints leak other users' rows.

### Input validation
- Server Actions or Route Handlers without a Zod schema, or with `.passthrough()` or loose objects.
- Mass assignment: spreading parsed or raw input into `insert`/`update` so that `role`, `memberId`, `price`, `status` and the like can be set.
- Unsafe SQL: `sql.raw()`, string concatenation or interpolation into SQL, unvalidated sort or column names.
- Identifiers not validated (UUID/int format) and untrusted input reaching payments, role changes, file paths, redirects or outbound URLs (SSRF, open redirect).

### Application security
- XSS: `dangerouslySetInnerHTML`, unsanitized rich text, user-controlled `href` (`javascript:`), missing CSP.
- CSRF: mutations through GET Route Handlers; custom POST handlers without origin checks or SameSite cookies; `serverActions.allowedOrigins` too broad.
- Sessions: rotation on login and privilege change, invalidation on logout and password change, expiry, Redis session revocation.
- Cookies: `httpOnly`, `secure`, `sameSite`, `path`, sensible `maxAge`.
- Redis: authentication and network exposure in Docker Compose, key namespacing, TTLs, rate limits on login, sign-up, password reset and payment endpoints.
- Data exposure: full DB rows passed to Client Components, password hashes or tokens in responses, verbose errors or stack traces returned to users.
- Env leakage: secrets with `NEXT_PUBLIC_`, server modules missing `import "server-only"`, `.env*` committed, secrets in `docker-compose.yml`.
- Caching: user-specific data in a `"use cache"` scope not keyed by user id, which leaks across users.
- File uploads (if present): type and size checks, storage outside the public path, generated filenames, no path traversal.
- Dependencies: run `pnpm audit --prod` and report real results.

### Database security
- Multi-step writes (payment plus subscription, booking plus capacity) not in `db.transaction()`, or with race conditions (check-then-insert without locks or unique constraints).
- Missing ownership filters, or missing foreign keys and unique constraints that the app relies on.
- Sensitive data stored unnecessarily or in plaintext (card data, health notes, tokens) or written to logs.

## Step 3: Classify the severity

| Severity | Meaning |
|---|---|
| CRITICAL | Remotely exploitable without special conditions: auth bypass, privilege escalation to ADMIN, mass data exposure, SQL injection. |
| HIGH | Exploitable by a logged-in user: IDOR on personal or payment data, missing RBAC on a mutation. |
| MEDIUM | Needs specific conditions, or has limited impact: missing rate limit, weak cookie flags, a validation gap without a known exploit. |
| LOW | Defence-in-depth gaps, minor information disclosure. |
| INFO | Observations, hardening suggestions, good practices noticed. |

## Step 4: Write the report

Write the report in the reply (and to `docs/security/audit-YYYY-MM-DD.md` if the user wants a file). Use this structure:

1. **Executive Summary**: overall posture, counts per severity, the top risks.
2. **Scope of Review**: commit, paths covered, paths excluded, what could not be checked.
3. **Critical Findings**
4. **High-Severity Findings**
5. **Medium-Severity Findings**
6. **Low-Severity Findings**
7. **Informational Findings**
8. **Evidence**
9. **Recommended Remediation**
10. **Verification and Retest Results**

For each finding in sections 3 to 7, give:

```
### [SEVERITY] <ID>: <title>
Status: Confirmed | Potential | Assumption
Location: path/to/file.ts:LINE
Description: what is wrong and why it matters
Attack scenario: which role does what, and what they gain
Evidence: the relevant code excerpt (see section 8)
Remediation: the specific fix (see section 9)
```

In **Verification and Retest Results**, list each check actually performed (commands run, requests replayed, tests written) and its result. Write "Not retested" when no fix has been verified. Never mark a finding fixed without retesting it.
