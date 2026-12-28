import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LeaveService } from './leave-service';
import { RuleError } from '../domain/leave';

const db = new PrismaClient();
const service = new LeaveService(db);

const ids = {
  tenantA: 'tenant-a',
  tenantB: 'tenant-b',
  owner: 'user-owner',
  admin: 'user-admin',
  member: 'user-member',
  other: 'user-other',
  outsider: 'user-outsider',
  globexAdmin: 'user-globex-admin',
};

async function reset() {
  await db.leaveRequest.deleteMany();
  await db.membership.deleteMany();
  await db.user.deleteMany();
  await db.tenant.deleteMany();

  await db.tenant.createMany({
    data: [
      { id: ids.tenantA, name: 'Acme', slug: 'acme', annualLeaveDays: 20 },
      { id: ids.tenantB, name: 'Globex', slug: 'globex', annualLeaveDays: 10 },
    ],
  });
  await db.user.createMany({
    data: [
      { id: ids.owner, email: 'owner@acme.test', name: 'Ola Owner' },
      { id: ids.admin, email: 'admin@acme.test', name: 'Adam Admin' },
      { id: ids.member, email: 'member@acme.test', name: 'Mona Member' },
      { id: ids.other, email: 'other@acme.test', name: 'Omar Other' },
      { id: ids.outsider, email: 'outsider@globex.test', name: 'Gina Globex' },
      { id: ids.globexAdmin, email: 'admin@globex.test', name: 'Gus Globex' },
    ],
  });
  await db.membership.createMany({
    data: [
      { tenantId: ids.tenantA, userId: ids.owner, role: 'OWNER' },
      { tenantId: ids.tenantA, userId: ids.admin, role: 'ADMIN' },
      { tenantId: ids.tenantA, userId: ids.member, role: 'MEMBER' },
      { tenantId: ids.tenantA, userId: ids.other, role: 'MEMBER' },
      { tenantId: ids.tenantB, userId: ids.outsider, role: 'OWNER' },
      { tenantId: ids.tenantB, userId: ids.globexAdmin, role: 'ADMIN' },
    ],
  });
}

beforeEach(reset);
afterAll(async () => {
  await db.$disconnect();
});

describe('creating a request', () => {
  it('stores the working days for the window', async () => {
    // 2027-03-05 is a Friday, 2027-03-08 the following Monday.
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-03-05',
      endDate: '2027-03-08',
      reason: '  Long weekend away  ',
    });
    expect(request.workingDays).toBe(2);
    expect(request.status).toBe('PENDING');
    expect(request.reason).toBe('Long weekend away');
  });

  it('refuses a request that overlaps one already open', async () => {
    await service.create(ids.tenantA, ids.member, { type: 'VACATION', startDate: '2027-03-01', endDate: '2027-03-03' });
    await expect(
      service.create(ids.tenantA, ids.member, { type: 'SICK', startDate: '2027-03-03', endDate: '2027-03-04' }),
    ).rejects.toThrow(/overlaps a request/);
  });

  it('allows a new request once the old one is cancelled', async () => {
    const first = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-03-01',
      endDate: '2027-03-03',
    });
    await service.decide(ids.tenantA, first.id, ids.member, 'CANCEL');
    await expect(
      service.create(ids.tenantA, ids.member, { type: 'VACATION', startDate: '2027-03-01', endDate: '2027-03-03' }),
    ).resolves.toBeTruthy();
  });

  it('refuses a non-member', async () => {
    await expect(
      service.create(ids.tenantA, ids.outsider, { type: 'VACATION', startDate: '2027-03-01', endDate: '2027-03-02' }),
    ).rejects.toThrow(/not a member/);
  });
});

describe('deciding a request', () => {
  it('lets an admin approve, and records who decided', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-04-01',
      endDate: '2027-04-02',
    });
    const approved = await service.decide(ids.tenantA, request.id, ids.admin, 'APPROVE', 'Fine by me');
    expect(approved.status).toBe('APPROVED');
    expect(approved.decidedById).toBe(ids.admin);
    expect(approved.decidedAt).toBeInstanceOf(Date);
  });

  it('stops a member approving', async () => {
    const request = await service.create(ids.tenantA, ids.other, {
      type: 'VACATION',
      startDate: '2027-04-05',
      endDate: '2027-04-06',
    });
    await expect(service.decide(ids.tenantA, request.id, ids.member, 'APPROVE')).rejects.toThrow(RuleError);
  });

  it('stops a member cancelling somebody else request', async () => {
    const request = await service.create(ids.tenantA, ids.other, {
      type: 'VACATION',
      startDate: '2027-04-20',
      endDate: '2027-04-21',
    });
    await expect(service.decide(ids.tenantA, request.id, ids.member, 'CANCEL')).rejects.toThrow(/Only the person who asked/);
    const row = await db.leaveRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(row.status).toBe('PENDING');
  });

  it('stops a second cancel on the same request', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-05-03',
      endDate: '2027-05-04',
    });
    await service.decide(ids.tenantA, request.id, ids.member, 'CANCEL');
    await expect(service.decide(ids.tenantA, request.id, ids.member, 'CANCEL')).rejects.toThrow(
      /cannot become cancelled/,
    );
  });

  it('stops cancelling a request that was already rejected', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-05-05',
      endDate: '2027-05-06',
    });
    await service.decide(ids.tenantA, request.id, ids.admin, 'REJECT', 'Busy week.');
    await expect(service.decide(ids.tenantA, request.id, ids.member, 'CANCEL')).rejects.toThrow(/cannot become cancelled/);
    const row = await db.leaveRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(row.status).toBe('REJECTED');
  });

  it('stops someone outside the workspace deciding anything', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-04-22',
      endDate: '2027-04-23',
    });
    await expect(service.decide(ids.tenantA, request.id, ids.outsider, 'APPROVE')).rejects.toThrow(/not a member/);
  });

  it('stops an admin approving their own request', async () => {
    const request = await service.create(ids.tenantA, ids.admin, {
      type: 'VACATION',
      startDate: '2027-04-07',
      endDate: '2027-04-08',
    });
    await expect(service.decide(ids.tenantA, request.id, ids.admin, 'APPROVE')).rejects.toThrow(/your own/);
  });

  it('requires a reason to reject, and keeps it', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-04-12',
      endDate: '2027-04-13',
    });
    await expect(service.decide(ids.tenantA, request.id, ids.admin, 'REJECT', ' ')).rejects.toThrow(/why/);
    const rejected = await service.decide(ids.tenantA, request.id, ids.admin, 'REJECT', 'Two people are already off.');
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.decisionNote).toBe('Two people are already off.');
  });

  it('refuses to decide a request twice', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-04-14',
      endDate: '2027-04-15',
    });
    await service.decide(ids.tenantA, request.id, ids.admin, 'APPROVE');
    await expect(service.decide(ids.tenantA, request.id, ids.owner, 'APPROVE')).rejects.toThrow(/cannot become/);
  });
});

