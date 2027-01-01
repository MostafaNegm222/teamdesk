import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountsService, AccountError } from './accounts-service';
import { createSession, hashPassword, verifyPassword } from './auth';

const db = new PrismaClient();
const service = new AccountsService(db);

/** Every ad-hoc address in this file carries this run's tag, so parallel test
 * files sharing one database never collide and reset can clean up after itself. */
const RUN = Math.random().toString(36).slice(2, 8);
const addr = (name: string, domain = 'acme.test') => `inv-${RUN}-${name}@${domain}`;

const ids = {
  acme: 'inv-tenant-a',
  globex: 'inv-tenant-b',
  owner: 'inv-owner',
  admin: 'inv-admin',
  member: 'inv-member',
  outsider: 'inv-outsider',
};

async function reset() {
  await db.invitation.deleteMany();
  await db.passwordResetToken.deleteMany();
  await db.passwordResetAttempt.deleteMany();
  await db.session.deleteMany();
  await db.membership.deleteMany({ where: { tenantId: { in: [ids.acme, ids.globex] } } });
  await db.user.deleteMany({ where: { id: { in: [ids.owner, ids.admin, ids.member, ids.outsider] } } });
  await db.user.deleteMany({ where: { email: { contains: `inv-${RUN}-` } } });
  await db.tenant.deleteMany({ where: { id: { in: [ids.acme, ids.globex] } } });

  await db.tenant.createMany({
    data: [
      { id: ids.acme, name: 'Invite Acme', slug: 'inv-acme', annualLeaveDays: 20 },
      { id: ids.globex, name: 'Invite Globex', slug: 'inv-globex', annualLeaveDays: 10 },
    ],
  });
  const passwordHash = await hashPassword('teamdesk-demo-2026');
  await db.user.createMany({
    data: [
      { id: ids.owner, email: 'inv-owner@acme.test', name: 'Ola Owner', passwordHash, emailVerifiedAt: new Date() },
      { id: ids.admin, email: 'inv-admin@acme.test', name: 'Adam Admin', passwordHash, emailVerifiedAt: new Date() },
      { id: ids.member, email: 'inv-member@acme.test', name: 'Mona Member', passwordHash, emailVerifiedAt: new Date() },
      { id: ids.outsider, email: 'inv-out@globex.test', name: 'Gina Globex', passwordHash, emailVerifiedAt: new Date() },
    ],
  });
  await db.membership.createMany({
    data: [
      { tenantId: ids.acme, userId: ids.owner, role: 'OWNER' },
      { tenantId: ids.acme, userId: ids.admin, role: 'ADMIN' },
      { tenantId: ids.acme, userId: ids.member, role: 'MEMBER' },
      { tenantId: ids.globex, userId: ids.outsider, role: 'OWNER' },
    ],
  });
}

beforeEach(reset);
afterAll(async () => {
  await db.$disconnect();
});

describe('inviting someone', () => {
  it('stores only the hash of the token and returns a link', async () => {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: `inv-${RUN}-new.person@acme.test`,
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    expect(invite.link).toContain('https://teamdesk.test/invite?token=');
    const row = await db.invitation.findFirstOrThrow({ where: { tenantId: ids.acme } });
    expect(row.email).toBe(`inv-${RUN}-new.person@acme.test`.toLowerCase());
    expect(row.tokenHash).not.toBe(invite.token);
    expect(row.tokenHash).toHaveLength(64);
  });

  it('lets an admin invite, but not a member', async () => {
    const fromAdmin = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.admin,
      email: addr('second'),
      role: 'ADMIN',
      origin: 'https://teamdesk.test',
    });
    expect(fromAdmin.token).toBeTruthy();

    await expect(
      service.invite({
        tenantId: ids.acme,
        invitedById: ids.member,
        email: addr('third'),
        role: 'MEMBER',
        origin: 'https://teamdesk.test',
      }),
    ).rejects.toThrow(/Only an owner or an admin/);
  });

  it('refuses an owner role, a bad address, an existing member and a duplicate invitation', async () => {
    const base = { tenantId: ids.acme, invitedById: ids.owner, origin: 'https://teamdesk.test' };
    await expect(service.invite({ ...base, email: addr('x'), role: 'OWNER' })).rejects.toThrow(/admin or a member/);
    await expect(service.invite({ ...base, email: 'not-an-email', role: 'MEMBER' })).rejects.toThrow(/email address/);
    await expect(service.invite({ ...base, email: 'inv-member@acme.test', role: 'MEMBER' })).rejects.toThrow(
      /already in this workspace/,
    );

    await service.invite({ ...base, email: addr('dup'), role: 'MEMBER' });
    await expect(service.invite({ ...base, email: addr('dup'), role: 'MEMBER' })).rejects.toThrow(
      /already a pending invitation/,
    );
  });

  it('keeps invitations inside their workspace', async () => {
    const invite = await service.invite({
      tenantId: ids.globex,
      invitedById: ids.outsider,
      email: addr('someone', 'globex.test'),
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    const state = await service.stateOf(invite.token);
    expect(state.invitation?.tenantName).toBe('Invite Globex');
    expect(await service.pendingInvitations(ids.acme)).toHaveLength(0);
  });
});

