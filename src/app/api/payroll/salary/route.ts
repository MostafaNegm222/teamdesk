import { redirect } from 'next/navigation';
import { db } from '../../../../lib/db';
import { getSessionUser } from '../../../../lib/auth';
import { PayrollService } from '../../../../lib/payroll-service';
import { PayrollError } from '../../../../domain/payroll';

/** Only an owner or an admin can set a salary. */
export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) redirect('/sign-in');

  const form = await request.formData();
  const tenantId = String(form.get('tenantId') ?? '');
  const userId = String(form.get('userId') ?? '');
  const monthlyGross = Number(String(form.get('monthlyGross') ?? ''));
  const effectiveFrom = String(form.get('effectiveFrom') ?? '');
  const back = `/payroll?tenant=${encodeURIComponent(tenantId)}`;

  const service = new PayrollService(db);
  const membership = (await service.membershipsFor(user.id)).find((row) => row.tenantId === tenantId);
  if (!membership || (membership.role !== 'OWNER' && membership.role !== 'ADMIN')) {
    redirect(`${back}&error=${encodeURIComponent('Only an owner or an admin can set a salary.')}`);
  }
  if (!userId || !effectiveFrom) {
    redirect(`${back}&error=${encodeURIComponent('Pick a person and a date.')}`);
  }

  try {
    await service.setSalary(tenantId, userId, { monthlyGross, effectiveFrom });
  } catch (error) {
    if (error instanceof PayrollError) {
      redirect(`${back}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(`${back}&notice=${encodeURIComponent('Salary saved.')}`);
}
