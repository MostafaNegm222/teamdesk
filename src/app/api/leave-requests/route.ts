import { redirect } from 'next/navigation';
import { db } from '../../../lib/db';
import { LeaveService } from '../../../lib/leave-service';
import { currentUserId } from '../../../lib/session';
import { RuleError } from '../../../domain/leave';

export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const back = `/?tenant=${encodeURIComponent(tenantId)}`;

  try {
    await new LeaveService(db).create(tenantId, userId, {
      type: String(form.get('type') ?? 'VACATION') as 'VACATION' | 'SICK',
      startDate: String(form.get('startDate') ?? ''),
      endDate: String(form.get('endDate') ?? ''),
      reason: String(form.get('reason') ?? ''),
    });
  } catch (error) {
    if (error instanceof RuleError) redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    throw error;
  }
  redirect(`${back}&notice=${encodeURIComponent('Request sent for approval.')}`);
}
