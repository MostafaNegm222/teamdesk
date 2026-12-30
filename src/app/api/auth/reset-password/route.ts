import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { AccountsService, AccountError } from '../../../../lib/accounts-service';

export async function POST(request: Request) {
  const form = await request.formData();
  const token = String(form.get('token') ?? '');
  const password = String(form.get('password') ?? '');
  const confirm = String(form.get('confirm') ?? '');

  if (password !== confirm) {
    redirect(`/reset-password?token=${encodeURIComponent(token)}&error=${encodeURIComponent('The two passwords do not match.')}`);
  }

  try {
    await new AccountsService(db).resetPassword(token, password);
  } catch (error) {
    if (error instanceof AccountError) {
      redirect(`/reset-password?token=${encodeURIComponent(token)}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(`/sign-in?notice=${encodeURIComponent('Password changed. Every other session was signed out. Sign in with the new password.')}`);
}
