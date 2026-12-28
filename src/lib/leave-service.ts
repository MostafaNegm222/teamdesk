import type { PrismaClient } from '@prisma/client';
import {
  RuleError,
  assertBalance,
  assertCanDecide,
  assertRejectionNote,
  assertRequestWindow,
  assertTransition,
  day,
  rangesOverlap,
  sumApprovedDays,
  type LeaveStatus,
  type LeaveType,
  type Role,
} from '../domain/leave';

export interface CreateInput {
  type: LeaveType;
  startDate: string | Date;
  endDate: string | Date;
  reason?: string | null;
}

export type Decision = 'APPROVE' | 'REJECT' | 'CANCEL';

export interface MembershipView {
  tenantId: string;
  tenantName: string;
  userId: string;
  userName: string;
  role: Role;
}

/**
 * Every method takes the tenant explicitly and filters on it, so a request for
 * another tenant's row simply is not found. That is the whole isolation
 * story: no query below is unscoped.
 */
export class LeaveService {
  constructor(private readonly db: PrismaClient) {}

  async membershipsFor(userId: string): Promise<MembershipView[]> {
    const rows = await this.db.membership.findMany({
      where: { userId },
      include: { tenant: true, user: true },
      orderBy: { tenant: { name: 'asc' } },
    });
    return rows.map((row) => ({
      tenantId: row.tenantId,
      tenantName: row.tenant.name,
      userId: row.userId,
      userName: row.user.name,
      role: row.role as Role,
    }));
  }

  async membership(tenantId: string, userId: string): Promise<MembershipView> {
    const row = await this.db.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      include: { tenant: true, user: true },
    });
    if (!row) throw new RuleError('NOT_ALLOWED_TO_DECIDE', 'You are not a member of this workspace.');
    return {
      tenantId: row.tenantId,
      tenantName: row.tenant.name,
      userId: row.userId,
      userName: row.user.name,
      role: row.role as Role,
    };
  }

  /** Members see their own requests; owners and admins see everyone's. */
  async list(tenantId: string, viewerId: string) {
    const viewer = await this.membership(tenantId, viewerId);
    const seesEveryone = viewer.role === 'OWNER' || viewer.role === 'ADMIN';
    return this.db.leaveRequest.findMany({
      where: { tenantId, ...(seesEveryone ? {} : { userId: viewerId }) },
      include: { user: { select: { name: true, email: true } }, decidedBy: { select: { name: true } } },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async balance(tenantId: string, userId: string, year: number) {
    const tenant = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const approved = await this.db.leaveRequest.findMany({
      where: { tenantId, userId, status: 'APPROVED' },
      select: { type: true, workingDays: true, startDate: true, status: true },
    });
    const used = sumApprovedDays(approved, year);
    return { allowance: tenant.annualLeaveDays, used, remaining: Math.max(0, tenant.annualLeaveDays - used) };
  }

  async create(tenantId: string, userId: string, input: CreateInput) {
    await this.membership(tenantId, userId);
    const start = day(input.startDate);
    const end = day(input.endDate);
    const workingDays = assertRequestWindow(start, end);

    const overlapping = await this.db.leaveRequest.findFirst({
      where: {
        tenantId,
        userId,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    if (overlapping) {
      throw new RuleError('OVERLAPS_EXISTING', 'That overlaps a request you already have open.');
    }

    return this.db.leaveRequest.create({
      data: {
        tenantId,
        userId,
        type: input.type,
        startDate: start,
        endDate: end,
        workingDays,
        reason: input.reason?.trim() || null,
      },
    });
  }

  async decide(tenantId: string, requestId: string, actorId: string, decision: Decision, note?: string | null) {
    const actor = await this.membership(tenantId, actorId);
    const request = await this.db.leaveRequest.findFirst({ where: { id: requestId, tenantId } });
    if (!request) throw new RuleError('INVALID_TRANSITION', 'That request is not in this workspace.');

    const nextStatus: LeaveStatus =
      decision === 'APPROVE' ? 'APPROVED' : decision === 'REJECT' ? 'REJECTED' : 'CANCELLED';
    assertTransition(request.status as LeaveStatus, nextStatus);

    if (decision === 'CANCEL') {
      if (request.userId !== actorId) {
        throw new RuleError('NOT_ALLOWED_TO_DECIDE', 'Only the person who asked can cancel it.');
      }
      return this.db.leaveRequest.update({
        where: { id: request.id },
        data: { status: 'CANCELLED', decisionNote: note?.trim() || null, decidedById: actorId, decidedAt: new Date() },
      });
    }

    assertCanDecide(actor.role, actorId, request.userId);

    if (decision === 'REJECT') {
      const reason = assertRejectionNote(note);
      return this.db.leaveRequest.update({
        where: { id: request.id },
        data: { status: 'REJECTED', decisionNote: reason, decidedById: actorId, decidedAt: new Date() },
      });
    }

    const tenant = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const approved = await this.db.leaveRequest.findMany({
      where: { tenantId, userId: request.userId, status: 'APPROVED' },
      select: { type: true, workingDays: true, startDate: true, status: true },
    });
    assertBalance(
      request.type as LeaveType,
      request.workingDays,
      tenant.annualLeaveDays,
      sumApprovedDays(approved, request.startDate.getUTCFullYear()),
    );

    return this.db.leaveRequest.update({
      where: { id: request.id },
      data: { status: 'APPROVED', decisionNote: note?.trim() || null, decidedById: actorId, decidedAt: new Date() },
    });
  }
}
