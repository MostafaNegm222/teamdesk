import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_FAILED_ATTEMPTS,
  createSession,
  failedAttemptsSince,
  hashPassword,
  newSessionId,
  pruneExpiredSessions,
  recordAttempt,
  verifyPassword,
} from './auth';

const db = new PrismaClient();

beforeEach(async () => {
  await db.session.deleteMany();
  await db.loginAttempt.deleteMany();
  await db.leaveRequest.deleteMany();
  await db.membership.deleteMany();
  await db.user.deleteMany();
  await db.tenant.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe('passwords', () => {
  it('hashes with bcrypt and never stores the plain text', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).not.toContain('correct horse');
    expect(hash.startsWith('$2')).toBe(true);
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
  });

  it('rejects the wrong password', async () => {
    const hash = await hashPassword('teamdesk-demo-2026');
    expect(await verifyPassword('teamdesk-demo-2025', hash)).toBe(false);
  });

  it('treats a missing hash as a failed sign-in rather than throwing', async () => {
    expect(await verifyPassword('anything', '')).toBe(false);
  });

  it('salts each hash, so two identical passwords differ', async () => {
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a).not.toBe(b);
  });
});

describe('sessions', () => {
  async function makeUser() {
    return db.user.create({ data: { email: 'session@test', name: 'Session Tester', passwordHash: await hashPassword('x'.repeat(10)) } });
  }

  it('stores a session row that points at the user and expires in the future', async () => {
    const user = await makeUser();
    const session = await createSession(db, user.id);
    const row = await db.session.findUnique({ where: { id: session.id }, include: { user: true } });
    expect(row?.user.id).toBe(user.id);
    expect(row!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(session.id.length).toBeGreaterThan(30);
  });

  it('gives every session its own token', async () => {
    expect(newSessionId()).not.toBe(newSessionId());
  });

  it('prunes sessions whose expiry has passed but keeps live ones', async () => {
    const user = await makeUser();
    const live = await createSession(db, user.id);
    await db.session.create({
      data: { id: 'expired-token', userId: user.id, expiresAt: new Date(Date.now() - 1000) },
    });
    await pruneExpiredSessions(db);
    expect(await db.session.findUnique({ where: { id: live.id } })).not.toBeNull();
    expect(await db.session.findUnique({ where: { id: 'expired-token' } })).toBeNull();
  });
});

describe('sign-in rate limiting', () => {
  it('counts failed attempts inside the window only', async () => {
    await recordAttempt(db, 'Person@Example.com', false);
    await recordAttempt(db, 'person@example.com', false);
    await recordAttempt(db, 'person@example.com', true);
    expect(await failedAttemptsSince(db, 'person@example.com')).toBe(2);

    await db.loginAttempt.create({
      data: { email: 'person@example.com', ok: false, createdAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    expect(await failedAttemptsSince(db, 'person@example.com')).toBe(2);
  });

  it('reaches the limit after the allowed number of failures', async () => {
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) {
      await recordAttempt(db, 'locked@example.com', false);
    }
    expect(await failedAttemptsSince(db, 'locked@example.com')).toBeGreaterThanOrEqual(MAX_FAILED_ATTEMPTS);
  });
});
