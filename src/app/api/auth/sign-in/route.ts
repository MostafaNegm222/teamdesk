import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import {
  ATTEMPT_WINDOW_MINUTES,
  MAX_FAILED_ATTEMPTS,
  createSession,
  failedAttemptsSince,
  pruneExpiredSessions,
  recordAttempt,
  setSessionCookie,
  verifyPassword,
} from '@/lib/auth';

const back = (email: string, message: string) =>
  `/sign-in?email=${encodeURIComponent(email)}&error=${encodeURIComponent(message)}`;

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const next = String(form.get('next') ?? '');

  if (!email || !password) redirect(back(email, 'Enter your email and password.'));

  const failures = await failedAttemptsSince(db, email);
  if (failures >= MAX_FAILED_ATTEMPTS) {
    redirect(
      back(email, `Too many failed attempts. Try again in ${ATTEMPT_WINDOW_MINUTES} minutes, or use another account.`),
    );
  }

  const user = await db.user.findUnique({ where: { email } });
  const ok = user ? await verifyPassword(password, user.passwordHash) : false;
  await recordAttempt(db, email, ok);

  if (user && ok && !user.emailVerifiedAt) {
    redirect(
      `/verify?email=${encodeURIComponent(email)}&error=${encodeURIComponent('Confirm your email first - the account is not active until you do.')}`,
    );
  }

  if (!user || !ok) {
    const left = Math.max(0, MAX_FAILED_ATTEMPTS - failures - 1);
    redirect(back(email, left > 0 ? `Wrong email or password. ${left} attempt(s) left.` : 'Wrong email or password.'));
  }

  await pruneExpiredSessions(db);
  const session = await createSession(db, user.id);
  await setSessionCookie(session.id, session.expiresAt);
  // Only a same-site path is honoured, so the parameter cannot bounce anyone off-site.
  if (next.startsWith('/') && !next.startsWith('//')) redirect(next);
  redirect('/');
}
