import { randomBytes, createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from './auth';
import { emailTransport } from './email';
import type { Role } from '../domain/leave';

/**
 * Seats and passwords.
 *
 * An invitation belongs to one workspace and one email address. Only the hash
 * of the token is stored, so the link cannot be reconstructed from the database.
 * Accepting requires being signed in as the invited address: the token says
 * "this link", the session says "this person", and both have to agree.
 *
 * A password reset token works the same way, and spending it deletes every
 * session that user had, so an old cookie cannot survive a reset.
 */

export const INVITE_DAYS = 7;
export const RESET_MINUTES = 60;
/** Reset requests allowed per address inside the window. */
export const MAX_RESET_REQUESTS = 3;
export const RESET_WINDOW_MINUTES = 15;
const MIN_PASSWORD = 8;

export class AccountError extends Error {
  readonly code:
    | 'INVALID_EMAIL'
    | 'INVALID_ROLE'
    | 'ALREADY_MEMBER'
    | 'ALREADY_INVITED'
    | 'UNKNOWN_TOKEN'
    | 'USED_TOKEN'
    | 'EXPIRED_TOKEN'
    | 'REVOKED_TOKEN'
    | 'ALREADY_SETTLED'
    | 'WRONG_ACCOUNT'
    | 'WEAK_PASSWORD'
    | 'NOT_ALLOWED';
  constructor(code: AccountError['code'], message: string) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
  }
}

export type InviteResult = { token: string; link: string; expiresAt: Date };

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const normaliseEmail = (email: string) => email.trim().toLowerCase();
const isEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

export type TokenState = 'valid' | 'used' | 'expired' | 'unknown';

export class AccountsService {
  constructor(private db: PrismaClient) {}

  /** Only an owner or an admin may invite, and only as an admin or a member. */
  async invite(input: {
    tenantId: string;
    invitedById: string;
    email: string;
    role: Role;
    origin: string;
  }): Promise<InviteResult> {
    const inviter = await this.db.membership.findUnique({
      where: { tenantId_userId: { tenantId: input.tenantId, userId: input.invitedById } },
    });
    if (!inviter || (inviter.role !== 'OWNER' && inviter.role !== 'ADMIN')) {
      throw new AccountError('NOT_ALLOWED', 'Only an owner or an admin can invite someone.');
    }
    if (input.role !== 'ADMIN' && input.role !== 'MEMBER') {
      throw new AccountError('INVALID_ROLE', 'An invitation is for an admin or a member.');
    }
    const email = normaliseEmail(input.email);
    if (!isEmail(email)) throw new AccountError('INVALID_EMAIL', 'That does not look like an email address.');

    const existing = await this.db.user.findUnique({ where: { email } });
    if (existing) {
      const membership = await this.db.membership.findUnique({
        where: { tenantId_userId: { tenantId: input.tenantId, userId: existing.id } },
      });
      if (membership) throw new AccountError('ALREADY_MEMBER', 'That person is already in this workspace.');
    }

    const pending = await this.db.invitation.findFirst({
      where: { tenantId: input.tenantId, email, usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (pending) throw new AccountError('ALREADY_INVITED', 'There is already a pending invitation for that address.');

    const token = newToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    await this.db.invitation.create({
      data: {
        tenantId: input.tenantId,
        email,
        role: input.role,
        tokenHash: hashToken(token),
        expiresAt,
        invitedById: input.invitedById,
      },
    });

    const link = `${input.origin}/invite?token=${encodeURIComponent(token)}`;
    await emailTransport().sendConfirmation(email, link);
    return { token, link, expiresAt };
  }

  async stateOf(token: string): Promise<{ state: TokenState; invitation?: { tenantName: string; email: string; role: Role; expiresAt: Date } }> {
    const row = await this.db.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { tenant: { select: { name: true } } },
    });
    if (!row) return { state: 'unknown' };
    const details = {
      tenantName: row.tenant.name,
      email: row.email,
      role: row.role as Role,
      expiresAt: row.expiresAt,
    };
    if (row.revokedAt) return { state: 'unknown' };
    if (row.usedAt) return { state: 'used', invitation: details };
    if (row.expiresAt.getTime() <= Date.now()) return { state: 'expired', invitation: details };
    return { state: 'valid', invitation: details };
  }

  /** Accept as the signed-in person. The invitation's email and the account's email must match. */
  async accept(token: string, userId: string): Promise<{ tenantId: string; role: Role }> {
    const row = await this.db.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row || row.revokedAt) throw new AccountError('UNKNOWN_TOKEN', 'That invitation link is not valid.');
    if (row.usedAt) throw new AccountError('USED_TOKEN', 'That invitation has already been used.');
    if (row.expiresAt.getTime() <= Date.now()) throw new AccountError('EXPIRED_TOKEN', 'That invitation has expired.');

    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.email.toLowerCase() !== row.email.toLowerCase()) {
      throw new AccountError('WRONG_ACCOUNT', `This invitation is for ${row.email}. Sign in as that address.`);
    }

    const claimed = await this.db.invitation.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new AccountError('USED_TOKEN', 'That invitation has already been used.');

