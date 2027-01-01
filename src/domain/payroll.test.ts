import { describe, expect, it } from 'vitest';
import {
  annualIncomeTax,
  cumulativeMonthTax,
  columnFor,
  employeeInsurance,
  employerInsurance,
  monthlyIncomeTax,
  payslip,
  pickEffective,
  roundDownTo,
  unpaidLeaveDeduction,
} from './payroll';
import { EGYPT_SALARY_TAX, EGYPT_SOCIAL_INSURANCE } from './payroll-rates';

const table = EGYPT_SALARY_TAX[0];
const insurance = EGYPT_SOCIAL_INSURANCE[0];

/** The plain progressive sum, which the Article 8 table is not. Used to prove the difference. */
function naiveProgressive(income: number): number {
  const bands = [
    [40_000, 0],
    [55_000, 0.1],
    [70_000, 0.15],
    [200_000, 0.2],
    [400_000, 0.225],
    [Number.POSITIVE_INFINITY, 0.25],
  ] as const;
  let floor = 0;
  let tax = 0;
  for (const [ceiling, rate] of bands) {
    if (income <= floor) break;
    tax += (Math.min(ceiling, income) - floor) * rate;
    floor = ceiling;
  }
  return tax;
}

describe('the Article 8 table', () => {
  it('picks the column by annual net taxable income, continuously', () => {
    expect(columnFor(table, 0).upTo).toBe(600_000);
    expect(columnFor(table, 600_000).upTo).toBe(600_000);
    expect(columnFor(table, 600_010).upTo).toBe(700_000);
    expect(columnFor(table, 700_000).upTo).toBe(700_000);
    expect(columnFor(table, 800_000).upTo).toBe(800_000);
    expect(columnFor(table, 900_000).upTo).toBe(900_000);
    expect(columnFor(table, 1_200_000).upTo).toBe(1_200_000);
    expect(columnFor(table, 1_200_010).upTo).toBe(null);
  });

  it('taxes 197,950 at 29,340 a year', () => {
    // The low-earner example: 20,000 a month, insurance capped, exemption off.
    expect(annualIncomeTax(table, 197_950)).toBe(29_340);
  });

  it('taxes 54,760 at 1,476 a year', () => {
    expect(annualIncomeTax(table, 54_760)).toBe(1_476);
  });

  it('taxes 65,440 at 3,066 a year', () => {
    expect(annualIncomeTax(table, 65_440)).toBe(3_066);
  });

  it('taxes 132,160 at 16,182 a year', () => {
    expect(annualIncomeTax(table, 132_160)).toBe(16_182);
  });

  it('taxes 890,000 at 207,500 and 910,000 at 217,500', () => {
    // Crossing the 900,000 line moves the whole income to the next column.
    expect(annualIncomeTax(table, 890_000)).toBe(207_500);
    expect(annualIncomeTax(table, 910_000)).toBe(217_500);
  });

  it('taxes 917,950 at 219,487.50', () => {
    expect(annualIncomeTax(table, 917_950)).toBe(219_487.5);
  });

  it('taxes 1,000,000 at 240,000 - the whole-base figure, not the progressive one', () => {
    expect(annualIncomeTax(table, 1_000_000)).toBe(240_000);
    expect(naiveProgressive(1_000_000)).not.toBe(240_000);
    expect(naiveProgressive(1_000_000)).toBe(224_750);
  });

  it('taxes 1,020,000 minus the 20,000 personal exemption at 240,000', () => {
    // The example in the brief: 1,020,000 of annual net income, exemption off,
    // lands on 1,000,000 and therefore on 240,000.
    const tax = annualIncomeTax(table, 1_020_000 - table.personalExemption);
    expect(tax).toBe(240_000);
    expect(naiveProgressive(1_000_000)).not.toBe(tax);
  });

  it('uses 27.5% only above 1,200,000', () => {
    // Exactly 1,200,000 is still the 900,000-1,200,000 column: 22.5% then 25%.
    expect(annualIncomeTax(table, 1_200_000)).toBe(290_000);
    // The first pound over the line moves the whole income to the top column.
    expect(annualIncomeTax(table, 1_200_010)).toBe(300_002.75);
    // 1,500,000: 300,000 plus 27.5% on the 300,000 above the line.
    expect(annualIncomeTax(table, 1_500_000)).toBe(382_500);
  });

  it('rounds the annual net taxable income down to ten pounds', () => {
    expect(roundDownTo(197_956, 10)).toBe(197_950);
    expect(roundDownTo(197_959.99, 10)).toBe(197_950);
    expect(roundDownTo(197_960, 10)).toBe(197_960);
    expect(annualIncomeTax(table, 197_959)).toBe(29_340);
  });

  it('has nothing to tax below the exemption', () => {
    expect(annualIncomeTax(table, 0)).toBe(0);
    expect(annualIncomeTax(table, 15_000)).toBe(0);
  });
});

