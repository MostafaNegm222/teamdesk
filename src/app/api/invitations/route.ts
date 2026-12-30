import { redirect } from 'next/navigation';
import { db } from '../../../lib/db';
import { getSessionUser } from '../../../lib/auth';
import { AccountsService, AccountError } from '../../../lib/accounts-service';
import type { Role } from '../../../domain/leave';

/** An owner or an admin offers a seat. The service checks the role again. */
export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const email = String(form.get('email') ?? '');
  const role = String(form.get('role') ?? 'MEMBER') as Role;
  const back = `/team?tenant=${encodeURIComponent(tenantId)}`;

  try {
    const invite = await new AccountsService(db).invite({
      tenantId,
      invitedById: user.id,
      email,
      role,
      origin: new URL(request.url).origin,
    });
    redirect(`${back}&notice=${encodeURIComponent(`Invitation created for ${email}.`)}&link=${encodeURIComponent(invite.link)}`);
  } catch (error) {
    if (error instanceof AccountError) {
      redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
}
