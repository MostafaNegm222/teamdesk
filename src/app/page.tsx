import { redirect } from 'next/navigation';
import { db } from '../lib/db';
import { getSessionUser } from '../lib/auth';
import { LeaveService } from '../lib/leave-service';
import RequestForm from '../components/RequestForm';

export const dynamic = 'force-dynamic';

const iso = (value: Date) => value.toISOString().slice(0, 10);

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; error?: string; notice?: string }>;
}) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const params = await searchParams;
  const service = new LeaveService(db);
  const memberships = await service.membershipsFor(user.id);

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
    service.list(active.tenantId, user.id),
    service.balance(active.tenantId, user.id, year),
  ]);
  const decides = active.role === 'OWNER' || active.role === 'ADMIN';
  const waiting = requests.filter((request) => request.status === 'PENDING' && decides);
  const mine = requests.filter((request) => request.userId === user.id);

  return (
    <main className="page">
      <div className="topline">
        <div>
          <h1>{active.tenantName}</h1>
          <p className="muted">
            {active.userName} · {active.role.toLowerCase()}
          </p>
        </div>
        <form action="/api/auth/sign-out" method="post">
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
          <RequestForm tenantId={active.tenantId} />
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
                  <div className="item__body">
                    <strong>{request.user.name}</strong> · {request.type.toLowerCase()} · {iso(request.startDate)} to{' '}
                    {iso(request.endDate)} · {request.workingDays} working day(s)
                    {request.reason ? <span className="muted"> — {request.reason}</span> : null}
                  </div>
                  <div className="actions">
                    {request.userId === user.id ? (
                      <span className="muted small">Your own request - someone else has to decide it.</span>
                    ) : (
                      <>
                        <form action={`/api/leave-requests/${request.id}/decision`} method="post">
                          <input type="hidden" name="tenantId" value={active.tenantId} />
                          <input type="hidden" name="decision" value="APPROVE" />
                          <button type="submit">Approve</button>
                        </form>
                    <form action={`/api/leave-requests/${request.id}/decision`} method="post" className="reject">
                      <input type="hidden" name="tenantId" value={active.tenantId} />
                      <input type="hidden" name="decision" value="REJECT" />
                      <input type="text" name="note" placeholder="Why not" aria-label="Reason for rejecting" required minLength={3} />
                          <button type="submit" className="danger">
                            Reject
                          </button>
                        </form>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section>
        <h2>Your requests</h2>
        {!decides && <p className="muted small">An owner or admin in this workspace approves or rejects them.</p>}
        {mine.length === 0 ? (
          <p className="empty">You have not asked for any time off yet.</p>
        ) : (
          <ul className="list list--requests">
            {mine.map((request) => (
              <li key={request.id} className="request">
                <div className="request__main">
                  <span className="request__dates">
                    {iso(request.startDate)} → {iso(request.endDate)}
                  </span>
                  <span className="muted">
                    {request.type.toLowerCase()} · {request.workingDays} day(s)
                  </span>
                </div>
                <div className="request__meta">
                  <span className={`status status--${request.status.toLowerCase()}`}>{request.status.toLowerCase()}</span>
                  {request.decidedBy && <span className="muted small">{request.decidedBy.name}</span>}
                  {request.decisionNote && <span className="muted small">“{request.decisionNote}”</span>}
                </div>
                <div className="request__action">
                  {(request.status === 'PENDING' || request.status === 'APPROVED') && (
                    <form action={`/api/leave-requests/${request.id}/decision`} method="post">
                      <input type="hidden" name="tenantId" value={active.tenantId} />
                      <input type="hidden" name="decision" value="CANCEL" />
                      <button type="submit" className="ghost">
                        Cancel
                      </button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
