import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ReportsService } from './reports-service';

const db = new PrismaClient();
const service = new ReportsService(db);

const ids = {
  acme: 'rep-tenant-a',
  globex: 'rep-tenant-b',
  owner: 'rep-owner',
  member: 'rep-member',
  other: 'rep-other',
};

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

async function reset() {
  await db.payrollLine.deleteMany();
  await db.payrollRun.deleteMany();
  await db.leaveRequest.deleteMany();
  await db.membership.deleteMany({ where: { tenantId: { in: [ids.acme, ids.globex] } } });
  await db.user.deleteMany({ where: { id: { in: [ids.owner, ids.member, ids.other] } } });
  await db.tenant.deleteMany({ where: { id: { in: [ids.acme, ids.globex] } } });

  await db.tenant.createMany({
    data: [
      { id: ids.acme, name: 'Reports Acme', slug: 'rep-acme', annualLeaveDays: 20 },
      { id: ids.globex, name: 'Reports Globex', slug: 'rep-globex', annualLeaveDays: 10 },
    ],
  });
  await db.user.createMany({
    data: [
      { id: ids.owner, email: 'rep-owner@acme.test', name: 'Ola Owner' },
      { id: ids.member, email: 'rep-member@acme.test', name: 'Mona Member' },
      { id: ids.other, email: 'rep-other@globex.test', name: 'Gina Globex' },
    ],
  });
  await db.membership.createMany({
    data: [
      { tenantId: ids.acme, userId: ids.owner, role: 'OWNER' },
      { tenantId: ids.acme, userId: ids.member, role: 'MEMBER' },
      { tenantId: ids.globex, userId: ids.other, role: 'OWNER' },
    ],
  });
}

beforeEach(reset);
afterAll(async () => {
  await db.$disconnect();
});

describe('leave balance and usage', () => {
  it('counts approved vacation and sick days for the year only', async () => {
    await db.leaveRequest.createMany({
      data: [
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-03-02'),
          endDate: day('2026-03-04'),
          workingDays: 3,
          status: 'APPROVED',
        },
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'SICK',
          startDate: day('2026-04-06'),
          endDate: day('2026-04-07'),
          workingDays: 2,
          status: 'APPROVED',
        },
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-05-04'),
          endDate: day('2026-05-05'),
          workingDays: 2,
          status: 'PENDING',
        },
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2025-12-01'),
          endDate: day('2025-12-02'),
          workingDays: 2,
          status: 'APPROVED',
        },
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-06-01'),
          endDate: day('2026-06-02'),
          workingDays: 2,
          status: 'REJECTED',
        },
      ],
    });

    const [mona] = await service.leaveBalances(ids.acme, 2026);
    expect(mona.name).toBe('Mona Member');
    expect(mona.allowance).toBe(20);
    expect(mona.vacationUsed).toBe(3);
    expect(mona.sickUsed).toBe(2);
    expect(mona.remaining).toBe(17);
    expect(mona.pendingRequests).toBe(1);
  });

  it('keeps workspaces apart and can narrow to one person', async () => {
    await db.leaveRequest.create({
      data: {
        tenantId: ids.globex,
        userId: ids.other,
        type: 'VACATION',
        startDate: day('2026-02-02'),
        endDate: day('2026-02-03'),
        workingDays: 2,
        status: 'APPROVED',
      },
    });
    const acme = await service.leaveBalances(ids.acme, 2026);
    expect(acme.map((row) => row.name).sort()).toEqual(['Mona Member', 'Ola Owner']);
    expect(acme.every((row) => row.vacationUsed === 0)).toBe(true);

    const mine = await service.leaveBalances(ids.acme, 2026, ids.member);
    expect(mine).toHaveLength(1);
    expect(mine[0].name).toBe('Mona Member');
  });

  it('never shows a negative balance', async () => {
    await db.leaveRequest.create({
      data: {
        tenantId: ids.acme,
        userId: ids.member,
        type: 'VACATION',
        startDate: day('2026-07-01'),
        endDate: day('2026-07-31'),
        workingDays: 25,
        status: 'APPROVED',
      },
    });
    const [mona] = await service.leaveBalances(ids.acme, 2026);
    expect(mona.vacationUsed).toBe(25);
    expect(mona.remaining).toBe(0);
  });
});

