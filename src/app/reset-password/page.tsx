import Link from 'next/link';
import { db } from '../../lib/db';
import { AccountsService } from '../../lib/accounts-service';

export const dynamic = 'force-dynamic';

const REASONS: Record<string, string> = {
  unknown: 'That reset link is not valid.',
  used: 'That reset link has already been used.',
  expired: 'That reset link has expired. Ask for a new one.',
};

export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const params = await searchParams;
  const token = params.token ?? '';
  const state = token ? await new AccountsService(db).resetState(token) : 'unknown';

  return (
    <main className="page page--narrow">
      <h1>Set a new password</h1>

      {params.error && <p className="banner banner--error">{params.error}</p>}

      {state === 'valid' ? (
        <>
          <form action="/api/auth/reset-password" method="post" className="form card">
            <input type="hidden" name="token" value={token} />
            <label className="field">
              <span>New password</span>
              <input type="password" name="password" required minLength={8} autoComplete="new-password" />
            </label>
            <label className="field">
              <span>Repeat it</span>
              <input type="password" name="confirm" required minLength={8} autoComplete="new-password" />
            </label>
            <button type="submit">Save the new password</button>
          </form>
          <p className="muted small">
            At least 8 characters. Setting it signs out every other session on this account.
          </p>
        </>
      ) : (
        !params.error && <p className="banner banner--error">{REASONS[state] ?? REASONS.unknown}</p>
      )}

      <p className="muted small">
        <Link href="/forgot-password">Ask for another link</Link>
      </p>
    </main>
  );
}
