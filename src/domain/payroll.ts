/**
 * Payroll maths, with no database or framework in it.
 *
 * The salary tax table is the Egyptian Article 8 table as replaced by Law 7/2024
 * (published 21 February 2024, applying to salaries from the first day of the
 * following month). The table is not a plain progressive scale: it has six
 * columns chosen by the annual net taxable income, and once you are in a column
 * every band in that column applies, with the lowest band dropped as the column
 * rises. Rounding: the annual net taxable income is rounded down to the nearest
 * EGP 10 before the bands are applied.
 *
 * Source: https://eta.gov.eg/sites/default/files/2024-03/law_no.7-2024.pdf
 * Every figure below is checked against the worked examples in
 * src/domain/payroll.test.ts. Nothing here is tax advice: the app labels the
 * results as estimates and says an accountant should review the rates before a
 * company runs real payroll on them.
 */

export type TaxBand = {
  /** Upper bound of the band, inclusive. null means "and above". */
  upTo: number | null;
  /** 0.20 for 20%. */
  rate: number;
};

export type TaxColumn = {
  /** Highest annual net taxable income this column covers, inclusive. null means the top column. */
  upTo: number | null;
  bands: TaxBand[];
};

export type SalaryTaxTable = {
  jurisdiction: string;
  label: string;
  /** ISO date the table starts to apply. */
  effectiveFrom: string;
  currency: string;
  /** Article 13(1): annual personal exemption. */
  personalExemption: number;
  /** Annual net taxable income is rounded down to this step. */
  roundingTo: number;
  columns: TaxColumn[];
};

export type SocialInsuranceSet = {
  jurisdiction: string;
  label: string;
  effectiveFrom: string;
  currency: string;
  employeeRate: number;
  employerRate: number;
  /** Insurable wage floor per month. */
  monthlyWageFloor: number;
  /** Insurable wage ceiling per month. */
  monthlyWageCeiling: number;
};

/** How a workspace wants salary tax handled. */
export type TaxMode = 'STANDARD' | 'NONE' | 'FLAT';

export class PayrollError extends Error {
  readonly code: 'NO_RATE_SET' | 'INVALID_AMOUNT';
  constructor(code: 'NO_RATE_SET' | 'INVALID_AMOUNT', message: string) {
    super(message);
    this.name = 'PayrollError';
    this.code = code;
  }
}

const asNumber = (value: number) => (Number.isFinite(value) ? value : 0);
const cents = (value: number) => Math.round(value * 100) / 100;

/** Round down to the nearest step, e.g. 197,956 -> 197,950 for a step of 10. */
export function roundDownTo(value: number, step: number): number {
  if (step <= 0) return asNumber(value);
  return Math.floor(asNumber(value) / step) * step;
}

/** The rate set in force on a date: the latest one whose effectiveFrom is on or before it. */
export function pickEffective<T extends { effectiveFrom: string }>(sets: T[], onDate: string): T | null {
  const at = onDate.slice(0, 10);
  const applicable = sets.filter((set) => set.effectiveFrom.slice(0, 10) <= at);
  if (applicable.length === 0) return null;
  return applicable.reduce((latest, set) =>
    set.effectiveFrom.slice(0, 10) > latest.effectiveFrom.slice(0, 10) ? set : latest,
  );
}

/** Which of the six columns an annual net taxable income falls in. */
export function columnFor(table: SalaryTaxTable, annualNetTaxable: number): TaxColumn {
  const income = asNumber(annualNetTaxable);
  const column = table.columns.find((candidate) => candidate.upTo === null || income <= candidate.upTo);
  if (!column) {
    throw new PayrollError('NO_RATE_SET', 'No salary tax column covers that income.');
  }
  return column;
}

/**
 * Annual tax on an annual net taxable income, using the column the income falls
 * in and every band inside it. This is the whole-base method: a higher column
 * does not add a new top band to the lower ones, it replaces them.
 */
