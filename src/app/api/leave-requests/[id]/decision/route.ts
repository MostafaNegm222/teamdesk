import { redirect } from 'next/navigation';
import { db } from '../../../../../lib/db';
import { LeaveService } from '../../../../../lib/leave-service';
import { getSessionUser } from '../../../../../lib/auth';
import { RuleError } from '../../../../../domain/leave';
import type { Decision } from '../../../../../lib/leave-service';

const PAST_TENSE: Record<Decision, string> = {
  APPROVE: 'approved',
  REJECT: 'rejected',
  CANCEL: 'cancelled',
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');
  const userId = user.id;

  const { id } = await context.params;
  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const decision = String(form.get('decision') ?? '') as Decision;
  const note = String(form.get('note') ?? '');
  const back = `/?tenant=${encodeURIComponent(tenantId)}`;

  try {
    await new LeaveService(db).decide(tenantId, id, userId, decision, note);
  } catch (error) {
    if (error instanceof RuleError) redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    throw error;
  }
  const word = PAST_TENSE[decision] ?? `${decision.toLowerCase()}d`;
  redirect(`${back}&notice=${encodeURIComponent(`Request ${word}.`)}`);
}
