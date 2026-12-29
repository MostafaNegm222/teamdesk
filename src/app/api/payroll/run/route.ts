import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { getSessionUser } from '../../../../lib/auth';
import { PayrollService } from '../../../../lib/payroll-service';
import { PayrollError } from '../../../../domain/payroll';

/** Only an owner or an admin can run a month. */
export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const month = String(form.get('month') ?? '');
  const back = `/payroll?tenant=${encodeURIComponent(tenantId)}&month=${encodeURIComponent(month)}`;

  const service = new PayrollService(db);
  const membership = (await service.membershipsFor(user.id)).find((row) => row.tenantId === tenantId);
  if (!membership || (membership.role !== 'OWNER' && membership.role !== 'ADMIN')) {
    redirect(`${back}&error=${encodeURIComponent('Only an owner or an admin can run payroll.')}`);
  }

  const overrides: Record<string, { bonus?: number; unpaidDays?: number }> = {};
  for (const [key, value] of form.entries()) {
    const bonus = key.match(/^bonus_(.+)$/);
    const unpaid = key.match(/^unpaid_(.+)$/);
    const amount = Number(String(value));
    if (bonus && Number.isFinite(amount) && amount > 0) {
      overrides[bonus[1]] = { ...(overrides[bonus[1]] ?? {}), bonus: amount };
    }
    if (unpaid && Number.isFinite(amount) && amount > 0) {
      overrides[unpaid[1]] = { ...(overrides[unpaid[1]] ?? {}), unpaidDays: amount };
    }
  }

  try {
    await service.run(tenantId, month, user.id, overrides);
  } catch (error) {
    if (error instanceof PayrollError) {
      redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(`${back}&notice=${encodeURIComponent('Payroll run saved for that month.')}`);
}
