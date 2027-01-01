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

## Accounts and sign-in

Email and password, stored as a bcrypt hash (never plain text). A successful sign-in
creates a row in `Session` and sets an `httpOnly`, `SameSite=Lax` cookie holding only an
opaque token; every protected page reads that cookie, checks the row and its expiry, and
redirects to `/sign-in` when there is none. Signing out deletes the row, so a stolen
cookie stops working the moment it is revoked.

Sign-in is rate-limited per email: five failed attempts inside fifteen minutes lock that
email out until the window passes (`LoginAttempt` rows). The limit is crude by design; it
does not look at IP addresses.

The seeded demo accounts all use the password **`teamdesk-demo-2026`**:

| Email | Workspace | Role |
| --- | --- | --- |
| `ola@acme.test` | Acme Studio | owner |
| `adam@acme.test` | Acme Studio | admin |
| `mona@acme.test` | Acme Studio | member |
| `gina@globex.test` | Globex Lab (and Acme as a member) | owner |

Anyone can create their own account at `/sign-up`; the first workspace is created with
them as its owner.

### Email confirmation

A new account is inactive until its email is confirmed. Sign-up issues a one-time token
(only its SHA-256 hash is stored), valid for 60 minutes, and the account cannot sign in
until the link is opened. The link is single-use: opening it twice says so. A resend button
issues a fresh token, and asking to resend for an address that does not exist answers the
same way, so the form cannot be used to discover accounts.

**No mail provider is configured in this deployment**, so the app runs in a documented
demo mode: the confirmation link is shown on the `/verify` page instead of being emailed,
and the same link is written to the server log. Setting `EMAIL_TRANSPORT=log` hides it from
the page. Real delivery needs an SMTP or API key (Resend, Postmark, SES) which this project
does not have; wiring it in is one function, `emailTransport()` in `src/lib/email.ts`.

## Validation

The request form is validated in the browser before it is sent and again on the server by
the same function (`src/lib/validation.ts`), so the two cannot drift apart. Each message
sits under the field it belongs to:

- both dates required, in `YYYY-MM-DD`
- the first day cannot be in the past
- the last day cannot be before the first
- a single request covers at most 30 calendar days
- the range must contain at least one working day
- the note is limited to 200 characters

Domain rules that need the database come back as field errors too: an overlap with an
existing request lands on the first day, an insufficient balance on the last day.

## Tests

```bash
npm test        # 65 tests: rules, validation, auth, confirmation tokens, and the database paths
```

They reset the tables they use, so a seeded demo needs `npm run db:seed` again after a
test run.

The database tests run against a real Postgres and cover the paths that only a database
can show: overlap detection, the balance check inside a transaction, cancelling an
approved request, tenant isolation (a request in another tenant is not found, and cannot
be decided even by its owner), session storage and pruning, and the sign-in attempt
counter behind the rate limit.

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

- **Email is not actually delivered.** There is no mail provider configured, so the
  confirmation link appears on the `/verify` page (and in the server log) instead of
  arriving by email. Set `EMAIL_TRANSPORT=log` to hide it from the page and keep it in the
  log only. Wiring a real provider is one function, and needs an SMTP or API key.
- **Auth is deliberately small.** Passwords, confirmed emails and server-side sessions are
  real, but there is no password reset, no 2FA, and the rate limit is per email only, not
  per IP.
- **One workspace per new account** at sign-up, with no invitation flow yet, so a new
  account cannot be added to an existing workspace through the UI.
- **No email or notifications.** A decision is visible only when someone opens the app.
- **Working days ignore public holidays**; only weekends are skipped.
- **Balance is per calendar year**, counted from the request's start date. There is no
  carry-over, no accrual, and no half days.
- **One approver step.** No multi-level approval chains, no delegation while someone is
  away.
- **Concurrency:** the balance check reads then writes in one transaction, but two
  approvals racing on the same person's balance are not locked against each other.
  A real deployment would use `SELECT ... FOR UPDATE` or a serializable transaction.

## Payroll

One month at a time, for the people who have a salary in the workspace. `/payroll`
runs the month and shows every line of the calculation; a member sees only their
own payslips, an owner or admin sees the whole month and sets salaries.

What it computes:

- **Gross** from the person's dated salary row, plus any bonus for the month,
  less a thirtieth of the month for each unpaid day.
- **Social insurance (employee)** at 11% of the insurable wage, kept between the
  monthly floor and ceiling (EGP 2,700 to 16,700 from 1 January 2026). The
  employer share is 18.75% and is shown as part of the employer cost.
- **Salary tax** with the Egyptian Article 8 table as replaced by Law 7/2024:
  six columns chosen by the annual net taxable income, with the lowest band
  dropped as the column rises, the EGP 20,000 personal exemption (Article 13)
  and social insurance taken off first, and the annual net taxable income
  rounded down to the nearest EGP 10.
