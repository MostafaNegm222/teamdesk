/**
 * The dated rate sets TeamDesk ships with. These are data, not code paths: a
 * January change is a new row with a new effectiveFrom, and the app picks the
 * set in force for the payroll month (pickEffective in payroll.ts).
 *
 * Egypt, salary tax: Law 7/2024, published 21 February 2024, replacing Article 8
 * of Law 91/2005 and applying to salaries from the first day of the following
 * month. Article 13(1) personal exemption stays EGP 20,000 a year.
 * https://eta.gov.eg/sites/default/files/2024-03/law_no.7-2024.pdf
 *
 * Egypt, social insurance: Law 148/2019 rates, with the 2026 insurable wage
 * limits announced by NOSI on 30 November 2025 (EGP 2,700 to EGP 16,700 a
 * month from 1 January 2026). The employer total is the sum of the branches the
 * law sets out: 12% + 1% + 1% + 0.5% + 3.25% + 1% = 18.75%; the employee share
 * is 9% + 1% + 1% = 11%.
 * https://www.nosi.gov.eg/ar/news/Pages/2025-11-30.aspx
 */

import type { SalaryTaxTable, SocialInsuranceSet } from './payroll';

export const EGYPT_SALARY_TAX: SalaryTaxTable[] = [
  {
    jurisdiction: 'EG',
    label: 'Egypt salary tax (Law 7/2024, Article 8)',
    effectiveFrom: '2024-03-01',
    currency: 'EGP',
    personalExemption: 20_000,
    roundingTo: 10,
    columns: [
      {
        upTo: 600_000,
        bands: [
          { upTo: 40_000, rate: 0 },
          { upTo: 55_000, rate: 0.1 },
          { upTo: 70_000, rate: 0.15 },
          { upTo: 200_000, rate: 0.2 },
          { upTo: 400_000, rate: 0.225 },
          { upTo: null, rate: 0.25 },
        ],
      },
      {
        upTo: 700_000,
        bands: [
          { upTo: 55_000, rate: 0.1 },
          { upTo: 70_000, rate: 0.15 },
          { upTo: 200_000, rate: 0.2 },
          { upTo: 400_000, rate: 0.225 },
          { upTo: null, rate: 0.25 },
        ],
      },
      {
        upTo: 800_000,
        bands: [
          { upTo: 70_000, rate: 0.15 },
          { upTo: 200_000, rate: 0.2 },
          { upTo: 400_000, rate: 0.225 },
          { upTo: null, rate: 0.25 },
        ],
      },
      {
        upTo: 900_000,
        bands: [
          { upTo: 200_000, rate: 0.2 },
          { upTo: 400_000, rate: 0.225 },
          { upTo: null, rate: 0.25 },
        ],
      },
      {
        upTo: 1_200_000,
        bands: [
          { upTo: 400_000, rate: 0.225 },
          { upTo: null, rate: 0.25 },
        ],
      },
      {
        upTo: null,
        bands: [
          { upTo: 1_200_000, rate: 0.25 },
          { upTo: null, rate: 0.275 },
        ],
      },
    ],
  },
];

export const EGYPT_SOCIAL_INSURANCE: SocialInsuranceSet[] = [
  {
    jurisdiction: 'EG',
    label: 'Egypt social insurance (Law 148/2019, 2026 wage limits)',
    effectiveFrom: '2026-01-01',
    currency: 'EGP',
    employeeRate: 0.11,
    employerRate: 0.1875,
    monthlyWageFloor: 2_700,
    monthlyWageCeiling: 16_700,
  },
];
