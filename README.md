# TeamDesk

A small multi-tenant time-off tool: people ask for vacation or sick leave inside a
workspace, owners and admins decide, and every decision is checked against the rules
that a real HR tool lives by. Built with Next.js (App Router), PostgreSQL and Prisma.

![The dashboard](docs/dashboard.png)

## What it does

- **Workspaces (tenants).** A person can belong to more than one workspace with a
  different role in each, and switches between them. Every row of leave data belongs to
  a tenant, and every query is scoped by it.
- **Roles.** `OWNER`, `ADMIN`, `MEMBER`. Members see only their own requests. Owners and
  admins see everyone's and can decide.
- **Requests.** A request has a type (vacation or sick), a first and last day, an optional
  note, and a computed number of working days (weekends skipped).
- **Balances.** Each workspace sets an annual vacation allowance. Approving vacation
  draws on it; sick leave does not. Cancelling an approved request gives the days back,
  because the balance is derived from approved rows rather than stored and decremented.

## The rules, in one place

`src/domain/leave.ts` holds them as pure functions, so they can be read and tested
without a database:

| Rule | Behaviour |
| --- | --- |
| Window | Last day cannot precede the first; at most 30 calendar days; must contain at least one weekday |
| Overlap | A person cannot hold two open (pending or approved) requests that touch |
| Decision rights | Only owners and admins decide; nobody decides their own request |
| Balance | Vacation cannot exceed what is left that year; sick leave is exempt |
| Rejection | Requires a reason of at least 3 characters, which is stored |
| Transitions | Pending → approved, rejected or cancelled; approved → cancelled; rejected and cancelled are final |

`src/lib/leave-service.ts` is the only place that talks to the database, and it wraps each
rule in the transaction it needs (for example, it recomputes the year's approved days
before approving).

## Running it locally

Requires Node 20+.

```bash
npm install

# a real Postgres, from binaries that ship with the project - no system database,
# no Docker, no hosted account
node scripts/db-run.mjs npx prisma migrate deploy
node scripts/db-run.mjs node --experimental-strip-types prisma/seed.ts

# tests: unit rules plus integration tests against that same Postgres.
# The database tests clear the tables, so run the seed again afterwards.
npm test
npm run db:seed

# the app
node scripts/db-run.mjs npm run dev     # http://localhost:3000
```

`scripts/db-run.mjs` starts the cluster on port 55433, runs whatever command you give it
with `DATABASE_URL` set, then stops the cluster. The data directory is `.pgdata/` and is
git-ignored.

The seed creates two workspaces (Acme Studio, 20 days; Globex Lab, 12 days) and four
people, including one who belongs to both. Sign-in is a picker, not a password: the app
sets a signed cookie naming the person.

## Tests

```bash
npm test        # 37 tests: 21 rule tests, 16 database tests
```

They reset the tables they use, so a seeded demo needs `npm run db:seed` again after a
test run.

The database tests run against a real Postgres and cover the paths that only a database
can show: overlap detection, the balance check inside a transaction, cancelling an
approved request, and tenant isolation (a request in another tenant is not found, and
cannot be decided even by its owner).

## Schema

`prisma/schema.prisma`, one migration in `prisma/migrations/`:

- `Tenant` — name, slug, `annualLeaveDays`
- `User` — email, name
- `Membership` — the join that carries the role, unique per (tenant, user)
- `LeaveRequest` — tenant, requester, type, dates, working days, status, decision note,
  who decided and when

Indexes on `(tenantId, status)` and `(userId, startDate)`, cascading deletes from tenant
and user.

## Live

https://teamdesk-chi.vercel.app - deployed on Vercel from `main`, with a Prisma Postgres
database provisioned through Vercel's own integration on the project. `DATABASE_URL` and
friends come from that integration; `SESSION_SECRET` is set on the project. The database
was migrated with `prisma migrate deploy` and seeded with the demo data, so the sign-in
picker lists the four seeded people. The seeded request in the screenshots was created and
approved through the live UI.

## Deploying it somewhere else

What is needed:

1. A Postgres database (Neon or Supabase free tier works). Set `DATABASE_URL`.
2. `npx prisma migrate deploy` against it, and optionally the seed.
3. `SESSION_SECRET` set to a real random value — the cookie is HMAC-signed with it.
4. Any Node host that runs `next build` then `next start` (Vercel included).

## Limits, stated plainly

- **Sign-in is a demo.** There are no passwords, no sessions table, no revocation; the
  cookie names a user and is signed. Real use needs an auth provider and a way to
  invalidate sessions.
- **No email or notifications.** A decision is visible only when someone opens the app.
- **Working days ignore public holidays**; only weekends are skipped.
- **Balance is per calendar year**, counted from the request's start date. There is no
  carry-over, no accrual, and no half days.
- **One approver step.** No multi-level approval chains, no delegation while someone is
  away.
- **Concurrency:** the balance check reads then writes in one transaction, but two
  approvals racing on the same person's balance are not locked against each other.
  A real deployment would use `SELECT ... FOR UPDATE` or a serializable transaction.
