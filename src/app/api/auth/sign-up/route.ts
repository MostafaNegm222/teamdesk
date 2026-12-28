import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { createSession, hashPassword, setSessionCookie } from '@/lib/auth';

const MIN_PASSWORD = 8;

const back = (values: { name: string; email: string }, message: string) =>
  `/sign-up?name=${encodeURIComponent(values.name)}&email=${encodeURIComponent(values.email)}&error=${encodeURIComponent(message)}`;

export async function POST(request: Request) {
  const form = await request.formData();
  const name = String(form.get('name') ?? '').trim();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const workspace = String(form.get('workspaceName') ?? '').trim();

  if (!name) redirect(back({ name, email }, 'Tell us your name.'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect(back({ name, email }, 'That does not look like an email address.'));
  if (password.length < MIN_PASSWORD) {
    redirect(back({ name, email }, `Use at least ${MIN_PASSWORD} characters for the password.`));
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) redirect(back({ name, email }, 'An account with that email already exists. Sign in instead.'));

  const passwordHash = await hashPassword(password);
  const slugBase =
    (workspace || `${name}'s workspace`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'workspace';

  const user = await db.user.create({
    data: {
      name,
      email,
      passwordHash,
      memberships: {
        create: {
          role: 'OWNER',
          tenant: {
            create: {
              name: workspace || `${name}'s workspace`,
              slug: `${slugBase}-${Math.random().toString(36).slice(2, 7)}`,
              annualLeaveDays: 20,
            },
          },
        },
      },
    },
  });

  const session = await createSession(db, user.id);
  await setSessionCookie(session.id, session.expiresAt);
  redirect('/');
}
