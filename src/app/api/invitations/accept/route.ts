import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { getSessionUser } from '../../../../lib/auth';
import { AccountsService, AccountError } from '../../../../lib/accounts-service';

export async function POST(request: Request) {
  const form = await request.formData();
  const token = String(form.get('token') ?? '');
  const user = await getSessionUser(db);
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/invite?token=${token}`)}`);

  try {
    const joined = await new AccountsService(db).accept(token, user.id);
    redirect(`/?tenant=${joined.tenantId}&notice=${encodeURIComponent('You are in. Welcome to the workspace.')}`);
  } catch (error) {
    if (error instanceof AccountError) {
      redirect(`/invite?token=${encodeURIComponent(token)}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
}
