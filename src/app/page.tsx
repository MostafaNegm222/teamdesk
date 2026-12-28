import Link from 'next/link';
import { db } from '../../lib/db';
import { emailTransport } from '../../lib/email';

export const dynamic = 'force-dynamic';

export default async function Verify({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; sent?: string; error?: string; demo?: string }>;
}) {
  const params = await searchParams;
  const demo = emailTransport().name === 'demo';
  const pending = params.email ? await db.user.findUnique({ where: { email: params.email } }) : null;

  return (
    <main className="page page--narrow">
      <h1>{params.error ? 'Confirmation problem' : 'Confirm your email'}</h1>

      {params.error && (
        <p className="banner banner--error" role="alert">
          {params.error}
        </p>
      )}

      {!params.error && (
        <>
          <p className="muted">
            {params.email ? (
              <>
                We sent a confirmation link to <strong>{params.email}</strong>. Your account stays inactive until you
                open it.
              </>
            ) : (
              <>Open the confirmation link from your email to finish signing up.</>
            )}
          </p>

          {demo && (
            <div className="banner banner--ok">
              <p>
                <strong>Demo mode:</strong> no mail provider is configured, so the confirmation link is shown here
                instead of being emailed.
              </p>
              {params.demo ? (
                <p>
                  <a href={params.demo}>Confirm this account</a>
                </p>
              ) : (
                <p className="muted">Use the resend button below to get a fresh link.</p>
              )}
            </div>
          )}

          {params.email && (
            <form action="/api/auth/resend" method="post" className="form card">
              <input type="hidden" name="email" value={params.email} />
              <button type="submit">{params.sent === '1' ? 'Send another link' : 'Resend the link'}</button>
            </form>
          )}

          {pending && pending.emailVerifiedAt && (
            <p className="muted">
              This address is already confirmed. <Link href="/sign-in">Sign in</Link>.
            </p>
          )}
        </>
      )}

      <p className="muted">
        Already confirmed? <Link href="/sign-in">Sign in</Link>.
      </p>
    </main>
  );
}
