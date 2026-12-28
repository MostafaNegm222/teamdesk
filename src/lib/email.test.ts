import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from './auth';
import { consumeEmailToken, createEmailToken, hashToken } from './email';

const db = new PrismaClient();

async function makeUser(email = 'new@example.com', verified = false) {
  return db.user.create({
    data: {
      email,
      name: 'New Person',
      passwordHash: await hashPassword('a-long-enough-password'),
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
}

beforeEach(async () => {
  await db.emailToken.deleteMany();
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

describe('email confirmation tokens', () => {
  it('stores only a hash of the token', async () => {
    const user = await makeUser();
    const { token } = await createEmailToken(db, user.id);
    const rows = await db.emailToken.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashToken(token));
    expect(rows[0].tokenHash).not.toBe(token);
  });

  it('confirms the account and marks the token used', async () => {
    const user = await makeUser();
    const { token } = await createEmailToken(db, user.id);

    const result = await consumeEmailToken(db, token);
    expect(result).toEqual({ ok: true, userId: user.id });

    const updated = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('refuses a token a second time', async () => {
    const user = await makeUser();
    const { token } = await createEmailToken(db, user.id);
    await consumeEmailToken(db, token);
    expect(await consumeEmailToken(db, token)).toEqual({ ok: false, reason: 'used' });
  });

  it('refuses an expired token', async () => {
    const user = await makeUser();
    const { token } = await createEmailToken(db, user.id);
    await db.emailToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await consumeEmailToken(db, token)).toEqual({ ok: false, reason: 'expired' });
    const still = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(still.emailVerifiedAt).toBeNull();
  });

  it('refuses a token that was never issued', async () => {
    expect(await consumeEmailToken(db, 'not-a-real-token')).toEqual({ ok: false, reason: 'unknown' });
  });

  it('leaves an unconfirmed account unconfirmed until the link is opened', async () => {
    const user = await makeUser('pending@example.com');
    await createEmailToken(db, user.id);
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.emailVerifiedAt).toBeNull();
  });

  it('can issue a second token while the first is still open, and the newest still works', async () => {
    const user = await makeUser();
    await createEmailToken(db, user.id);
    const second = await createEmailToken(db, user.id);
    expect(await consumeEmailToken(db, second.token)).toEqual({ ok: true, userId: user.id });
  });
});
