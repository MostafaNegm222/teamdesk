import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { confirmationLink, createEmailToken, emailTransport } from '../../../../lib/email';

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const user = await db.user.findUnique({ where: { email } });

  // Always answer the same way, so the form cannot be used to discover accounts.
  if (!user || user.emailVerifiedAt) {
    redirect(`/verify?email=${encodeURIComponent(email)}&sent=1`);
  }

  const { token } = await createEmailToken(db, user.id);
  const origin = new URL(request.url).origin;
  const link = confirmationLink(origin, token);
  const transport = emailTransport();
  await transport.sendConfirmation(email, link);
  const demo = transport.name === 'demo' ? `&demo=${encodeURIComponent(link)}` : '';
  redirect(`/verify?email=${encodeURIComponent(email)}&sent=1${demo}`);
}
