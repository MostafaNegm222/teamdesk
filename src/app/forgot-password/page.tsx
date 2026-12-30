import Link from 'next/link';
import { emailTransport } from '../../lib/email';

export const dynamic = 'force-dynamic';

export default async function ForgotPassword({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; email?: string; link?: string }>;
}) {
  const params = await searchParams;
  const demo = emailTransport().name === 'demo';

  return (
    <main className="page page--narrow">
      <h1>Forgot your password?</h1>

      {params.sent ? (
        <>
          <p className="banner banner--ok">
            If {params.email} has an account, a reset link is on its way. The link works once and expires in an hour.
          </p>
          {demo && params.link && (
            <p className="banner banner--ok">
              No email provider is configured, so the link is shown here: <code>{params.link}</code>
            </p>
          )}
          <p className="muted small">
            The same answer is shown whether or not that address has an account, so this page cannot be used to check
            who is registered.
          </p>
        </>
      ) : (
        <form action="/api/auth/forgot-password" method="post" className="form card">
          <label className="field">
            <span>Email</span>
            <input type="email" name="email" required autoComplete="email" />
          </label>
          <button type="submit">Send reset link</button>
        </form>
      )}

      <p className="muted small">
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </main>
  );
}
