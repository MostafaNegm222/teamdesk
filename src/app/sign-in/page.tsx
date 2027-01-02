import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';

export const dynamic = 'force-dynamic';

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; error?: string; notice?: string; next?: string }>;
}) {
  if (await getSessionUser(db)) redirect('/');
  const params = await searchParams;

  return (
    <main className="page page--narrow">
      <h1>Sign in</h1>
      <p className="muted">
        Time off and payroll for one company, in one workspace: leave requests and balances, salaries worked out under
        Egyptian income tax law, and printable reports.
      </p>
      <p className="muted small">
        Owners and admins approve requests, run payroll and invite people; members see only their own. One workspace per
        company, with its own people, salaries and tax settings.
      </p>

      {params.error && (
        <p className="banner banner--error" role="alert">
          {params.error}
        </p>
      )}
      {params.notice && (
        <p className="banner banner--ok" role="status">
          {params.notice}
        </p>
      )}

      <form action="/api/auth/sign-in" method="post" className="form card">
        {params.next && <input type="hidden" name="next" value={params.next} />}
        <label htmlFor="email">
          Email
          <input id="email" name="email" type="email" autoComplete="email" defaultValue={params.email ?? ''} required />
        </label>
        <label htmlFor="password">
          Password
          <input id="password" name="password" type="password" autoComplete="current-password" required minLength={8} />
        </label>
        <button type="submit">Sign in</button>
      </form>

      <p className="muted">
        No account yet? <Link href="/sign-up">Create one</Link>. <Link href="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="muted small">
        Demo accounts, all with the password <code>teamdesk-demo-2026</code>: <code>ola@acme.test</code> (owner),{' '}
        <code>adam@acme.test</code> (admin), <code>mona@acme.test</code> (member), <code>gina@globex.test</code> (owner of
        a second workspace).
      </p>
    </main>
  );
}
