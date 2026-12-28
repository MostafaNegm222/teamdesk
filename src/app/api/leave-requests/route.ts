import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { LeaveService } from '@/lib/leave-service';
import { RuleError } from '@/domain/leave';
import { fieldForRule, validateRequestForm } from '@/lib/validation';

export async function POST(request: Request) {
  const user = await getSessionUser(db);
  if (!user) {
    return NextResponse.json({ ok: false, message: 'Sign in to send a request.' }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, message: 'That request could not be read.' }, { status: 400 });
  }

  const tenantId = String(payload.tenantId ?? '');
  if (!tenantId) {
    return NextResponse.json({ ok: false, message: 'Pick a workspace first.' }, { status: 400 });
  }

  const validated = validateRequestForm({
    type: String(payload.type ?? ''),
    startDate: String(payload.startDate ?? ''),
    endDate: String(payload.endDate ?? ''),
    reason: String(payload.reason ?? ''),
  });
  if (!validated.value) {
    return NextResponse.json({ ok: false, errors: validated.errors }, { status: 400 });
  }

  try {
    await new LeaveService(db).create(tenantId, user.id, {
      type: validated.value.type,
      startDate: validated.value.startDate,
      endDate: validated.value.endDate,
      reason: validated.value.reason,
    });
  } catch (error) {
    if (error instanceof RuleError) {
      const field = fieldForRule(error.code);
      return NextResponse.json(
        { ok: false, errors: field ? { [field]: error.message } : {}, message: error.message },
        { status: 400 },
      );
    }
    throw error;
  }

  return NextResponse.json({ ok: true });
}