describe('accepting an invitation', () => {
  it('adds the seat once and spends the token', async () => {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: 'inv-out@globex.test',
      role: 'ADMIN',
      origin: 'https://teamdesk.test',
    });
    const accepted = await service.accept(invite.token, ids.outsider);
    expect(accepted.tenantId).toBe(ids.acme);
    expect(accepted.role).toBe('ADMIN');

    const membership = await db.membership.findUniqueOrThrow({
      where: { tenantId_userId: { tenantId: ids.acme, userId: ids.outsider } },
    });
    expect(membership.role).toBe('ADMIN');

    await expect(service.accept(invite.token, ids.outsider)).rejects.toThrow(/already been used/);
    expect(await db.membership.count({ where: { tenantId: ids.acme, userId: ids.outsider } })).toBe(1);
  });

  it('refuses an expired token', async () => {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: 'inv-out@globex.test',
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    await db.invitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(service.accept(invite.token, ids.outsider)).rejects.toThrow(/expired/);
    expect(await service.stateOf(invite.token)).toMatchObject({ state: 'expired' });
  });

  it('refuses an unknown token and the wrong signed-in person', async () => {
    await expect(service.accept('not-a-real-token', ids.outsider)).rejects.toThrow(/not valid/);
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: 'inv-out@globex.test',
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    await expect(service.accept(invite.token, ids.member)).rejects.toThrow(/inv-out@globex\.test/);
    expect(await db.membership.findUnique({
      where: { tenantId_userId: { tenantId: ids.acme, userId: ids.member } },
    })).not.toBeNull();
  });

  it('joins a brand new account instead of making a second workspace', async () => {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: addr('fresh'),
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    const user = await db.user.create({
      data: { email: addr('fresh'), name: 'Fresh Person', passwordHash: await hashPassword('a-long-password') },
    });
    const joined = await service.joinOnSignUp(invite.token, user.id, addr('fresh'));
    expect(joined).toMatchObject({ tenantId: ids.acme, role: 'MEMBER' });
    expect(await db.tenant.count({ where: { id: { in: [ids.acme, ids.globex] } } })).toBe(2);
    // The same token cannot be spent twice.
    expect(await service.joinOnSignUp(invite.token, user.id, addr('fresh'))).toBeNull();
  });

  it('refuses a sign-up join when the address does not match the invitation', async () => {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email: addr('wanted'),
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    const user = await db.user.create({
      data: { email: addr('other'), name: 'Other Person', passwordHash: await hashPassword('a-long-password') },
    });
    expect(await service.joinOnSignUp(invite.token, user.id, addr('other'))).toBeNull();
  });
});