describe('social insurance', () => {
  it('takes 11% of the insurable wage, capped at 16,700', () => {
    expect(employeeInsurance(20_000, insurance)).toBe(1_837);
    expect(employeeInsurance(16_700, insurance)).toBe(1_837);
    expect(employeeInsurance(7_000, insurance)).toBe(770);
    expect(employeeInsurance(8_000, insurance)).toBe(880);
  });

  it('never goes below the 2,700 floor', () => {
    expect(employeeInsurance(1_000, insurance)).toBe(297);
    expect(employeeInsurance(0, insurance)).toBe(297);
  });

  it('charges the employer 18.75% on the same wage', () => {
    expect(employerInsurance(20_000, insurance)).toBe(3_131.25);
    expect(employerInsurance(7_000, insurance)).toBe(1_312.5);
  });
});

describe('a month', () => {
  it('turns 20,000 a month into the example figures', () => {
    const slip = payslip({ monthlyGross: 20_000, table, insurance });
    expect(slip.employeeInsurance).toBe(1_837);
    expect(slip.incomeTaxAnnual).toBe(29_340);
    expect(slip.incomeTax).toBe(2_445);
    expect(slip.net).toBe(15_718);
    expect(slip.employerCost).toBe(23_131.25);
  });

  it('charges nothing below the exemption after insurance', () => {
    const slip = payslip({ monthlyGross: 4_000, table, insurance });
    expect(slip.incomeTax).toBe(0);
    expect(slip.employeeInsurance).toBe(440);
    expect(slip.net).toBe(3_560);
  });

  it('takes unpaid days off the month before tax', () => {
    const slip = payslip({ monthlyGross: 20_000, unpaidDays: 3, table, insurance });
    expect(slip.unpaidDeduction).toBe(2_000);
    expect(slip.incomeTax).toBeLessThan(2_445);
    expect(slip.net).toBe(20_000 - 2_000 - 1_837 - slip.incomeTax);
  });

  it('adds a bonus to the month', () => {
    const slip = payslip({ monthlyGross: 20_000, bonus: 5_000, table, insurance });
    expect(slip.net).toBe(25_000 - 1_837 - slip.incomeTax);
    expect(slip.incomeTax).toBeGreaterThan(2_445);
  });

  it('can be switched off or flattened for a workspace', () => {
    const none = payslip({ monthlyGross: 20_000, table, insurance, mode: 'NONE' });
    expect(none.incomeTax).toBe(0);
    const flat = monthlyIncomeTax({
      monthlyGross: 20_000,
      monthlyEmployeeInsurance: 1_837,
      table,
      mode: 'FLAT',
      flatRate: 0.1,
    });
    // 240,000 a year less 22,044 of insurance, at a flat 10%.
    expect(flat.monthly).toBe(1_816.25);
  });
});

describe('dated rate sets', () => {
  it('picks the set in force for the month', () => {
    expect(pickEffective(EGYPT_SALARY_TAX, '2024-03-01')?.effectiveFrom).toBe('2024-03-01');
    expect(pickEffective(EGYPT_SALARY_TAX, '2026-12-01')?.effectiveFrom).toBe('2024-03-01');
    expect(pickEffective(EGYPT_SALARY_TAX, '2024-02-01')).toBe(null);
    expect(pickEffective(EGYPT_SOCIAL_INSURANCE, '2025-12-01')).toBe(null);
    expect(pickEffective(EGYPT_SOCIAL_INSURANCE, '2026-01-01')?.monthlyWageCeiling).toBe(16_700);
  });

  it('takes a later set when one is added', () => {
    const sets = [
      ...EGYPT_SALARY_TAX,
      { ...EGYPT_SALARY_TAX[0], label: 'Egypt salary tax 2027', effectiveFrom: '2027-01-01' },
    ];
    expect(pickEffective(sets, '2026-12-01')?.label).toBe(EGYPT_SALARY_TAX[0].label);
    expect(pickEffective(sets, '2027-01-01')?.label).toBe('Egypt salary tax 2027');
  });
});

