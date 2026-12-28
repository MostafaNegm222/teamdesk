import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { clearSessionCookie, destroySession, getSessionUser } from '@/lib/auth';

export async function POST() {
  const user = await getSessionUser(db);
  if (user) await destroySession(db, user.sessionId);
  await clearSessionCookie();
  redirect('/sign-in');
}
