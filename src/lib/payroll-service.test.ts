import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PayrollService } from './payroll-service';
import { EGYPT_SALARY_TAX, EGYPT_SOCIAL_INSURANCE } from '../domain/payroll-rates';

const db = new PrismaClient();
const service = new PayrollService(db);

const ids = {
  acme: 'pay-tenant-a',
  globex: 'pay-tenant-b',
  owner: 'pay-owner',
  member: 'pay-member',
  other: 'pay-other',
};

async function reset() {
  await db.payrollLine.deleteMany();
  await db.payrollRun.deleteMany();
  await db.salaryAccount.deleteMany();
  await db.salaryTaxRateSet.deleteMany();
  await db.socialInsuranceRateSet.deleteMany();
  await db.membership.deleteMany({ where: { tenantId: { in: [ids.acme, ids.globex] } } });
  await db.user.deleteMany({ where: { id: { in: [ids.owner, ids.member, ids.other] } } });
  await db.tenant.deleteMany({ where: { id: { in: [ids.acme, ids.globex] } } });

  await db.tenant.createMany({
    data: [
      { id: ids.acme, name: 'Payroll Acme', slug: 'pay-acme', annualLeaveDays: 20 },
      { id: ids.globex, name: 'Payroll Globex', slug: 'pay-globex', annualLeaveDays: 10, payrollTaxMode: 'NONE' },
    ],
  });
  await db.user.createMany({
    data: [
      { id: ids.owner, email: 'pay-owner@acme.test', name: 'Ola Owner' },
      { id: ids.member, email: 'pay-member@acme.test', name: 'Mona Member' },
      { id: ids.other, email: 'pay-other@acme.test', name: 'Omar Other' },
    ],
  });
  await db.membership.createMany({
    data: [
      { tenantId: ids.acme, userId: ids.owner, role: 'OWNER' },
      { tenantId: ids.acme, userId: ids.member, role: 'MEMBER' },
      { tenantId: ids.globex, userId: ids.other, role: 'OWNER' },
    ],
  });

  for (const table of EGYPT_SALARY_TAX) {
    await db.salaryTaxRateSet.create({
      data: {
        jurisdiction: table.jurisdiction,
        label: table.label,
        effectiveFrom: new Date(`${table.effectiveFrom}T00:00:00.000Z`),
        currency: table.currency,
        personalExemption: table.personalExemption,
        roundingTo: table.roundingTo,
        columns: table.columns,
      },
    });
  }
  for (const set of EGYPT_SOCIAL_INSURANCE) {
    await db.socialInsuranceRateSet.create({
      data: {
        jurisdiction: set.jurisdiction,
        label: set.label,
        effectiveFrom: new Date(`${set.effectiveFrom}T00:00:00.000Z`),
        currency: set.currency,
        employeeRate: set.employeeRate,
        employerRate: set.employerRate,
        monthlyWageFloor: set.monthlyWageFloor,
        monthlyWageCeiling: set.monthlyWageCeiling,
      },
    });
  }
}

beforeEach(reset);
afterAll(async () => {
  await db.$disconnect();
});

describe('rate sets', () => {
  it('loads the table in force for the month', async () => {
    const rates = await service.rateSets('2026-12');
    expect(rates.tax.personalExemption).toBe(20_000);
    expect(rates.tax.columns).toHaveLength(6);
    expect(rates.insurance.employeeRate).toBeCloseTo(0.11, 4);
    expect(rates.insurance.monthlyWageCeiling).toBe(16_700);
  });

  it('refuses a month before any rate set exists', async () => {
    await expect(service.rateSets('2023-12')).rejects.toThrow(/No tax or social insurance rates/);
  });
});

describe('salaries', () => {
  it('uses the latest salary in force, not a later one', async () => {
    await service.setSalary(ids.acme, ids.member, { monthlyGross: 9_000, effectiveFrom: '2026-01-01' });
    await service.setSalary(ids.acme, ids.member, { monthlyGross: 12_000, effectiveFrom: '2027-01-01' });

    const december = await service.salaryFor(ids.acme, ids.member, '2026-12-01');
    const january = await service.salaryFor(ids.acme, ids.member, '2027-01-01');
    expect(Number(december?.monthlyGross)).toBe(9_000);
    expect(Number(january?.monthlyGross)).toBe(12_000);
  });

  it('refuses a negative salary', async () => {
    await expect(
      service.setSalary(ids.acme, ids.member, { monthlyGross: -1, effectiveFrom: '2026-01-01' }),
    ).rejects.toThrow(/positive monthly amount/);
  });
});

