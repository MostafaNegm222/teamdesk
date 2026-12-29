import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { EGYPT_SALARY_TAX, EGYPT_SOCIAL_INSURANCE } from '../src/domain/payroll-rates';

/** The demo password every seeded account uses. It is in the README on purpose. */
export const DEMO_PASSWORD = 'teamdesk-demo-2026';

const db = new PrismaClient();

async function main() {
  const acme = await db.tenant.upsert({
    where: { slug: 'acme' },
    update: {},
    create: { name: 'Acme Studio', slug: 'acme', annualLeaveDays: 20 },
  });
  const globex = await db.tenant.upsert({
    where: { slug: 'globex' },
    update: {},
    create: { name: 'Globex Lab', slug: 'globex', annualLeaveDays: 12 },
  });

  const people = [
    { email: 'ola@acme.test', name: 'Ola Owner', tenants: [{ id: acme.id, role: 'OWNER' as const }] },
    { email: 'adam@acme.test', name: 'Adam Admin', tenants: [{ id: acme.id, role: 'ADMIN' as const }] },
    { email: 'mona@acme.test', name: 'Mona Member', tenants: [{ id: acme.id, role: 'MEMBER' as const }] },
    {
      email: 'gina@globex.test',
      name: 'Gina Globex',
      tenants: [
        { id: globex.id, role: 'OWNER' as const },
        { id: acme.id, role: 'MEMBER' as const },
      ],
    },
  ];

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  for (const person of people) {
    const user = await db.user.upsert({
      where: { email: person.email },
      update: { passwordHash, emailVerifiedAt: new Date() },
      create: { email: person.email, name: person.name, passwordHash, emailVerifiedAt: new Date() },
    });
    for (const tenant of person.tenants) {
      await db.membership.upsert({
        where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
        update: { role: tenant.role },
        create: { tenantId: tenant.id, userId: user.id, role: tenant.role },
      });
    }
  }

  // The dated rate sets. A January change is a new row here, not a code edit.
  for (const table of EGYPT_SALARY_TAX) {
    const effectiveFrom = new Date(`${table.effectiveFrom}T00:00:00.000Z`);
    await db.salaryTaxRateSet.upsert({
      where: { jurisdiction_effectiveFrom: { jurisdiction: table.jurisdiction, effectiveFrom } },
      update: {
        label: table.label,
        currency: table.currency,
        personalExemption: table.personalExemption,
        roundingTo: table.roundingTo,
        columns: table.columns,
      },
      create: {
        jurisdiction: table.jurisdiction,
        label: table.label,
        effectiveFrom,
        currency: table.currency,
        personalExemption: table.personalExemption,
        roundingTo: table.roundingTo,
        columns: table.columns,
      },
    });
  }
  for (const set of EGYPT_SOCIAL_INSURANCE) {
    const effectiveFrom = new Date(`${set.effectiveFrom}T00:00:00.000Z`);
    await db.socialInsuranceRateSet.upsert({
      where: { jurisdiction_effectiveFrom: { jurisdiction: set.jurisdiction, effectiveFrom } },
      update: {
        label: set.label,
        currency: set.currency,
        employeeRate: set.employeeRate,
        employerRate: set.employerRate,
        monthlyWageFloor: set.monthlyWageFloor,
        monthlyWageCeiling: set.monthlyWageCeiling,
      },
      create: {
        jurisdiction: set.jurisdiction,
        label: set.label,
        effectiveFrom,
        currency: set.currency,
        employeeRate: set.employeeRate,
        employerRate: set.employerRate,
        monthlyWageFloor: set.monthlyWageFloor,
        monthlyWageCeiling: set.monthlyWageCeiling,
      },
    });
  }

  // Demo salaries, so the payroll screen has something real to compute. Globex
  // runs with tax switched off, which is the per-workspace override in action.
  const salaries: { email: string; tenantId: string; monthlyGross: number }[] = [
    { email: 'ola@acme.test', tenantId: acme.id, monthlyGross: 30_000 },
    { email: 'adam@acme.test', tenantId: acme.id, monthlyGross: 20_000 },
    { email: 'mona@acme.test', tenantId: acme.id, monthlyGross: 9_000 },
    { email: 'gina@globex.test', tenantId: acme.id, monthlyGross: 12_000 },
    { email: 'gina@globex.test', tenantId: globex.id, monthlyGross: 25_000 },
  ];
  const effectiveFrom = new Date('2026-01-01T00:00:00.000Z');
  for (const row of salaries) {
    const user = await db.user.findUniqueOrThrow({ where: { email: row.email } });
    await db.salaryAccount.upsert({
      where: {
        tenantId_userId_effectiveFrom: { tenantId: row.tenantId, userId: user.id, effectiveFrom },
      },
      update: { monthlyGross: row.monthlyGross },
      create: {
        tenantId: row.tenantId,
        userId: user.id,
        monthlyGross: row.monthlyGross,
        currency: 'EGP',
        effectiveFrom,
      },
    });
  }
  await db.tenant.update({ where: { id: globex.id }, data: { payrollTaxMode: 'NONE' } });

  console.log(`seeded ${people.length} people across ${2} workspaces, plus payroll rates and demo salaries`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
