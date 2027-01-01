import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { getSessionUser } from '../../../../lib/auth';
import { AccountsService, AccountError } from '../../../../lib/accounts-service';

/** A fresh link for the same seat; the old link stops working and the seven days restart. */
export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const invitationId = String(form.get('invitationId') ?? '');
  const back = `/team?tenant=${encodeURIComponent(tenantId)}`;

  try {
    const resent = await new AccountsService(db).resend(tenantId, user.id, invitationId, new URL(request.url).origin);
    redirect(`${back}&notice=${encodeURIComponent('New link issued. The old one stopped working.')}&link=${encodeURIComponent(resent.link)}`);
  } catch (error) {
    if (error instanceof AccountError) redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    throw error;
  }
}