describe('revoking and resending', () => {
  async function inviteTo(email: string) {
    const invite = await service.invite({
      tenantId: ids.acme,
      invitedById: ids.owner,
      email,
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    const row = await db.invitation.findFirstOrThrow({ where: { tenantId: ids.acme, email }, orderBy: { createdAt: 'desc' } });
    return { ...invite, id: row.id };
  }

  it('revokes a pending invitation, and the link stops working', async () => {
    const invite = await inviteTo(addr('revoke'));
    const id = invite.id;
    await service.revoke(ids.acme, ids.owner, id);

    await expect(service.accept(invite.token, ids.admin)).rejects.toThrow(/not valid/);
    expect(await service.stateOf(invite.token)).toMatchObject({ state: 'unknown' });
    const listed = (await service.pendingInvitations(ids.acme)).find((row) => row.id === id);
    expect(listed?.status).toBe('revoked');
  });

  it('issues a new link on resend and kills the old one', async () => {
    const invite = await inviteTo(addr('resend'));
    const id = invite.id;
    const resent = await service.resend(ids.acme, ids.owner, id, 'https://teamdesk.test');

    expect(resent.token).not.toBe(invite.token);
    expect(resent.link).toContain('/invite?token=');
    expect((await service.stateOf(invite.token)).state).toBe('unknown');
    expect((await service.stateOf(resent.token)).state).toBe('valid');
    // The new link works.
    expect(await service.stateOf(resent.token)).toMatchObject({ state: 'valid' });
  });

  it('refuses a resend on an accepted or revoked invitation', async () => {
    const accepted = await inviteTo(addr('accepted'));
    const acceptedId = accepted.id;
    const user = await db.user.create({
      data: { email: addr('accepted'), name: 'Accepted Person', passwordHash: await hashPassword('a-long-password') },
    });
    await service.accept(accepted.token, user.id);
    await expect(service.resend(ids.acme, ids.owner, acceptedId, 'https://teamdesk.test')).rejects.toThrow(
      /already been accepted/,
    );

    const revoked = await inviteTo(addr('revoked2'));
    const revokedId = revoked.id;
    await service.revoke(ids.acme, ids.owner, revokedId);
    await expect(service.resend(ids.acme, ids.owner, revokedId, 'https://teamdesk.test')).rejects.toThrow(/was revoked/);
  });

  it('keeps members out and stays inside the workspace', async () => {
    const invite = await inviteTo(addr('guard'));
    const id = invite.id;
    await expect(service.revoke(ids.acme, ids.member, id)).rejects.toThrow(/owner or an admin/);
    await expect(service.resend(ids.acme, ids.member, id, 'https://teamdesk.test')).rejects.toThrow(/owner or an admin/);

    const other = await service.invite({
      tenantId: ids.globex,
      invitedById: ids.outsider,
      email: addr('elsewhere', 'globex.test'),
      role: 'MEMBER',
      origin: 'https://teamdesk.test',
    });
    const otherRow = await db.invitation.findFirstOrThrow({ where: { tenantId: ids.globex } });
    await expect(service.revoke(ids.acme, ids.owner, otherRow.id)).rejects.toThrow(/not in this workspace/);
    expect((await service.stateOf(other.token)).state).toBe('valid');
  });
});

describe('password reset', () => {
  it('stops after three requests for the same address in fifteen minutes', async () => {
    const first = await service.requestPasswordReset('inv-member@acme.test', 'https://teamdesk.test');
    const second = await service.requestPasswordReset('inv-member@acme.test', 'https://teamdesk.test');
    const third = await service.requestPasswordReset('inv-member@acme.test', 'https://teamdesk.test');
    expect([first, second, third].every(Boolean)).toBe(true);
    expect(await db.passwordResetToken.count({ where: { userId: ids.member } })).toBe(3);

    // The fourth looks exactly like the ones before it and sends nothing.
    expect(await service.requestPasswordReset('inv-member@acme.test', 'https://teamdesk.test')).toBeNull();
    expect(await db.passwordResetToken.count({ where: { userId: ids.member } })).toBe(3);

    // Another address is unaffected.
    expect(await service.requestPasswordReset('inv-admin@acme.test', 'https://teamdesk.test')).toBeTruthy();
  });

  it('counts an unknown address the same way, so the limit cannot be used to probe', async () => {
    for (let i = 0; i < 3; i += 1) {
      expect(await service.requestPasswordReset('nobody-here@acme.test', 'https://teamdesk.test')).toBeNull();
    }
    expect(await db.passwordResetAttempt.count({ where: { email: 'nobody-here@acme.test' } })).toBe(3);
    expect(await service.requestPasswordReset('nobody-here@acme.test', 'https://teamdesk.test')).toBeNull();
    expect(await db.passwordResetAttempt.count({ where: { email: 'nobody-here@acme.test' } })).toBe(3);
  });

  it('issues a token, changes the password and ends every session', async () => {
    const session = await createSession(db, ids.member);
    expect(await db.session.count({ where: { userId: ids.member } })).toBe(1);

    const reset = await service.requestPasswordReset('INV-MEMBER@acme.test', 'https://teamdesk.test');
    expect(reset?.link).toContain('https://teamdesk.test/reset-password?token=');

    await service.resetPassword(reset!.token, 'a-brand-new-password');
    const user = await db.user.findUniqueOrThrow({ where: { id: ids.member } });
    expect(await verifyPassword('a-brand-new-password', user.passwordHash)).toBe(true);
    expect(await verifyPassword('teamdesk-demo-2026', user.passwordHash)).toBe(false);
    expect(await db.session.count({ where: { userId: ids.member } })).toBe(0);
    expect(await db.session.findUnique({ where: { id: session.id } })).toBeNull();

    await expect(service.resetPassword(reset!.token, 'another-password')).rejects.toThrow(/already been used/);
  });

  it('answers the same way for an address with no account', async () => {
    expect(await service.requestPasswordReset('nobody@acme.test', 'https://teamdesk.test')).toBeNull();
    expect(await db.passwordResetToken.count()).toBe(0);
  });

  it('refuses an expired token and a weak password', async () => {
    const reset = await service.requestPasswordReset('inv-member@acme.test', 'https://teamdesk.test');
    await expect(service.resetPassword(reset!.token, 'short')).rejects.toThrow(/at least 8/);
    await db.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(service.resetPassword(reset!.token, 'a-brand-new-password')).rejects.toThrow(/expired/);
    expect(await service.resetState(reset!.token)).toBe('expired');
  });

  it('reports an unknown token as unknown', async () => {
    expect(await service.resetState('made-up')).toBe('unknown');
    await expect(service.resetPassword('made-up', 'a-brand-new-password')).rejects.toBeInstanceOf(AccountError);
  });
});
