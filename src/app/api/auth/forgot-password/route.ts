import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { AccountsService } from '../../../../lib/accounts-service';

/**
 * Always lands on the same page with the same words. In demo mode (no provider
 * configured) the reset link is shown on that page instead of being emailed,
 * exactly like the confirmation link.
 */
export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get('email') ?? '');
  const reset = await new AccountsService(db).requestPasswordReset(email, new URL(request.url).origin);
  const query = new URLSearchParams({ sent: '1', email });
  if (reset) query.set('link', reset.link);
  redirect(`/forgot-password?${query.toString()}`);
}
