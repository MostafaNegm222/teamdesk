import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { hashPassword } from '../../../../lib/auth';
import { confirmationLink, createEmailToken, emailTransport } from '../../../../lib/email';
import { AccountsService } from '../../../../lib/accounts-service';

const MIN_PASSWORD = 8;

const back = (values: { name: string; email: string }, message: string) =>
  `/sign-up?name=${encodeURIComponent(values.name)}&email=${encodeURIComponent(values.email)}&error=${encodeURIComponent(message)}`;

export async function POST(request: Request) {
  const form = await request.formData();
  const name = String(form.get('name') ?? '').trim();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const workspace = String(form.get('workspaceName') ?? '').trim();
  const inviteToken = String(form.get('invite') ?? '').trim();

  if (!name) redirect(back({ name, email }, 'Tell us your name.'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect(back({ name, email }, 'That does not look like an email address.'));
  if (password.length < MIN_PASSWORD) {
    redirect(back({ name, email }, `Use at least ${MIN_PASSWORD} characters for the password.`));
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    redirect(
      existing.emailVerifiedAt
        ? back({ name, email }, 'An account with that email already exists. Sign in instead.')
        : `/verify?email=${encodeURIComponent(email)}&resent=0&error=${encodeURIComponent('That email is already signed up but not confirmed. Use the resend button.')}`,
    );
  }

  const passwordHash = await hashPassword(password);

  // An invited person joins that workspace; they do not start their own.
  const accounts = new AccountsService(db);
  const invite = inviteToken ? await accounts.stateOf(inviteToken) : { state: 'unknown' as const };
  const joining = invite.state === 'valid' && invite.invitation?.email.toLowerCase() === email;

  if (inviteToken && !joining) {
    redirect(back({ name, email }, 'That invitation link is not valid for this address. Ask for a new one.'));
  }

  if (joining) {
    const user = await db.user.create({ data: { name, email, passwordHash } });
    await accounts.joinOnSignUp(inviteToken, user.id, email);
    const { token, expiresAt } = await createEmailToken(db, user.id);
    const link = confirmationLink(new URL(request.url).origin, token);
    await emailTransport().sendConfirmation(email, link);
    const demo = emailTransport().name === 'demo' ? `&demo=${encodeURIComponent(link)}` : '';
    redirect(`/verify?email=${encodeURIComponent(email)}&expires=${expiresAt.getTime()}${demo}`);
  }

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

  const { token } = await createEmailToken(db, user.id);
  const origin = new URL(request.url).origin;
  const link = confirmationLink(origin, token);
  const transport = emailTransport();
  await transport.sendConfirmation(email, link);

  // Demo mode has no mail provider, so the link comes back with the redirect.
  const demo = transport.name === 'demo' ? `&demo=${encodeURIComponent(link)}` : '';
  redirect(`/verify?email=${encodeURIComponent(email)}&sent=1${demo}`);
}
