import { redirect } from 'next/navigation';
import { db } from '../lib/db';
import { LeaveService } from '../lib/leave-service';
import { currentUserId } from '../lib/session';

export const dynamic = 'force-dynamic';

const iso = (value: Date) => value.toISOString().slice(0, 10);

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; error?: string; notice?: string }>;
}) {
  const userId = await currentUserId();
  if (!userId) redirect('/sign-in');

  const params = await searchParams;
  const service = new LeaveService(db);
  const memberships = await service.membershipsFor(userId);

  if (memberships.length === 0) {
    return (
      <main className="page">
        <p className="empty">This account is not a member of any workspace yet.</p>
      </main>
    );
  }

  const active = memberships.find((membership) => membership.tenantId === params.tenant) ?? memberships[0];
  const year = new Date().getUTCFullYear();
  const [requests, balance] = await Promise.all([
    service.list(active.tenantId, userId),
    service.balance(active.tenantId, userId, year),
  ]);
  const decides = active.role === 'OWNER' || active.role === 'ADMIN';
  const waiting = requests.filter((request) => request.status === 'PENDING' && decides);
  const mine = requests.filter((request) => request.userId === userId);

  return (
    <main className="page">
      <div className="topline">
        <div>
          <h1>{active.tenantName}</h1>
          <p className="muted">
            {active.userName} · {active.role.toLowerCase()}
          </p>
        </div>
        <form action="/api/session" method="post">
          <input type="hidden" name="intent" value="out" />
          <button className="ghost" type="submit">
            Sign out
          </button>
        </form>
      </div>

      {memberships.length > 1 && (
        <nav className="switcher" aria-label="Workspaces">
          {memberships.map((membership) => (
            <a
              key={membership.tenantId}
              href={`/?tenant=${membership.tenantId}`}
              className={membership.tenantId === active.tenantId ? 'chip chip--on' : 'chip'}
            >
              {membership.tenantName}
            </a>
          ))}
        </nav>
      )}

      {params.error && <p className="banner banner--error">{params.error}</p>}
      {params.notice && <p className="banner banner--ok">{params.notice}</p>}

      <section className="cards">
        <div className="card">
          <h2>Your balance</h2>
          <p className="big">{balance.remaining}</p>
          <p className="muted">
            {balance.used} of {balance.allowance} vacation days used in {year}
          </p>
        </div>
        <div className="card">
          <h2>Ask for time off</h2>
          <form action="/api/leave-requests" method="post" className="form">
            <input type="hidden" name="tenantId" value={active.tenantId} />
            <label>
              Type
              <select name="type" defaultValue="VACATION">
                <option value="VACATION">Vacation</option>
                <option value="SICK">Sick leave</option>
              </select>
            </label>
            <div className="row">
              <label>
                First day
                <input type="date" name="startDate" required />
              </label>
              <label>
                Last day
                <input type="date" name="endDate" required />
              </label>
            </div>
            <label>
              Note (optional)
              <input type="text" name="reason" maxLength={200} placeholder="Anything the approver should know" />
            </label>
            <button type="submit">Send request</button>
          </form>
        </div>
      </section>

      {decides && (
        <section>
          <h2>Waiting on you ({waiting.length})</h2>
          {waiting.length === 0 ? (
            <p className="empty">Nothing is waiting.</p>
          ) : (
            <ul className="list">
              {waiting.map((request) => (
                <li key={request.id} className="item">
                  <div>
                    <strong>{request.user.name}</strong> · {request.type.toLowerCase()} · {iso(request.startDate)} to{' '}
                    {iso(request.endDate)} · {request.workingDays} working day(s)
                    {request.reason ? <span className="muted"> — {request.reason}</span> : null}
                  </div>
                  <div className="actions">
                    <form action={`/api/leave-requests/${request.id}/decision`} method="post">
                      <input type="hidden" name="tenantId" value={active.tenantId} />
                      <input type="hidden" name="decision" value="APPROVE" />
                      <button type="submit">Approve</button>
                    </form>
                    <form action={`/api/leave-requests/${request.id}/decision`} method="post" className="reject">
                      <input type="hidden" name="tenantId" value={active.tenantId} />
                      <input type="hidden" name="decision" value="REJECT" />
                      <input type="text" name="note" placeholder="Why not" required minLength={3} />
                      <button type="submit" className="danger">
                        Reject
                      </button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section>
        <h2>Your requests</h2>
        {mine.length === 0 ? (
          <p className="empty">You have not asked for any time off yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Dates</th>
                <th>Type</th>
                <th>Days</th>
                <th>Status</th>
                <th>Decision</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {mine.map((request) => (
                <tr key={request.id}>
                  <td>
                    {iso(request.startDate)} → {iso(request.endDate)}
                  </td>
                  <td>{request.type.toLowerCase()}</td>
                  <td>{request.workingDays}</td>
                  <td>
                    <span className={`status status--${request.status.toLowerCase()}`}>{request.status.toLowerCase()}</span>
                  </td>
                  <td className="muted">
                    {request.decidedBy ? `${request.decidedBy.name}` : '—'}
                    {request.decisionNote ? `: ${request.decisionNote}` : ''}
                  </td>
                  <td>
                    {(request.status === 'PENDING' || request.status === 'APPROVED') && (
                      <form action={`/api/leave-requests/${request.id}/decision`} method="post">
                        <input type="hidden" name="tenantId" value={active.tenantId} />
                        <input type="hidden" name="decision" value="CANCEL" />
                        <button type="submit" className="ghost">
                          Cancel
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