    await this.db.membership.upsert({
      where: { tenantId_userId: { tenantId: row.tenantId, userId } },
      update: {},
      create: { tenantId: row.tenantId, userId, role: row.role },
    });
    return { tenantId: row.tenantId, role: row.role as Role };
  }

  /** Used by sign-up: a new account created from an invitation joins that workspace instead of making one. */
  async joinOnSignUp(token: string, userId: string, email: string): Promise<{ tenantId: string; role: Role } | null> {
    const row = await this.db.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row || row.revokedAt || row.usedAt || row.expiresAt.getTime() <= Date.now()) return null;
    if (row.email.toLowerCase() !== email.toLowerCase()) return null;

    const claimed = await this.db.invitation.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) return null;

    await this.db.membership.upsert({
      where: { tenantId_userId: { tenantId: row.tenantId, userId } },
      update: {},
      create: { tenantId: row.tenantId, userId, role: row.role },
    });
    return { tenantId: row.tenantId, role: row.role as Role };
  }

  async pendingInvitations(tenantId: string) {
    const rows = await this.db.invitation.findMany({
      where: { tenantId },
      include: { invitedBy: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role as Role,
      invitedBy: row.invitedBy.name,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      status: row.revokedAt
        ? 'revoked'
        : row.usedAt
          ? 'accepted'
          : row.expiresAt.getTime() <= Date.now()
            ? 'expired'
            : 'pending',
    }));
  }

  /** An owner or admin withdraws a pending invitation; its link stops working at once. */
  async revoke(tenantId: string, actorId: string, invitationId: string): Promise<void> {
    await this.requireInviter(tenantId, actorId);
    const row = await this.db.invitation.findFirst({ where: { id: invitationId, tenantId } });
    if (!row) throw new AccountError('UNKNOWN_TOKEN', 'That invitation is not in this workspace.');
    if (row.usedAt) throw new AccountError('ALREADY_SETTLED', 'That invitation has already been accepted.');
    if (row.revokedAt) return;
    await this.db.invitation.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
  }

  /**
   * Issues a fresh link for the same seat. The old link dies with it, and the
   * seven days start again, so an expired invitation can be sent out again.
   */
  async resend(tenantId: string, actorId: string, invitationId: string, origin: string): Promise<InviteResult> {
    await this.requireInviter(tenantId, actorId);
    const row = await this.db.invitation.findFirst({ where: { id: invitationId, tenantId } });
    if (!row) throw new AccountError('UNKNOWN_TOKEN', 'That invitation is not in this workspace.');
    if (row.usedAt) throw new AccountError('ALREADY_SETTLED', 'That invitation has already been accepted.');
    if (row.revokedAt) throw new AccountError('REVOKED_TOKEN', 'That invitation was revoked. Send a new one instead.');

    const token = newToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    await this.db.invitation.update({
      where: { id: row.id },
      data: { tokenHash: hashToken(token), expiresAt },
    });
    const link = `${origin}/invite?token=${encodeURIComponent(token)}`;
    await emailTransport().sendConfirmation(row.email, link);
    return { token, link, expiresAt };
  }

  /** The role check the two actions above share. */
  private async requireInviter(tenantId: string, actorId: string): Promise<void> {
    const actor = await this.db.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId: actorId } },
    });
    if (!actor || (actor.role !== 'OWNER' && actor.role !== 'ADMIN')) {
      throw new AccountError('NOT_ALLOWED', 'Only an owner or an admin can manage invitations.');
    }
  }

  /**
   * Always answers the same way, whether or not the address has an account:
   * the page cannot be used to find out who is registered.
   */
  async requestPasswordReset(email: string, origin: string): Promise<InviteResult | null> {
    const address = normaliseEmail(email);
    if (!isEmail(address)) return null;

    // Counted before anything else, for every address, so the answer and the
    // work done stay the same whether or not the address has an account.
    const since = new Date(Date.now() - RESET_WINDOW_MINUTES * 60 * 1000);
    const recent = await this.db.passwordResetAttempt.count({ where: { email: address, createdAt: { gte: since } } });
    if (recent >= MAX_RESET_REQUESTS) return null;
    await this.db.passwordResetAttempt.create({ data: { email: address } });
    await this.db.passwordResetAttempt.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    });

    const user = await this.db.user.findUnique({ where: { email: address } });
    if (!user) return null;

    const token = newToken();
    const expiresAt = new Date(Date.now() + RESET_MINUTES * 60 * 1000);
    await this.db.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt },
    });
    const link = `${origin}/reset-password?token=${encodeURIComponent(token)}`;
    await emailTransport().sendConfirmation(address, link);
    return { token, link, expiresAt };
  }

  async resetState(token: string): Promise<TokenState> {
    const row = await this.db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row) return 'unknown';
    if (row.usedAt) return 'used';
    if (row.expiresAt.getTime() <= Date.now()) return 'expired';
    return 'valid';
  }

  /** Sets the new password, spends the token, and ends every session that user had. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    if (newPassword.length < MIN_PASSWORD) {
      throw new AccountError('WEAK_PASSWORD', `Use at least ${MIN_PASSWORD} characters for the password.`);
    }
    const row = await this.db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row) throw new AccountError('UNKNOWN_TOKEN', 'That reset link is not valid.');
    if (row.usedAt) throw new AccountError('USED_TOKEN', 'That reset link has already been used.');
    if (row.expiresAt.getTime() <= Date.now()) throw new AccountError('EXPIRED_TOKEN', 'That reset link has expired.');

    const claimed = await this.db.passwordResetToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new AccountError('USED_TOKEN', 'That reset link has already been used.');

    const passwordHash = await hashPassword(newPassword);
    await this.db.user.update({ where: { id: row.userId }, data: { passwordHash } });
    await this.db.session.deleteMany({ where: { userId: row.userId } });
  }
}
