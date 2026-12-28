import { redirect } from 'next/navigation';
import { signIn, signOut } from '../../../lib/session';

export async function POST(request: Request) {
  const form = await request.formData();
  const intent = String(form.get('intent') ?? 'in');
  if (intent === 'out') {
    await signOut();
    redirect('/sign-in');
  }
  const userId = String(form.get('userId') ?? '');
  if (!userId) redirect('/sign-in?error=Pick+a+person+to+sign+in+as');
  await signIn(userId);
  redirect('/');
}
