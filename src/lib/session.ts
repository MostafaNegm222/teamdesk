import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

const COOKIE = 'teamdesk_session';

function secret(): string {
  return process.env.SESSION_SECRET ?? 'dev-only-not-a-real-secret';
}

function sign(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('base64url');
}

/** The signed-in user's id, or null. A cookie that does not verify counts as signed out. */
export async function currentUserId(): Promise<string | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [userId, signature] = raw.split('.');
  if (!userId || !signature) return null;
  const expected = Buffer.from(sign(userId));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return userId;
}

export async function signIn(userId: string): Promise<void> {
  (await cookies()).set(COOKIE, `${userId}.${sign(userId)}`, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
