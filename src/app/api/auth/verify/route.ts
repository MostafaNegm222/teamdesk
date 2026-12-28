import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { createSession, setSessionCookie } from '../../../../lib/auth';
import { consumeEmailToken } from '../../../../lib/email';

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token') ?? '';
  if (!token) redirect('/verify?error=That+confirmation+link+is+missing+its+token.');

  const result = await consumeEmailToken(db, token);
  if (!result.ok) {
    const message =
      result.reason === 'expired'
        ? 'That confirmation link has expired. Ask for a new one.'
        : result.reason === 'used'
          ? 'That confirmation link has already been used. Sign in instead.'
          : 'That confirmation link is not valid.';
    redirect(`/verify?error=${encodeURIComponent(message)}`);
  }

  const session = await createSession(db, result.userId);
  await setSessionCookie(session.id, session.expiresAt);
  redirect('/?notice=' + encodeURIComponent('Your email is confirmed. Welcome.'));
}
