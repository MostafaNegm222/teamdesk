import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';
import { AccountsService } from '../../lib/accounts-service';

export const dynamic = 'force-dynamic';

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ name?: string; email?: string; error?: string; invite?: string }>;
}) {
  if (await getSessionUser(db)) redirect('/');
  const params = await searchParams;
  const invite = params.invite ? await new AccountsService(db).stateOf(params.invite) : null;
  const invited = invite?.state === 'valid' ? invite.invitation : undefined;

  return (
    <main className="page page--narrow">
      <h1>Create an account</h1>
      {invited ? (
        <p className="muted">
          You are joining <strong>{invited.tenantName}</strong> as a {invited.role.toLowerCase()}, invited at{' '}
          <strong>{invited.email}</strong>. Use that address below.
        </p>
      ) : (
        <p className="muted">You get your own workspace as its owner, and you can invite people from the Team page.</p>
      )}

      {params.error && (
        <p className="banner banner--error" role="alert">
          {params.error}
        </p>
      )}

      <form action="/api/auth/sign-up" method="post" className="form card">
        <label htmlFor="name">
          Your name
          <input id="name" name="name" type="text" autoComplete="name" defaultValue={params.name ?? ''} required maxLength={80} />
        </label>
        <label htmlFor="email">
          Email
          <input id="email" name="email" type="email" autoComplete="email" defaultValue={params.email ?? ''} required />
        </label>
        <label htmlFor="password">
          Password
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            aria-describedby="password-hint"
          />
          <span id="password-hint" className="hint">
            At least 8 characters. Stored as a bcrypt hash, never in plain text.
          </span>
        </label>
        {invited ? (
          <input type="hidden" name="invite" value={params.invite} />
        ) : (
          <label htmlFor="workspaceName">
            Workspace name <span className="muted">(optional)</span>
            <input id="workspaceName" name="workspaceName" type="text" maxLength={80} placeholder="Acme Studio" />
          </label>
        )}
        <button type="submit">Create account</button>
      </form>

      <p className="muted">
        Already have one? <Link href="/sign-in">Sign in</Link>.
      </p>
    </main>
  );
}