describe('the year so far', () => {
  it('settles each month against the months already paid', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });

    const january = await service.run(ids.acme, '2026-01', ids.owner);
    expect(Number(january.lines[0].incomeTax)).toBe(2_445);
    expect(january.lines[0].monthsPaid).toBe(1);
    expect(Number(january.lines[0].ytdTaxableBefore)).toBe(0);

    const february = await service.run(ids.acme, '2026-02', ids.owner);
    expect(Number(february.lines[0].incomeTax)).toBe(2_445);
    expect(february.lines[0].monthsPaid).toBe(2);
    expect(Number(february.lines[0].ytdTaxableBefore)).toBe(18_163);
    expect(Number(february.lines[0].withheldBefore)).toBe(2_445);
  });

  it('takes the bonus month higher and the next month lower, and lands the year on the liability', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']) {
      await service.run(ids.acme, month, ids.owner);
    }
    const bonusMonth = await service.run(ids.acme, '2026-07', ids.owner, { [ids.owner]: { bonus: 5_000 } });
    const after = await service.run(ids.acme, '2026-08', ids.owner);

    const bonusTax = Number(bonusMonth.lines[0].incomeTax);
    const afterTax = Number(after.lines[0].incomeTax);
    expect(bonusTax).toBeGreaterThan(2_445);
    expect(afterTax).toBeLessThan(2_445);

    // Twelve months of 20,000 plus the 5,000 bonus: the year withholds exactly
    // the liability on that income, no more and no less.
    for (const month of ['2026-09', '2026-10', '2026-11', '2026-12']) {
      await service.run(ids.acme, month, ids.owner);
    }
    const lines = await db.payrollLine.findMany({ where: { run: { tenantId: ids.acme } } });
    expect(lines).toHaveLength(12);
    const withheld = lines.reduce((sum, line) => sum + Number(line.incomeTax), 0);
    expect(withheld).toBeCloseTo(30_413.75, 2);
  });

  it('starts again at zero in a new calendar year', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    await service.run(ids.acme, '2026-12', ids.owner);
    const january = await service.run(ids.acme, '2027-01', ids.owner);
    expect(january.lines[0].monthsPaid).toBe(1);
    expect(Number(january.lines[0].ytdTaxableBefore)).toBe(0);
    expect(Number(january.lines[0].incomeTax)).toBe(2_445);
  });

  it('keeps another workspace out of the year to date', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    await service.setSalary(ids.globex, ids.other, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    await service.run(ids.acme, '2026-01', ids.owner);
    const globex = await service.run(ids.globex, '2026-02', ids.other);
    expect(globex.lines[0].monthsPaid).toBe(1);
    expect(Number(globex.lines[0].ytdTaxableBefore)).toBe(0);
  });
});

describe('a month of payroll', () => {
  it('computes the example figures for 20,000 a month', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    const { lines } = await service.preview(ids.acme, '2026-12');
    expect(lines).toHaveLength(1);
    const slip = lines[0].slip;
    expect(slip.employeeInsurance).toBe(1_837);
    expect(slip.incomeTaxAnnual).toBe(29_340);
    expect(slip.incomeTax).toBe(2_445);
    expect(slip.net).toBe(15_718);
    expect(slip.employerCost).toBe(23_131.25);
  });

  it('stores the run and its lines once, and replaces a draft when re-run', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    const first = await service.run(ids.acme, '2026-12', ids.owner);
    expect(first.lines).toHaveLength(1);

    const second = await service.run(ids.acme, '2026-12', ids.owner, { [ids.owner]: { bonus: 5_000 } });
    expect(second.id).toBe(first.id);
    expect(second.lines).toHaveLength(1);
    expect(Number(second.lines[0].bonus)).toBe(5_000);
    expect(await db.payrollLine.count({ where: { runId: first.id } })).toBe(1);
  });

  it('keeps a final month as it was', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    const run = await service.run(ids.acme, '2026-12', ids.owner);
    await db.payrollRun.update({ where: { id: run.id }, data: { status: 'FINAL' } });
    await expect(service.run(ids.acme, '2026-12', ids.owner)).rejects.toThrow(/already final/);
  });

  it('takes unpaid days and a bonus into account', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    const { lines } = await service.preview(ids.acme, '2026-12', { [ids.owner]: { bonus: 5_000, unpaidDays: 3 } });
    const slip = lines[0].slip;
    expect(slip.unpaidDeduction).toBe(2_000);
    expect(slip.net).toBe(23_000 - 1_837 - slip.incomeTax);
  });

  it('charges no salary tax in a workspace that switched it off', async () => {
    await service.setSalary(ids.globex, ids.other, { monthlyGross: 25_000, effectiveFrom: '2026-01-01' });
    const run = await service.run(ids.globex, '2026-12', ids.other);
    expect(Number(run.lines[0].incomeTax)).toBe(0);
    expect(Number(run.lines[0].net)).toBe(25_000 - 1_837);
  });

  it('leaves people without a salary out of the month', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    const { lines } = await service.preview(ids.acme, '2026-12');
    expect(lines.map((line) => line.name)).toEqual(['Ola Owner']);
  });

  it('refuses to run a month when nobody has a salary', async () => {
    await expect(service.run(ids.acme, '2026-12', ids.owner)).rejects.toThrow(/nobody in this workspace has a salary/i);
  });

  it('gives a member their own payslips only', async () => {
    await service.setSalary(ids.acme, ids.owner, { monthlyGross: 20_000, effectiveFrom: '2026-01-01' });
    await service.setSalary(ids.acme, ids.member, { monthlyGross: 9_000, effectiveFrom: '2026-01-01' });
    await service.run(ids.acme, '2026-12', ids.owner);

    const mine = await service.ownLines(ids.acme, ids.member);
    expect(mine).toHaveLength(1);
    expect(Number(mine[0].gross)).toBe(9_000);
    const owners = await service.ownLines(ids.acme, ids.owner);
    expect(owners).toHaveLength(1);
    expect(Number(owners[0].gross)).toBe(20_000);
  });
});
