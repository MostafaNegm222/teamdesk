import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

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

  console.log(`seeded ${people.length} people across ${2} workspaces`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