export function annualIncomeTax(table: SalaryTaxTable, annualNetTaxable: number): number {
  const income = roundDownTo(Math.max(0, asNumber(annualNetTaxable)), table.roundingTo);
  if (income === 0) return 0;
  const { bands } = columnFor(table, income);
  let floor = 0;
  let tax = 0;
  for (const band of bands) {
    const ceiling = band.upTo === null ? income : Math.min(band.upTo, income);
    if (ceiling > floor) {
      tax += (ceiling - floor) * band.rate;
      floor = ceiling;
    }
    if (band.upTo === null || income <= band.upTo) break;
  }
  return cents(tax);
}

/** Employee social insurance for a month: the rate on the insurable wage, kept between floor and ceiling. */
export function employeeInsurance(monthlyGross: number, set: SocialInsuranceSet): number {
  const wage = Math.min(Math.max(asNumber(monthlyGross), set.monthlyWageFloor), set.monthlyWageCeiling);
  return cents(wage * set.employeeRate);
}

export function employerInsurance(monthlyGross: number, set: SocialInsuranceSet): number {
  const wage = Math.min(Math.max(asNumber(monthlyGross), set.monthlyWageFloor), set.monthlyWageCeiling);
  return cents(wage * set.employerRate);
}

export type CumulativeTaxInput = {
  /** Taxable income earned earlier this year: paid gross less employee insurance. */
  taxableBefore: number;
  /** Salary tax withheld earlier this year. */
  withheldBefore: number;
  /** Months already paid this year, before the month being computed. */
  monthsBefore: number;
  /** This month's taxable income: paid gross less employee insurance. */
  taxableThisMonth: number;
  table: SalaryTaxTable;
  mode?: TaxMode;
  /** Used when mode is FLAT, as a rate such as 0.10. */
  flatRate?: number;
};

export type CumulativeTaxResult = {
  /** Months paid this year including this one. */
  monthsPaid: number;
  taxableToDate: number;
  /** Annualised taxable base the table was applied to. */
  annualisedTaxable: number;
  annualTax: number;
  taxToDate: number;
  monthTax: number;
};

/**
 * The law's cumulative method (ETA payroll guidance, general q.15 and technical
 * qq.39-40, 93): add this month's taxable income to the year so far, annualise
 * that total by 360 over the days worked (30 per full month), apply the whole
 * row of the Article 8 table, scale the annual tax back to the days worked to
 * get tax to date, and subtract what was already withheld.
 *
 * This is what makes a mid-year joiner, a leaver and a one-off bonus month come
 * out right: the annualisation carries the months actually paid, and the month's
 * tax is a settlement against the year, never a fresh guess.
 */
export function cumulativeMonthTax(input: CumulativeTaxInput): CumulativeTaxResult {
  const mode = input.mode ?? 'STANDARD';
  const monthsPaid = Math.max(1, Math.round(asNumber(input.monthsBefore)) + 1);
  const taxableToDate = cents(Math.max(0, asNumber(input.taxableBefore)) + Math.max(0, asNumber(input.taxableThisMonth)));

  if (mode === 'NONE') {
    return { monthsPaid, taxableToDate, annualisedTaxable: 0, annualTax: 0, taxToDate: 0, monthTax: 0 };
  }

  const workDays = 30 * monthsPaid;
  const annualisedIncome = roundDownTo(taxableToDate * (360 / workDays), input.table.roundingTo);
  const annualisedTaxable =
    mode === 'FLAT'
      ? annualisedIncome
      : roundDownTo(Math.max(0, annualisedIncome - input.table.personalExemption), input.table.roundingTo);

  const annualTax =
    mode === 'FLAT'
      ? cents(annualisedTaxable * (input.flatRate ?? 0))
      : annualIncomeTax(input.table, annualisedTaxable);

  const taxToDate = cents((annualTax * workDays) / 360);
  const monthTax = cents(Math.max(0, taxToDate - asNumber(input.withheldBefore)));

  return { monthsPaid, taxableToDate, annualisedTaxable, annualTax, taxToDate, monthTax };
}

export type MonthlyTaxInput = {
  monthlyGross: number;
  /** The employee's share of social insurance for the month; it is deducted before tax. */
  monthlyEmployeeInsurance: number;
  table: SalaryTaxTable;
  mode?: TaxMode;
  /** Used when mode is FLAT, as a rate such as 0.10. */
  flatRate?: number;
};

/**
 * One month on its own, with no earlier months: the first month of a year, and
 * the shape every example in the tests starts from.
 */
