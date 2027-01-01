import type { PrismaClient } from '@prisma/client';
import {
  PayrollError,
  payslip,
  type Payslip,
  pickEffective,
  type SalaryTaxTable,
  type SocialInsuranceSet,
  type TaxColumn,
  type TaxMode,
} from '../domain/payroll';

/**
 * Payroll: dated rate sets, salary history, and one month at a time.
 *
 * The maths lives in src/domain/payroll.ts and is tested on its own. This layer
 * only loads the rate set in force for the month, finds each person's salary as
 * of that month, and stores what the calculation produced.
 */

const num = (value: unknown) => Number(value ?? 0);

type TaxRow = {
  id: string;
  jurisdiction: string;
  label: string;
  effectiveFrom: Date;
  currency: string;
  personalExemption: unknown;
  roundingTo: number;
  columns: unknown;
};

type InsuranceRow = {
  id: string;
  jurisdiction: string;
  label: string;
  effectiveFrom: Date;
  currency: string;
  employeeRate: unknown;
  employerRate: unknown;
  monthlyWageFloor: unknown;
  monthlyWageCeiling: unknown;
};

const iso = (date: Date) => date.toISOString().slice(0, 10);

export function toTaxTable(row: TaxRow): SalaryTaxTable {
  return {
    jurisdiction: row.jurisdiction,
    label: row.label,
    effectiveFrom: iso(row.effectiveFrom),
    currency: row.currency,
    personalExemption: num(row.personalExemption),
    roundingTo: row.roundingTo,
    columns: row.columns as TaxColumn[],
  };
}

export function toInsuranceSet(row: InsuranceRow): SocialInsuranceSet {
  return {
    jurisdiction: row.jurisdiction,
    label: row.label,
    effectiveFrom: iso(row.effectiveFrom),
    currency: row.currency,
    employeeRate: num(row.employeeRate),
    employerRate: num(row.employerRate),
    monthlyWageFloor: num(row.monthlyWageFloor),
    monthlyWageCeiling: num(row.monthlyWageCeiling),
  };
}

export type RateSets = {
  tax: SalaryTaxTable;
  insurance: SocialInsuranceSet;
  taxRateSetId: string;
  insuranceRateSetId: string;
};

/** What a person was paid earlier in the same calendar year. */
export type YearToDate = { taxableBefore: number; withheldBefore: number; monthsBefore: number };

export type LinePreview = {
  userId: string;
  name: string;
  role: string;
  monthlyGross: number;
  bonus: number;
  unpaidDays: number;
  slip: Payslip;
};

export class PayrollService {
  constructor(private db: PrismaClient) {}

  /** The rate sets in force on the first day of a payroll month. */
  async rateSets(month: string): Promise<RateSets> {
    const onDate = `${month}-01`;
    const [taxRows, insuranceRows] = await Promise.all([
      this.db.salaryTaxRateSet.findMany({ orderBy: { effectiveFrom: 'asc' } }),
      this.db.socialInsuranceRateSet.findMany({ orderBy: { effectiveFrom: 'asc' } }),
    ]);

    const taxPick = pickEffective(
      taxRows.map((row) => ({ id: row.id, effectiveFrom: iso(row.effectiveFrom) })),
      onDate,
    );
    const insurancePick = pickEffective(
      insuranceRows.map((row) => ({ id: row.id, effectiveFrom: iso(row.effectiveFrom) })),
      onDate,
    );
    const taxRow = taxPick ? taxRows.find((row) => row.id === taxPick.id) : undefined;
    const insuranceRow = insurancePick ? insuranceRows.find((row) => row.id === insurancePick.id) : undefined;

    if (!taxRow || !insuranceRow) {
      throw new PayrollError('NO_RATE_SET', 'No tax or social insurance rates are in force for that month.');
    }

    return {
      tax: toTaxTable(taxRow),
      insurance: toInsuranceSet(insuranceRow),
      taxRateSetId: taxRow.id,
      insuranceRateSetId: insuranceRow.id,
    };
  }

