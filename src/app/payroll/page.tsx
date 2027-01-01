import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';
import { PayrollService } from '../../lib/payroll-service';
import { monthKey, monthLabel, type Payslip } from '../../domain/payroll';

export const dynamic = 'force-dynamic';

const money = (value: number | string | { toString(): string }, currency: string) =>
  `${currency} ${Number(value).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const thisMonth = () => monthKey(new Date());

type BreakdownSlip = Pick<
  Payslip,
  | 'gross'
  | 'bonus'
  | 'unpaidDays'
  | 'unpaidDeduction'
  | 'employeeInsurance'
  | 'employerInsurance'
  | 'taxableAnnual'
  | 'incomeTaxAnnual'
  | 'incomeTax'
  | 'net'
  | 'employerCost'
> & { monthsPaid?: number; taxableToDate?: number; withheldBefore?: number };

function Breakdown({ slip, currency }: { slip: BreakdownSlip; currency: string }) {
  return (
    <dl className="breakdown">
      <div>
        <dt>Gross</dt>
        <dd>{money(slip.gross, currency)}</dd>
      </div>
      {slip.bonus > 0 && (
        <div>
          <dt>Bonus</dt>
          <dd>+ {money(slip.bonus, currency)}</dd>
        </div>
      )}
      {slip.unpaidDays > 0 && (
        <div>
          <dt>Unpaid leave ({slip.unpaidDays} day(s))</dt>
          <dd>− {money(slip.unpaidDeduction, currency)}</dd>
        </div>
      )}
      <div>
        <dt>Social insurance (employee)</dt>
        <dd>− {money(slip.employeeInsurance, currency)}</dd>
      </div>
      {slip.monthsPaid && slip.monthsPaid > 1 && (
        <div>
          <dt>Year to date (month {slip.monthsPaid})</dt>
          <dd>{money(slip.taxableToDate ?? 0, currency)}</dd>
        </div>
      )}
      {slip.withheldBefore !== undefined && slip.withheldBefore > 0 && (
        <div>
          <dt>Tax withheld earlier this year</dt>
          <dd>{money(slip.withheldBefore, currency)}</dd>
        </div>
      )}
      <div>
        <dt>Taxable income, annualised</dt>
        <dd>{money(slip.taxableAnnual, currency)}</dd>
      </div>
      <div>
        <dt>Salary tax, annual</dt>
        <dd>{money(slip.incomeTaxAnnual, currency)}</dd>
      </div>
      <div>
        <dt>Salary tax this month</dt>
        <dd>− {money(slip.incomeTax, currency)}</dd>
      </div>
      <div className="breakdown__total">
        <dt>Net pay</dt>
        <dd>{money(slip.net, currency)}</dd>
      </div>
      <div>
        <dt>Employer insurance</dt>
        <dd>{money(slip.employerInsurance, currency)}</dd>
      </div>
      <div>
        <dt>Employer cost</dt>
        <dd>{money(slip.employerCost, currency)}</dd>
      </div>
    </dl>
  );
}

export default async function Payroll({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; month?: string; error?: string; notice?: string }>;
}) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const params = await searchParams;
  const service = new PayrollService(db);
  const memberships = await service.membershipsFor(user.id);

  if (memberships.length === 0) {
    return (
      <main className="page">
        <p className="empty">This account is not a member of any workspace yet.</p>
      </main>
    );
  }

  const active = memberships.find((membership) => membership.tenantId === params.tenant) ?? memberships[0];
  const month = /^\d{4}-\d{2}$/.test(params.month ?? '') ? (params.month as string) : thisMonth();
  const decides = active.role === 'OWNER' || active.role === 'ADMIN';
  const settings = await service.tenantSettings(active.tenantId);
  const currency = settings.currency;

  const rates = await service.rateSets(month).catch(() => null);
  const run = decides ? await service.runFor(active.tenantId, month) : null;
  const preview = decides && !run ? await service.preview(active.tenantId, month) : null;
  const mine = decides ? [] : await service.ownLines(active.tenantId, user.id);

  return (
    <main className="page">
      <div className="topline">
        <div>
          <h1>{active.tenantName}</h1>
          <p className="muted">
            Payroll · {active.userName} · {active.role.toLowerCase()}
          </p>
        </div>
        <a className="linkbtn" href={`/?tenant=${active.tenantId}`}>
          Back to time off
        </a>
      </div>

      {params.error && <p className="banner banner--error">{params.error}</p>}
      {params.notice && <p className="banner banner--ok">{params.notice}</p>}

      <section className="card" style={{ marginTop: 18 }}>
        <h2>{monthLabel(month)}</h2>
        <p className="muted small">
          {rates
            ? `${rates.tax.label} from ${rates.tax.effectiveFrom} · ${rates.insurance.label} from ${rates.insurance.effectiveFrom}`
            : 'No rate set is in force for that month.'}
          {settings.taxMode === 'NONE' && ' · This workspace has salary tax switched off.'}
          {settings.taxMode === 'FLAT' && ` · This workspace uses a flat ${((settings.flatRate ?? 0) * 100).toFixed(1)}% rate.`}
        </p>
        <p className="banner banner--warn">
          Estimates only. Statutory rates and exemptions should be reviewed by an accountant before a company runs real
          payroll on them.
        </p>
        <form method="get" className="inline-form">
          <input type="hidden" name="tenant" value={active.tenantId} />
          <label className="field">
            <span>Month</span>
            <input type="month" name="month" defaultValue={month} />
          </label>
          <button type="submit" className="ghost">
            Show month
          </button>
        </form>
      </section>

      {decides && (
        <section style={{ marginTop: 18 }}>
          <h2>{run ? 'This month, as run' : 'Run this month'}</h2>
          {!run && preview && preview.lines.length === 0 && (
            <p className="empty">Nobody in this workspace has a salary yet. Set one below.</p>
          )}

          {!run && preview && preview.lines.length > 0 && (
            <form action="/api/payroll/run" method="post" className="card">
              <input type="hidden" name="tenantId" value={active.tenantId} />
              <input type="hidden" name="month" value={month} />
              <table className="table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Monthly gross</th>
                    <th>Bonus</th>
                    <th>Unpaid days</th>
                    <th>Est. tax</th>
                    <th>Est. net</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((line) => (
                    <tr key={line.userId}>
                      <td data-label="Person">{line.name}</td>
                      <td data-label="Monthly gross">{money(line.monthlyGross, currency)}</td>
                      <td data-label="Bonus">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          name={`bonus_${line.userId}`}
                          defaultValue="0"
                          aria-label={`Bonus for ${line.name}`}
                        />
                      </td>
                      <td data-label="Unpaid days">
                        <input
                          type="number"
                          min="0"
                          max="30"
                          step="1"
                          name={`unpaid_${line.userId}`}
                          defaultValue="0"
                          aria-label={`Unpaid days for ${line.name}`}
                        />
                      </td>
                      <td data-label="Est. tax">{money(line.slip.incomeTax, currency)}</td>
                      <td data-label="Est. net">{money(line.slip.net, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="submit">Run payroll for {monthLabel(month)}</button>
            </form>
          )}

          {run && (
            <div className="card">
              <p className="muted small">
                Run on {run.createdAt.toISOString().slice(0, 10)} · {run.status.toLowerCase()} · {run.lines.length}{' '}
                payslip(s)
              </p>
              <ul className="list">
                {run.lines.map((line) => (
                  <li key={line.id} className="payslip">
                    <div className="payslip__head">
                      <strong>{line.user.name}</strong>
                      <span className="muted small">
                        {money(line.gross, run.currency)}
                        {Number(line.bonus) > 0 && ` + ${money(line.bonus, run.currency)} bonus`}
                      </span>
                    </div>
                    <Breakdown
                      currency={run.currency}
                      slip={{
                        gross: Number(line.gross),
                        bonus: Number(line.bonus),
                        unpaidDays: line.unpaidDays,
                        unpaidDeduction: Number(line.unpaidDeduction),
                        employeeInsurance: Number(line.employeeInsurance),
                        employerInsurance: Number(line.employerInsurance),
                        taxableAnnual: Number(line.taxableAnnual),
                        incomeTaxAnnual: Number(line.incomeTaxAnnual),
                        incomeTax: Number(line.incomeTax),
                        net: Number(line.net),
                        employerCost: Number(line.employerCost),
                        monthsPaid: line.monthsPaid,
                        taxableToDate: Number(line.ytdTaxableBefore) + Number(line.gross) + Number(line.bonus) - Number(line.unpaidDeduction) - Number(line.employeeInsurance),
                        withheldBefore: Number(line.withheldBefore),
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {!decides && (
        <section style={{ marginTop: 18 }}>
          <h2>Your payslips</h2>
          {mine.length === 0 ? (
            <p className="empty">No payslip has been run for you yet.</p>
          ) : (
            <ul className="list">
              {mine.map((line) => (
                <li key={line.id} className="payslip">
                  <div className="payslip__head">
                    <strong>{monthLabel(line.run.month)}</strong>
                    <span className="muted small">{line.run.status.toLowerCase()}</span>
                  </div>
                  <Breakdown
                    currency={line.run.currency}
                    slip={{
                      gross: Number(line.gross),
                      bonus: Number(line.bonus),
                      unpaidDays: line.unpaidDays,
                      unpaidDeduction: Number(line.unpaidDeduction),
                      employeeInsurance: Number(line.employeeInsurance),
                      employerInsurance: Number(line.employerInsurance),
                      taxableAnnual: Number(line.taxableAnnual),
                      incomeTaxAnnual: Number(line.incomeTaxAnnual),
                      incomeTax: Number(line.incomeTax),
                      net: Number(line.net),
                      employerCost: Number(line.employerCost),
                      monthsPaid: line.monthsPaid,
                      taxableToDate: Number(line.ytdTaxableBefore) + Number(line.gross) + Number(line.bonus) - Number(line.unpaidDeduction) - Number(line.employeeInsurance),
                      withheldBefore: Number(line.withheldBefore),
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {decides && (
        <section style={{ marginTop: 18 }}>
          <h2>Salaries</h2>
          <p className="muted small">
            A salary change is a new dated row, so an earlier month keeps the salary it was run with.
          </p>
          <div className="cards">
            {memberships
              .filter((membership) => membership.tenantId === active.tenantId)
              .map((membership) => (
                <form key={membership.userId} action="/api/payroll/salary" method="post" className="card form">
                  <input type="hidden" name="tenantId" value={active.tenantId} />
                  <input type="hidden" name="userId" value={membership.userId} />
                  <h3>{membership.userName}</h3>
                  <label className="field">
                    <span>Monthly gross ({currency})</span>
                    <input type="number" name="monthlyGross" min="0" step="0.01" required />
                  </label>
                  <label className="field">
                    <span>Effective from</span>
                    <input type="date" name="effectiveFrom" defaultValue={`${month}-01`} required />
                  </label>
                  <button type="submit" className="ghost">
                    Set salary
                  </button>
                </form>
              ))}
          </div>
        </section>
      )}
    </main>
  );
}