/** Runs a year of months through the cumulative method, the way the payroll service does. */
function runYear(options: { months: number; gross: number; bonusInMonth?: number; bonus?: number; mode?: 'STANDARD' | 'NONE' | 'FLAT'; flatRate?: number }) {
  let taxableBefore = 0;
  let withheldBefore = 0;
  const taxes: number[] = [];
  for (let month = 1; month <= options.months; month += 1) {
    const slip = payslip({
      monthlyGross: options.gross,
      bonus: options.bonusInMonth === month ? options.bonus ?? 0 : 0,
      table,
      insurance,
      mode: options.mode,
      flatRate: options.flatRate,
      ytd: { taxableBefore, withheldBefore, monthsBefore: month - 1 },
    });
    taxes.push(slip.incomeTax);
    taxableBefore = slip.taxableToDate;
    withheldBefore = cents(withheldBefore + slip.incomeTax);
  }
  return { taxes, total: cents(taxes.reduce((sum, value) => sum + value, 0)), taxableBefore, withheldBefore };
}

const cents = (value: number) => Math.round(value * 100) / 100;

describe('the cumulative method', () => {
  it('withholds the annual liability across a steady year, month by month', () => {
    const year = runYear({ months: 12, gross: 20_000 });
    expect(year.taxes.every((tax) => tax === 2_445)).toBe(true);
    expect(year.total).toBe(29_340);
    // The last month leaves nothing owed and nothing over-withheld.
    expect(year.withheldBefore).toBe(29_340);
  });

  it('settles a mid-year joiner against the months actually paid', () => {
    // Starts in April and works nine months: the annualisation uses 12/9, so the
    // month is the same 2,445 and the year withholds 9/12 of the annual tax.
    const joiner = runYear({ months: 9, gross: 20_000 });
    expect(joiner.taxes.every((tax) => tax === 2_445)).toBe(true);
    expect(joiner.total).toBe(22_005);
    expect(joiner.taxableBefore).toBe(163_467);
  });

  it('stops at what the year owes when someone leaves mid-year', () => {
    const leaver = runYear({ months: 6, gross: 20_000 });
    expect(leaver.total).toBe(14_670);
    expect(leaver.withheldBefore).toBe(14_670);
  });

  it('takes the extra tax in the bonus month and gives it back over the months after', () => {
    const steady = runYear({ months: 12, gross: 20_000 });
    const withBonus = runYear({ months: 12, gross: 20_000, bonusInMonth: 7, bonus: 5_000 });

    // The bonus month carries more than a normal month...
    expect(withBonus.taxes[6]).toBeGreaterThan(2_445);
    // ...and the months after it settle lower, so the year lands exactly on the
    // liability for the income actually earned.
    expect(withBonus.taxes[7]).toBeLessThan(2_445);
    const annualIncome = 12 * 20_000 + 5_000;
    const expected = annualIncomeTax(table, annualIncome - 22_044 - table.personalExemption);
    expect(withBonus.total).toBe(expected);
    expect(withBonus.total).toBeGreaterThan(steady.total);
  });

  it('leaves the first month of a year identical to the single-month figure', () => {
    const single = monthlyIncomeTax({ monthlyGross: 20_000, monthlyEmployeeInsurance: 1_837, table });
    const cumulative = cumulativeMonthTax({
      taxableBefore: 0,
      withheldBefore: 0,
      monthsBefore: 0,
      taxableThisMonth: 20_000 - 1_837,
      table,
    });
    expect(cumulative.monthTax).toBe(single.monthly);
    expect(cumulative.annualTax).toBe(single.annual);
  });

  it('never asks for a negative month when earlier months over-withheld', () => {
    const result = cumulativeMonthTax({
      taxableBefore: 100_000,
      withheldBefore: 50_000,
      monthsBefore: 5,
      taxableThisMonth: 18_163,
      table,
    });
    expect(result.monthTax).toBe(0);
  });

  it('keeps the workspace overrides working on the year so far', () => {
    const off = runYear({ months: 12, gross: 20_000, mode: 'NONE' });
    expect(off.total).toBe(0);
    const flat = runYear({ months: 12, gross: 20_000, mode: 'FLAT', flatRate: 0.1 });
    // 217,950 a year at 10% is 21,795, spread over twelve months.
    expect(flat.total).toBe(21_795);
    expect(flat.taxes.every((tax) => tax === 1_816.25)).toBe(true);
  });
});
