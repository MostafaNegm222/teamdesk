import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { getSessionUser } from '../../lib/auth';

export const dynamic = 'force-dynamic';

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ name?: string; email?: string; error?: string }>;
}) {
  if (await getSessionUser(db)) redirect('/');
  const params = await searchParams;

  return (
    <main className="page page--narrow">
      <h1>Create an account</h1>
      <p className="muted">You get your own workspace as its owner; you can invite nobody yet, so it starts with you.</p>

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
        <label htmlFor="workspaceName">
          Workspace name <span className="muted">(optional)</span>
          <input id="workspaceName" name="workspaceName" type="text" maxLength={80} placeholder="Acme Studio" />
        </label>
        <button type="submit">Create account</button>
      </form>

      <p className="muted">
        Already have one? <Link href="/sign-in">Sign in</Link>.
      </p>
    </main>
  );
}