describe('leave history', () => {
  it('lists every outcome, newest first, with who decided', async () => {
    await db.leaveRequest.createMany({
      data: [
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-03-02'),
          endDate: day('2026-03-03'),
          workingDays: 2,
          status: 'APPROVED',
          decidedById: ids.owner,
          decisionNote: 'Fine by me.',
        },
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-04-06'),
          endDate: day('2026-04-07'),
          workingDays: 2,
          status: 'REJECTED',
          decidedById: ids.owner,
          decisionNote: 'Busy week.',
        },
      ],
    });
    const history = await service.leaveHistory(ids.acme);
    expect(history.map((row) => row.status)).toEqual(['REJECTED', 'APPROVED']);
    expect(history[0].decidedBy).toBe('Ola Owner');
    expect(history[0].decisionNote).toBe('Busy week.');
    expect(history[1].startDate).toBe('2026-03-02');
  });

  it('gives a member only their own history', async () => {
    await db.leaveRequest.createMany({
      data: [
        {
          tenantId: ids.acme,
          userId: ids.member,
          type: 'VACATION',
          startDate: day('2026-03-02'),
          endDate: day('2026-03-03'),
          workingDays: 2,
          status: 'APPROVED',
        },
        {
          tenantId: ids.acme,
          userId: ids.owner,
          type: 'VACATION',
          startDate: day('2026-03-09'),
          endDate: day('2026-03-10'),
          workingDays: 2,
          status: 'APPROVED',
        },
      ],
    });
    const mine = await service.leaveHistory(ids.acme, 200, ids.member);
    expect(mine).toHaveLength(1);
    expect(mine[0].name).toBe('Mona Member');
  });
});

describe('salary over the last months', () => {
  async function addRun(month: string, lines: { userId: string; gross: number; tax: number; net: number }[]) {
    const run = await db.payrollRun.create({
      data: {
        tenantId: ids.acme,
        month,
        createdById: ids.owner,
        currency: 'EGP',
        lines: {
          create: lines.map((line) => ({
            userId: line.userId,
            gross: line.gross,
            incomeTax: line.tax,
            net: line.net,
            employeeInsurance: 1_837,
            employerCost: line.gross + 3_131.25,
          })),
        },
      },
    });
    return run;
  }

  it('returns the newest months first with totals', async () => {
    await addRun('2026-11', [
      { userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 },
      { userId: ids.member, gross: 9_000, tax: 299, net: 7_111 },
    ]);
    await addRun('2026-12', [{ userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 }]);

    const history = await service.salaryHistory(ids.acme, 6);
    expect(history.map((row) => row.month)).toEqual(['2026-12', '2026-11']);
    expect(history[1].rows).toHaveLength(2);
    expect(history[1].totals.gross).toBe(29_000);
    expect(history[1].totals.incomeTax).toBe(2_744);
    expect(history[1].totals.net).toBe(22_829);
    expect(history[0].totals.gross).toBe(20_000);
  });

  it('limits how many months come back', async () => {
    await addRun('2026-10', [{ userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 }]);
    await addRun('2026-11', [{ userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 }]);
    await addRun('2026-12', [{ userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 }]);
    const history = await service.salaryHistory(ids.acme, 2);
    expect(history.map((row) => row.month)).toEqual(['2026-12', '2026-11']);
  });

  it('shows a member only their own line', async () => {
    await addRun('2026-12', [
      { userId: ids.owner, gross: 20_000, tax: 2_445, net: 15_718 },
      { userId: ids.member, gross: 9_000, tax: 299, net: 7_111 },
    ]);
    const mine = await service.salaryHistory(ids.acme, 6, ids.member);
    expect(mine[0].rows).toHaveLength(1);
    expect(mine[0].rows[0].name).toBe('Mona Member');
    expect(mine[0].totals.net).toBe(7_111);
  });

  it('has nothing to show before the first run', async () => {
    expect(await service.salaryHistory(ids.acme, 6)).toEqual([]);
  });
});
