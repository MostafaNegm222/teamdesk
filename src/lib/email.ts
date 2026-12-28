import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

export const TOKEN_MINUTES = 60;

/**
 * Email delivery is pluggable. Without a provider configured the app runs in
 * demo mode: the confirmation link is returned to the caller and shown on the
 * page, and that fact is written in the README. With EMAIL_TRANSPORT=log the
 * link goes to the server log only.
 */
export interface EmailTransport {
  name: 'demo' | 'log';
  sendConfirmation(to: string, link: string): Promise<void>;
}

export function emailTransport(): EmailTransport {
  const mode = process.env.EMAIL_TRANSPORT === 'log' ? 'log' : 'demo';
  return {
    name: mode,
    async sendConfirmation(to: string, link: string) {
      // No provider is configured, so nothing leaves the server.
      console.log(`[teamdesk] confirmation for ${to}: ${link}`);
    },
  };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createEmailToken(db: PrismaClient, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_MINUTES * 60 * 1000);
  await db.emailToken.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

export type ConsumeResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'unknown' | 'used' | 'expired' };

/** Marks a token used and returns its owner. A token can only be spent once. */
export async function consumeEmailToken(db: PrismaClient, token: string): Promise<ConsumeResult> {
  const row = await db.emailToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row) return { ok: false, reason: 'unknown' };
  if (row.usedAt) return { ok: false, reason: 'used' };
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };

  const claimed = await db.emailToken.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count === 0) return { ok: false, reason: 'used' };

  await db.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
  return { ok: true, userId: row.userId };
}

export function confirmationLink(origin: string, token: string): string {
  return `${origin}/api/auth/verify?token=${encodeURIComponent(token)}`;
}
