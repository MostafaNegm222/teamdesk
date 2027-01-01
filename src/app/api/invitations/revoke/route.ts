import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { getSessionUser } from '../../../../lib/auth';
import { AccountsService, AccountError } from '../../../../lib/accounts-service';

/** An owner or admin withdraws a pending invitation; the link dies with it. */
export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const invitationId = String(form.get('invitationId') ?? '');
  const back = `/team?tenant=${encodeURIComponent(tenantId)}`;

  try {
    await new AccountsService(db).revoke(tenantId, user.id, invitationId);
  } catch (error) {
    if (error instanceof AccountError) redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    throw error;
  }
  redirect(`${back}&notice=${encodeURIComponent('Invitation revoked. Its link no longer works.')}`);
}