export function monthlyIncomeTax(input: MonthlyTaxInput): { taxable: number; annual: number; monthly: number } {
  const result = cumulativeMonthTax({
    taxableBefore: 0,
    withheldBefore: 0,
    monthsBefore: 0,
    taxableThisMonth: asNumber(input.monthlyGross) - asNumber(input.monthlyEmployeeInsurance),
    table: input.table,
    mode: input.mode,
    flatRate: input.flatRate,
  });
  return { taxable: result.annualisedTaxable, annual: result.annualTax, monthly: result.monthTax };
}

/** A day of unpaid leave is worth a thirtieth of the month, the same 30-day month the leave rules use. */
export function unpaidLeaveDeduction(monthlyGross: number, unpaidDays: number): number {
  const days = Math.max(0, asNumber(unpaidDays));
  return cents((asNumber(monthlyGross) / 30) * days);
}

export type PayslipInput = {
  monthlyGross: number;
  bonus?: number;
  unpaidDays?: number;
  table: SalaryTaxTable;
  insurance: SocialInsuranceSet;
  mode?: TaxMode;
  flatRate?: number;
  /** The year so far, so the month settles against it instead of standing alone. */
  ytd?: { taxableBefore: number; withheldBefore: number; monthsBefore: number };
};

export type Payslip = {
  gross: number;
  bonus: number;
  unpaidDays: number;
  unpaidDeduction: number;
  employeeInsurance: number;
  employerInsurance: number;
  taxableAnnual: number;
  incomeTaxAnnual: number;
  incomeTax: number;
  net: number;
  employerCost: number;
  /** Months paid this year including this one. */
  monthsPaid: number;
  /** Taxable income earned earlier this year, before this month. */
  taxableBefore: number;
  taxableToDate: number;
  withheldBefore: number;
  taxToDate: number;
};

/** One person's month: gross plus bonus, less unpaid leave, less insurance, less tax. */
export function payslip(input: PayslipInput): Payslip {
  const gross = cents(Math.max(0, asNumber(input.monthlyGross)));
  const bonus = cents(Math.max(0, asNumber(input.bonus ?? 0)));
  const unpaidDays = Math.max(0, asNumber(input.unpaidDays ?? 0));
  const deduction = unpaidLeaveDeduction(gross, unpaidDays);
  const paidGross = cents(Math.max(0, gross - deduction + bonus));
  const employee = employeeInsurance(gross, input.insurance);
  const employer = employerInsurance(gross, input.insurance);
  const ytd = input.ytd ?? { taxableBefore: 0, withheldBefore: 0, monthsBefore: 0 };
  const tax = cumulativeMonthTax({
    taxableBefore: ytd.taxableBefore,
    withheldBefore: ytd.withheldBefore,
    monthsBefore: ytd.monthsBefore,
    taxableThisMonth: paidGross - employee,
    table: input.table,
    mode: input.mode,
    flatRate: input.flatRate,
  });

  return {
    gross,
    bonus,
    unpaidDays,
    unpaidDeduction: deduction,
    employeeInsurance: employee,
    employerInsurance: employer,
    taxableAnnual: tax.annualisedTaxable,
    incomeTaxAnnual: tax.annualTax,
    incomeTax: tax.monthTax,
    net: cents(paidGross - employee - tax.monthTax),
    employerCost: cents(gross + bonus + employer),
    monthsPaid: tax.monthsPaid,
    taxableBefore: cents(asNumber(ytd.taxableBefore)),
    taxableToDate: tax.taxableToDate,
    withheldBefore: cents(asNumber(ytd.withheldBefore)),
    taxToDate: tax.taxToDate,
  };
}

/** "2026-12" for a month key, used by payroll runs. */
export function monthKey(date: Date | string): string {
  const value = typeof date === 'string' ? date : date.toISOString();
  return value.slice(0, 7);
}

/** The first day of a month key, as UTC midnight. */
export function monthStart(key: string): Date {
  if (!/^\d{4}-\d{2}$/.test(key)) throw new PayrollError('INVALID_AMOUNT', 'A payroll month looks like 2026-12.');
  return new Date(`${key}-01T00:00:00.000Z`);
}

export function monthLabel(key: string): string {
  const date = monthStart(key);
  return date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