describe('the yearly balance', () => {
  it('counts approved vacation and refuses a request beyond what is left', async () => {
    // The Acme tenant allows 20 days a year.
    const first = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-05-03',
      endDate: '2027-05-21', // 15 working days
    });
    await service.decide(ids.tenantA, first.id, ids.admin, 'APPROVE');

    const balance = await service.balance(ids.tenantA, ids.member, 2027);
    expect(balance).toEqual({ allowance: 20, used: 15, remaining: 5 });

    const tooLong = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-06-07',
      endDate: '2027-06-11', // 5 working days
    });
    const fits = await service.decide(ids.tenantA, tooLong.id, ids.admin, 'APPROVE');
    expect(fits.status).toBe('APPROVED');

    const beyond = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-07-05',
      endDate: '2027-07-06',
    });
    await expect(service.decide(ids.tenantA, beyond.id, ids.admin, 'APPROVE')).rejects.toThrow(/are left/);
  });

  it('does not count sick leave against the allowance', async () => {
    const sick = await service.create(ids.tenantA, ids.member, {
      type: 'SICK',
      startDate: '2027-05-03',
      endDate: '2027-05-07',
    });
    await service.decide(ids.tenantA, sick.id, ids.admin, 'APPROVE');
    expect(await service.balance(ids.tenantA, ids.member, 2027)).toEqual({ allowance: 20, used: 0, remaining: 20 });
  });

  it('gives the days back when an approved request is cancelled', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-05-03',
      endDate: '2027-05-07',
    });
    await service.decide(ids.tenantA, request.id, ids.admin, 'APPROVE');
    expect((await service.balance(ids.tenantA, ids.member, 2027)).used).toBe(5);

    await service.decide(ids.tenantA, request.id, ids.member, 'CANCEL');
    expect((await service.balance(ids.tenantA, ids.member, 2027)).used).toBe(0);
  });

  it('keeps each tenant’s allowance separate', async () => {
    const globex = await service.create(ids.tenantB, ids.outsider, {
      type: 'VACATION',
      startDate: '2027-05-03',
      endDate: '2027-05-04',
    });
    await service.decide(ids.tenantB, globex.id, ids.globexAdmin, 'APPROVE');
    // Globex allows 10 days; the Acme balance must not move.
    expect((await service.balance(ids.tenantB, ids.outsider, 2027)).allowance).toBe(10);
    expect(await service.balance(ids.tenantA, ids.member, 2027)).toEqual({ allowance: 20, used: 0, remaining: 20 });
  });
});

describe('tenant isolation', () => {
  it('never returns another tenant’s requests', async () => {
    await service.create(ids.tenantA, ids.member, { type: 'VACATION', startDate: '2027-08-02', endDate: '2027-08-03' });
    const globexList = await service.list(ids.tenantB, ids.outsider);
    expect(globexList).toHaveLength(0);
  });

  it('cannot decide a request that lives in another tenant', async () => {
    const request = await service.create(ids.tenantA, ids.member, {
      type: 'VACATION',
      startDate: '2027-08-04',
      endDate: '2027-08-05',
    });
    // The Globex owner passes their own tenant id with Acme's request id.
    await expect(service.decide(ids.tenantB, request.id, ids.outsider, 'APPROVE')).rejects.toThrow(/not in this workspace/);
  });

  it('shows a member only their own requests but an admin everyone’s', async () => {
    await service.create(ids.tenantA, ids.member, { type: 'VACATION', startDate: '2027-08-09', endDate: '2027-08-10' });
    await service.create(ids.tenantA, ids.other, { type: 'VACATION', startDate: '2027-08-11', endDate: '2027-08-12' });

    expect(await service.list(ids.tenantA, ids.member)).toHaveLength(1);
    expect(await service.list(ids.tenantA, ids.admin)).toHaveLength(2);
    expect(await service.list(ids.tenantA, ids.owner)).toHaveLength(2);
  });
});