  /** The workspaces this person belongs to, with their role in each. */
  async membershipsFor(userId: string) {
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
      role: row.role,
    }));
  }

  async tenantSettings(tenantId: string) {
    const tenant = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    return {
      taxMode: tenant.payrollTaxMode as TaxMode,
      flatRate: tenant.payrollFlatRate === null ? undefined : num(tenant.payrollFlatRate),
      currency: tenant.payrollCurrency,
      name: tenant.name,
    };
  }

  /** The salary in force on a date: the latest account whose effectiveFrom is on or before it. */
  async salaryFor(tenantId: string, userId: string, onDate: string) {
    const rows = await this.db.salaryAccount.findMany({
      where: { tenantId, userId, effectiveFrom: { lte: new Date(`${onDate.slice(0, 10)}T00:00:00.000Z`) } },
      orderBy: { effectiveFrom: 'desc' },
      take: 1,
    });
    return rows[0] ?? null;
  }

  async setSalary(
    tenantId: string,
    userId: string,
    input: { monthlyGross: number; effectiveFrom: string; currency?: string },
  ) {
    if (!Number.isFinite(input.monthlyGross) || input.monthlyGross < 0) {
      throw new PayrollError('INVALID_AMOUNT', 'A salary is a positive monthly amount.');
    }
    const effectiveFrom = new Date(`${input.effectiveFrom.slice(0, 10)}T00:00:00.000Z`);
    return this.db.salaryAccount.upsert({
      where: { tenantId_userId_effectiveFrom: { tenantId, userId, effectiveFrom } },
      update: { monthlyGross: input.monthlyGross, currency: input.currency ?? 'EGP' },
      create: {
        tenantId,
        userId,
        monthlyGross: input.monthlyGross,
        currency: input.currency ?? 'EGP',
        effectiveFrom,
      },
    });
  }

  /** Everyone with a salary in this workspace, and what the month would pay them. */
  async preview(
    tenantId: string,
    month: string,
    overrides: Record<string, { bonus?: number; unpaidDays?: number }> = {},
  ): Promise<{ lines: LinePreview[]; rates: RateSets; settings: Awaited<ReturnType<PayrollService['tenantSettings']>> }> {
    const settings = await this.tenantSettings(tenantId);
    const rates = await this.rateSets(month);
    const memberships = await this.db.membership.findMany({
      where: { tenantId },
      include: { user: true },
      orderBy: { user: { name: 'asc' } },
    });

    const lines: LinePreview[] = [];
    for (const membership of memberships) {
      const salary = await this.salaryFor(tenantId, membership.userId, `${month}-01`);
      if (!salary) continue;
      const override = overrides[membership.userId] ?? {};
      const ytd = await this.yearToDate(tenantId, membership.userId, month);
      const slip = payslip({
        monthlyGross: num(salary.monthlyGross),
        bonus: override.bonus ?? 0,
        unpaidDays: override.unpaidDays ?? 0,
        table: rates.tax,
        insurance: rates.insurance,
        mode: settings.taxMode,
        flatRate: settings.flatRate,
        ytd,
      });
      lines.push({
        userId: membership.userId,
        name: membership.user.name,
        role: membership.role,
        monthlyGross: num(salary.monthlyGross),
        bonus: override.bonus ?? 0,
        unpaidDays: override.unpaidDays ?? 0,
        slip,
      });
    }
    return { lines, rates, settings };
  }

  /**
   * The year so far for one person: every earlier month of the same calendar
   * year, in this workspace. Taxable income is the paid gross less the employee
   * insurance, which is how the law's cumulative method builds its base.
   */
  async yearToDate(tenantId: string, userId: string, month: string): Promise<YearToDate> {
    const year = month.slice(0, 4);
    const lines = await this.db.payrollLine.findMany({
      where: { userId, run: { tenantId, month: { gte: `${year}-01`, lt: month } } },
      select: { gross: true, bonus: true, unpaidDeduction: true, employeeInsurance: true, incomeTax: true },
    });
    const taxableBefore = lines.reduce(
      (total, line) =>
        total + num(line.gross) + num(line.bonus) - num(line.unpaidDeduction) - num(line.employeeInsurance),
      0,
    );
    const withheldBefore = lines.reduce((total, line) => total + num(line.incomeTax), 0);
    return {
      taxableBefore: Math.round(taxableBefore * 100) / 100,
      withheldBefore: Math.round(withheldBefore * 100) / 100,
      monthsBefore: lines.length,
    };
  }

  /** Store the month. Re-running a draft replaces its lines; a final run is left alone. */
  async run(
    tenantId: string,
    month: string,
    actorId: string,
    overrides: Record<string, { bonus?: number; unpaidDays?: number }> = {},
  ) {
    const { lines, rates, settings } = await this.preview(tenantId, month, overrides);
    if (lines.length === 0) {
      throw new PayrollError('INVALID_AMOUNT', 'Nobody in this workspace has a salary yet.');
    }

    const existing = await this.db.payrollRun.findUnique({
      where: { tenantId_month: { tenantId, month } },
      include: { lines: true },
    });
    if (existing && existing.status === 'FINAL') {
      throw new PayrollError('INVALID_AMOUNT', 'That month is already final.');
    }

    const data = lines.map((line) => ({
      userId: line.userId,
      gross: line.slip.gross,
      bonus: line.slip.bonus,
      unpaidDays: line.slip.unpaidDays,
      unpaidDeduction: line.slip.unpaidDeduction,
      employeeInsurance: line.slip.employeeInsurance,
      employerInsurance: line.slip.employerInsurance,
      taxableAnnual: line.slip.taxableAnnual,
      incomeTaxAnnual: line.slip.incomeTaxAnnual,
      incomeTax: line.slip.incomeTax,
      net: line.slip.net,
      employerCost: line.slip.employerCost,
      monthsPaid: line.slip.monthsPaid,
      ytdTaxableBefore: line.slip.taxableBefore,
      withheldBefore: line.slip.withheldBefore,
    }));

    if (existing) {
      await this.db.payrollLine.deleteMany({ where: { runId: existing.id } });
      return this.db.payrollRun.update({
        where: { id: existing.id },
        data: {
          taxRateSetId: rates.taxRateSetId,
          insuranceRateSetId: rates.insuranceRateSetId,
          taxMode: settings.taxMode,
          currency: settings.currency,
          lines: { create: data },
        },
        include: { lines: { include: { user: true } } },
      });
    }

    return this.db.payrollRun.create({
      data: {
        tenantId,
        month,
        createdById: actorId,
        taxRateSetId: rates.taxRateSetId,
        insuranceRateSetId: rates.insuranceRateSetId,
        taxMode: settings.taxMode,
        currency: settings.currency,
        lines: { create: data },
      },
      include: { lines: { include: { user: true } } },
    });
  }

  async runFor(tenantId: string, month: string) {
    return this.db.payrollRun.findUnique({
      where: { tenantId_month: { tenantId, month } },
      include: { lines: { include: { user: true }, orderBy: { user: { name: 'asc' } } } },
    });
  }

  /** A member's own line, whatever month it came from. */
  async ownLines(tenantId: string, userId: string) {
    return this.db.payrollLine.findMany({
      where: { userId, run: { tenantId } },
      include: { run: true },
      orderBy: { run: { month: 'desc' } },
      take: 12,
    });
  }
}
