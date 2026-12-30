import Link from 'next/link';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';
import { AccountsService } from '../../lib/accounts-service';

export const dynamic = 'force-dynamic';

const REASONS: Record<string, string> = {
  unknown: 'That invitation link is not valid.',
  used: 'That invitation has already been used.',
  expired: 'That invitation has expired. Ask an admin to send a new one.',
};

export default async function Invite({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const params = await searchParams;
  const token = params.token ?? '';
  const service = new AccountsService(db);
  const { state, invitation } = token ? await service.stateOf(token) : { state: 'unknown' as const, invitation: undefined };
  const user = await getSessionUser(db);

  return (
    <main className="page page--narrow">
      <h1>Join {invitation?.tenantName ?? 'a workspace'}</h1>

      {params.error && <p className="banner banner--error">{params.error}</p>}
      {state !== 'valid' && !params.error && (
        <p className="banner banner--error">{REASONS[state] ?? REASONS.unknown}</p>
      )}

      {invitation && state === 'valid' && (
        <>
          <p className="muted">
            You were invited as <strong>{invitation.role.toLowerCase()}</strong> of{' '}
            <strong>{invitation.tenantName}</strong>, at <strong>{invitation.email}</strong>.
          </p>
          {user && user.email.toLowerCase() !== invitation.email.toLowerCase() && (
            <form action="/api/auth/sign-out" method="post">
              <button type="submit" className="ghost">
                Sign out of {user.email}
              </button>
            </form>
          )}
          {user ? (
            user.email.toLowerCase() === invitation.email.toLowerCase() ? (
              <form action="/api/invitations/accept" method="post">
                <input type="hidden" name="token" value={token} />
                <button type="submit">Accept and join</button>
              </form>
            ) : (
              <p className="banner banner--error">
                You are signed in as {user.email}. This invitation is for {invitation.email}. Sign out and sign in as
                the invited address, or create that account.
              </p>
            )
          ) : (
            <>
              <p>
                <Link className="linkbtn" href={`/sign-in?next=${encodeURIComponent(`/invite?token=${token}`)}`}>
                  Sign in to accept
                </Link>{' '}
                <Link className="linkbtn" href={`/sign-up?invite=${encodeURIComponent(token)}`}>
                  Create an account
                </Link>
              </p>
              <p className="muted small">
                Creating an account from this link joins {invitation.tenantName} as a{' '}
                {invitation.role.toLowerCase()}; it does not start a new workspace.
              </p>
            </>
          )}
        </>
      )}

      {state === 'valid' && !invitation && <p className="muted small">Check the link in your invitation.</p>}
    </main>
  );
}
