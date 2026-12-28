import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import type { PrismaClient } from '@prisma/client';

export const SESSION_COOKIE = 'teamdesk_session';
export const SESSION_DAYS = 14;
const BCRYPT_ROUNDS = 10;

/** How many failed sign-ins an email may have inside the window before it is locked out. */
export const MAX_FAILED_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MINUTES = 15;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

export function newSessionId(): string {
  return randomBytes(32).toString('base64url');
}

export async function createSession(db: PrismaClient, userId: string): Promise<{ id: string; expiresAt: Date }> {
  const id = newSessionId();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({ data: { id, userId, expiresAt } });
  return { id, expiresAt };
}

export async function setSessionCookie(id: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  sessionId: string;
}

/** Reads the cookie, checks the session row and its expiry, and returns the user behind it. */
export async function getSessionUser(db: PrismaClient): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { id: token }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  return { id: session.user.id, email: session.user.email, name: session.user.name, sessionId: session.id };
}

export async function destroySession(db: PrismaClient, sessionId: string): Promise<void> {
  await db.session.delete({ where: { id: sessionId } }).catch(() => undefined);
}

/** Deletes sessions whose expiry has passed. Cheap enough to run on each sign-in. */
export async function pruneExpiredSessions(db: PrismaClient): Promise<void> {
  await db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
}

export async function failedAttemptsSince(db: PrismaClient, email: string, minutes = ATTEMPT_WINDOW_MINUTES) {
  const since = new Date(Date.now() - minutes * 60 * 1000);
  return db.loginAttempt.count({ where: { email: email.toLowerCase(), ok: false, createdAt: { gte: since } } });
}

export async function recordAttempt(db: PrismaClient, email: string, ok: boolean): Promise<void> {
  await db.loginAttempt.create({ data: { email: email.toLowerCase(), ok } });
}