- **The cumulative method.** A month is not annualised on its own. Its taxable
  income (paid gross less employee insurance) is added to the year so far, that
  total is annualised by 360 over the 30-day months actually paid, the whole row
  of the table is applied to it, the annual tax is scaled back to the months
  paid to give tax to date, and what was already withheld this year is
  subtracted. So a mid-year joiner pays on the months they work, a leaver stops
  at what the year owes, and a one-off bonus month is taken in that month and
  settled back over the months after it — the twelve months of a year always add
  up to the liability on the income actually earned.

Every rate set carries an `effectiveFrom` date, in the database, so a January
change is a new row rather than a code edit. A workspace can also switch salary
tax off, or use a flat rate, for demo data or for a tenant outside Egypt.

Limits, stated plainly:

- These are estimates, not tax advice, and not a payslip a tax authority would
  accept. Statutory rates, exemptions and treatment codes should be reviewed by
  an accountant before a company runs real payroll on them.
- The year so far is counted in whole months: a joiner or leaver part-way
  through a month is treated as a full 30-day month for that month, and the day
  count the law uses for a shorter period is not entered.
- If a month's settlement works out negative (earlier months over-withheld), the
  month is held at zero rather than refunded; the credit is not carried forward.
- Year to date comes from payroll runs in this workspace only. Income from a
  previous employer, or a month that was never run here, has to be entered as a
  bonus to be taxed.
- Nothing is paid out and nothing is filed: no bank transfer, no Form 4, no
  monthly return, no end-of-service or special treatment codes.
- Social insurance is calculated on the monthly gross as the insurable wage. If
  a company insures people on a different wage, that figure is not entered yet.

Sources: Law 7/2024 (Article 8 table, rounding, Article 13 exemption)
https://eta.gov.eg/sites/default/files/2024-03/law_no.7-2024.pdf and the NOSI
notice of 30 November 2025 for the 2026 insurable wage limits
https://www.nosi.gov.eg/ar/news/Pages/2025-11-30.aspx. The figures are checked
against worked examples in `src/domain/payroll.test.ts`.

## Reports

`/reports` has three printable reports for a workspace, in one page:

- **Leave balance and usage** for a chosen year: the allowance, vacation days
  taken, sick days taken, what is left, and how many requests are still pending.
  Only approved requests count as taken.
- **Salary over the last 6 or 12 months**: one block per payroll month with each
  person's gross, bonus, salary tax, net and employer cost, plus a total row.
  The figures are the ones stored on the run, so a later rate change does not
  rewrite an earlier month.
- **Leave history**: every request with dates, working days, type, status, who
  decided it and the note they left.

"Print / Save as PDF" sends the page through the browser's own print dialog;
the print stylesheet drops the controls and the navigation and keeps the tables.
No PDF is generated on the server, so there is nothing extra to host.

An owner or admin sees the whole workspace; a member sees only their own rows in
all three reports. The salary report shows nothing before the first payroll run.

## Invitations

An owner or admin opens **Team**, enters an address and picks admin or member.
The invitation belongs to that workspace and that address, and the token is
stored only as a hash.

- The link is good for seven days and works once. An expired or already used
  link is refused with the reason on the page.
- Accepting needs a signed-in session whose email matches the invitation. The
  token says "this link", the session says "this person"; a signed-in visitor
  with the wrong address is told to sign in as the invited one.
- Someone without an account can create one from the invitation. That joins the
  inviting workspace with the invited role instead of starting a new workspace,
  and the address is fixed to the invited one. An existing account is never
  duplicated: the email is unique and the seat is added to the existing person.
- An address that is already in the workspace, or one with a pending invitation,
  is refused rather than creating a second invite.

## Password reset

**Forgot your password?** on the sign-in page asks for an address and always
answers the same way, whether or not that address has an account, so the page
cannot be used to find out who is registered. A real account gets a link that is
good for an hour and works once.

Setting the new password changes the bcrypt hash, spends the token, and deletes
every session that user had, so an old cookie cannot outlive a reset. Expired,
used and unknown tokens are refused with the reason on the page.

Limits, stated plainly:

- There is no mail provider yet, so both links run in demo mode: the page shows
  the link it would have emailed (and `EMAIL_TRANSPORT=log` writes it to the
  server log instead). Anyone who can see the page can use the link, which is
  fine for a demo and not fine for real accounts.
- An invitation can be withdrawn or sent again from the Team page. **Revoke**
  kills the link immediately and the invitation shows as revoked; **Resend**
  issues a fresh link for the same seat, restarts the seven days and stops the
  old link working. Both are refused for an invitation that was already
  accepted, and a revoked one has to be sent as a new invitation.
- Forgot-password allows three requests per address in fifteen minutes. The
  fourth gets the same answer as the others and sends nothing, and the count is
  taken for every address before any lookup, so the limit itself does not reveal
  who is registered. Sign-in keeps its own limit (5 failures per email in 15
  minutes).
- Changing a password does not notify the account by email, because nothing is
  emailed in demo mode.
