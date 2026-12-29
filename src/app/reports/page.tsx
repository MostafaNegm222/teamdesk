import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';
import { ReportsService } from '../../lib/reports-service';
import { monthLabel } from '../../domain/payroll';
import PrintButton from '../../components/PrintButton';

export const dynamic = 'force-dynamic';

const money = (value: number, currency: string) =>
  `${currency} ${value.toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function Reports({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; year?: string; months?: string }>;
}) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const params = await searchParams;
  const service = new ReportsService(db);

  const memberships = await db.membership.findMany({
    where: { userId: user.id },
    include: { tenant: true, user: true },
    orderBy: { tenant: { name: 'asc' } },
  });
  if (memberships.length === 0) {
    return (
      <main className="page">
        <p className="empty">This account is not a member of any workspace yet.</p>
      </main>
    );
  }

  const active = memberships.find((membership) => membership.tenantId === params.tenant) ?? memberships[0];
  const decides = active.role === 'OWNER' || active.role === 'ADMIN';
  const viewerId = decides ? undefined : user.id;
  const year = /^\d{4}$/.test(params.year ?? '') ? Number(params.year) : new Date().getUTCFullYear();
  const months = params.months === '12' ? 12 : 6;

  const [balances, salary, history] = await Promise.all([
    service.leaveBalances(active.tenantId, year, viewerId),
    service.salaryHistory(active.tenantId, months, viewerId),
    service.leaveHistory(active.tenantId, 200, viewerId),
  ]);

  const currency = salary[0]?.currency ?? active.tenant.payrollCurrency;
  const printedOn = new Date().toISOString().slice(0, 10);

  return (
    <main className="page">
      <div className="topline">
        <div>
          <h1>{active.tenant.name}</h1>
          <p className="muted">
            Reports · {active.user.name} · {active.role.toLowerCase()}
          </p>
        </div>
        <div className="actions">
          <a className="linkbtn" href={`/?tenant=${active.tenantId}`}>
            Time off
          </a>
          <a className="linkbtn" href={`/payroll?tenant=${active.tenantId}`}>
            Payroll
          </a>
        </div>
      </div>

      <section className="card no-print" style={{ marginTop: 18 }}>
        <form method="get" className="inline-form">
          <input type="hidden" name="tenant" value={active.tenantId} />
          <label className="field">
            <span>Leave year</span>
            <input type="number" name="year" min="2020" max="2100" defaultValue={year} />
          </label>
          <label className="field">
            <span>Salary months</span>
            <select name="months" defaultValue={String(months)}>
              <option value="6">Last 6</option>
              <option value="12">Last 12</option>
            </select>
          </label>
          <button type="submit" className="ghost">
            Show
          </button>
          <PrintButton />
        </form>
        <p className="muted small">
          {decides
            ? 'Everyone in this workspace. Use Print / Save as PDF for the paper copy.'
            : 'Your own figures only. Use Print / Save as PDF for the paper copy.'}
        </p>
      </section>

      <header className="print-only">
        <h1>{active.tenant.name}</h1>
        <p>
          Reports for {active.user.name} · printed {printedOn}
        </p>
      </header>

      <section className="report">
        <h2>Leave balance and usage, {year}</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Allowance</th>
              <th>Vacation taken</th>
              <th>Sick taken</th>
              <th>Remaining</th>
              <th>Pending requests</th>
            </tr>
          </thead>
          <tbody>
            {balances.map((row) => (
              <tr key={row.userId}>
                <td data-label="Person">{row.name}</td>
                <td data-label="Allowance">{row.allowance}</td>
                <td data-label="Vacation taken">{row.vacationUsed}</td>
                <td data-label="Sick taken">{row.sickUsed}</td>
                <td data-label="Remaining">{row.remaining}</td>
                <td data-label="Pending requests">{row.pendingRequests}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Allowance is the workspace setting ({balances[0]?.allowance ?? 0} working days). Only approved requests count as
          taken; pending ones are listed separately.
        </p>
      </section>

      <section className="report">
        <h2>Salary, last {months} months</h2>
        {salary.length === 0 ? (
          <p className="empty">No payroll has been run yet.</p>
        ) : (
          salary.map((month) => (
            <div key={month.month} className="report__month">
              <h3>
                {monthLabel(month.month)} <span className="muted small">({month.status.toLowerCase()})</span>
              </h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Gross</th>
                    <th>Bonus</th>
                    <th>Salary tax</th>
                    <th>Net</th>
                    <th>Employer cost</th>
                  </tr>
                </thead>
                <tbody>
                  {month.rows.map((row) => (
                    <tr key={row.userId}>
                      <td data-label="Person">{row.name}</td>
                      <td data-label="Gross">{money(row.gross, month.currency)}</td>
                      <td data-label="Bonus">{money(row.bonus, month.currency)}</td>
                      <td data-label="Salary tax">{money(row.incomeTax, month.currency)}</td>
                      <td data-label="Net">{money(row.net, month.currency)}</td>
                      <td data-label="Employer cost">{money(row.employerCost, month.currency)}</td>
                    </tr>
                  ))}
                  <tr className="table__total">
                    <td data-label="Total">Total</td>
                    <td data-label="Gross">{money(month.totals.gross, month.currency)}</td>
                    <td data-label="Bonus">{money(month.totals.bonus, month.currency)}</td>
                    <td data-label="Salary tax">{money(month.totals.incomeTax, month.currency)}</td>
                    <td data-label="Net">{money(month.totals.net, month.currency)}</td>
                    <td data-label="Employer cost">{money(month.totals.employerCost, month.currency)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))
        )}
        <p className="muted small">Amounts are as stored on the run, in {currency}. Estimates, as the payroll page says.</p>
      </section>

      <section className="report">
        <h2>Leave history</h2>
        {history.length === 0 ? (
          <p className="empty">No requests yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Dates</th>
                <th>Days</th>
                <th>Type</th>
                <th>Status</th>
                <th>Decided by</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.id}>
                  <td data-label="Person">{row.name}</td>
                  <td data-label="Dates">
                    {row.startDate} → {row.endDate}
                  </td>
                  <td data-label="Days">{row.workingDays}</td>
                  <td data-label="Type">{row.type.toLowerCase()}</td>
                  <td data-label="Status">{row.status.toLowerCase()}</td>
                  <td data-label="Decided by">{row.decidedBy ?? '—'}</td>
                  <td data-label="Note">{row.decisionNote ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
