import { redirect } from 'next/navigation';
import Link from 'next/link';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';
import { AccountsService } from '../../lib/accounts-service';

export const dynamic = 'force-dynamic';

export default async function Team({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; error?: string; notice?: string; link?: string }>;
}) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const params = await searchParams;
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
  if (!decides) {
    return (
      <main className="page page--narrow">
        <h1>{active.tenant.name}</h1>
        <p className="banner banner--error">Only an owner or an admin can invite people.</p>
        <Link className="linkbtn" href={`/?tenant=${active.tenantId}`}>
          Back to time off
        </Link>
      </main>
    );
  }

  const people = await db.membership.findMany({
    where: { tenantId: active.tenantId },
    include: { user: { select: { name: true, email: true, emailVerifiedAt: true } } },
    orderBy: { user: { name: 'asc' } },
  });
  const invitations = await new AccountsService(db).pendingInvitations(active.tenantId);

  return (
    <main className="page">
      <div className="topline">
        <div>
          <h1>{active.tenant.name}</h1>
          <p className="muted">
            Team · {active.user.name} · {active.role.toLowerCase()}
          </p>
        </div>
        <a className="linkbtn" href={`/?tenant=${active.tenantId}`}>
          Back to time off
        </a>
      </div>

      {params.error && <p className="banner banner--error">{params.error}</p>}
      {params.notice && <p className="banner banner--ok">{params.notice}</p>}
      {params.link && (
        <p className="banner banner--ok">
          No email provider is configured, so the invitation link is shown here: <code>{params.link}</code>
        </p>
      )}

      <section className="card" style={{ marginTop: 18 }}>
        <h2>Invite someone</h2>
        <form action="/api/invitations" method="post" className="inline-form">
          <input type="hidden" name="tenantId" value={active.tenantId} />
          <label className="field">
            <span>Email</span>
            <input type="email" name="email" required placeholder="name@company.com" />
          </label>
          <label className="field">
            <span>Role</span>
            <select name="role" defaultValue="MEMBER">
              <option value="MEMBER">Member</option>
              <option value="ADMIN">Admin</option>
            </select>
          </label>
          <button type="submit">Send invitation</button>
        </form>
        <p className="muted small">
          The link is good for seven days and works once; Resend issues a new one and kills the old, Revoke withdraws it. The person has to be signed in as the invited address to
          accept it; if they have no account yet they can create one from the invitation and join this workspace
          instead of starting their own.
        </p>
      </section>

      <section style={{ marginTop: 18 }}>
        <h2>Invitations</h2>
        {invitations.length === 0 ? (
          <p className="empty">Nothing sent yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Invited by</th>
                <th>Good until</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {invitations.map((invitation) => (
                <tr key={invitation.id}>
                  <td data-label="Email">{invitation.email}</td>
                  <td data-label="Role">{invitation.role.toLowerCase()}</td>
                  <td data-label="Status">{invitation.status}</td>
                  <td data-label="Invited by">{invitation.invitedBy}</td>
                  <td data-label="Good until">{invitation.expiresAt.toISOString().slice(0, 10)}</td>
                  <td data-label="Actions">
                    {(invitation.status === 'pending' || invitation.status === 'expired') && (
                      <div className="actions">
                        <form action="/api/invitations/resend" method="post">
                          <input type="hidden" name="tenantId" value={active.tenantId} />
                          <input type="hidden" name="invitationId" value={invitation.id} />
                          <button type="submit" className="ghost">
                            Resend
                          </button>
                        </form>
                        {invitation.status === 'pending' && (
                          <form action="/api/invitations/revoke" method="post">
                            <input type="hidden" name="tenantId" value={active.tenantId} />
                            <input type="hidden" name="invitationId" value={invitation.id} />
                            <button type="submit" className="danger">
                              Revoke
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section style={{ marginTop: 18 }}>
        <h2>People</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Confirmed</th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id}>
                <td data-label="Name">{person.user.name}</td>
                <td data-label="Email">{person.user.email}</td>
                <td data-label="Role">{person.role.toLowerCase()}</td>
                <td data-label="Confirmed">{person.user.emailVerifiedAt ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
