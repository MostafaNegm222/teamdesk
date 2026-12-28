/**
 * The business rules for time off, with no database or framework in them.
 * Everything here is a pure function so the rules can be tested directly and
 * the service layer can stay a thin transaction around them.
 */

export type LeaveType = 'VACATION' | 'SICK';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type Role = 'OWNER' | 'ADMIN' | 'MEMBER';

export type RuleCode =
  | 'INVALID_WINDOW'
  | 'WINDOW_TOO_LONG'
  | 'NO_WORKING_DAYS'
  | 'OVERLAPS_EXISTING'
  | 'NOT_ALLOWED_TO_DECIDE'
  | 'CANNOT_DECIDE_OWN'
  | 'INSUFFICIENT_BALANCE'
  | 'NOTE_REQUIRED'
  | 'INVALID_TRANSITION';

export class RuleError extends Error {
  readonly code: RuleCode;
  constructor(code: RuleCode, message: string) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}

export const MAX_WINDOW_DAYS = 30;

/** A calendar day, at UTC midnight, so a date never shifts with the server's zone. */
export function day(value: string | Date): Date {
  const date = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : value;
  if (Number.isNaN(date.getTime())) throw new RuleError('INVALID_WINDOW', 'That is not a date.');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Inclusive of both ends, weekends skipped. */
export function workingDaysBetween(start: Date, end: Date): number {
  const from = day(start);
  const to = day(end);
  if (to < from) return 0;
  let days = 0;
  for (let cursor = from; cursor <= to; cursor = addDays(cursor, 1)) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Rejects a window that is backwards, longer than a month, or only a weekend. */
export function assertRequestWindow(start: Date, end: Date): number {
  const from = day(start);
  const to = day(end);
  if (to < from) throw new RuleError('INVALID_WINDOW', 'The last day cannot be before the first day.');
  const span = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  if (span > MAX_WINDOW_DAYS) {
    throw new RuleError('WINDOW_TOO_LONG', `A single request covers at most ${MAX_WINDOW_DAYS} calendar days.`);
  }
  const working = workingDaysBetween(from, to);
  if (working === 0) throw new RuleError('NO_WORKING_DAYS', 'That window has no working days in it.');
  return working;
}

/** Only owners and admins decide, and nobody decides their own request. */
export function assertCanDecide(role: Role, actorId: string, requesterId: string): void {
  if (actorId === requesterId) {
    throw new RuleError('CANNOT_DECIDE_OWN', 'You cannot decide your own request.');
  }
  if (role !== 'OWNER' && role !== 'ADMIN') {
    throw new RuleError('NOT_ALLOWED_TO_DECIDE', 'Only an owner or an admin can decide a request.');
  }
}

/**
 * Vacation draws on the yearly allowance; sick leave does not.
 * `approvedDays` is what the person already has approved this year, not
 * counting the request being decided.
 */
export function assertBalance(
  type: LeaveType,
  requestedDays: number,
  allowanceDays: number,
  approvedDays: number,
): void {
  if (type === 'SICK') return;
  const remaining = allowanceDays - approvedDays;
  if (requestedDays > remaining) {
    throw new RuleError(
      'INSUFFICIENT_BALANCE',
      `That needs ${requestedDays} day(s) but only ${remaining} of ${allowanceDays} are left this year.`,
    );
  }
}

export function remainingDays(allowanceDays: number, approvedDays: number): number {
  return Math.max(0, allowanceDays - approvedDays);
}

const TRANSITIONS: Record<LeaveStatus, LeaveStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

export function assertTransition(from: LeaveStatus, to: LeaveStatus): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new RuleError('INVALID_TRANSITION', `A ${from.toLowerCase()} request cannot become ${to.toLowerCase()}.`);
  }
}

export function assertRejectionNote(note: string | null | undefined): string {
  const trimmed = (note ?? '').trim();
  if (trimmed.length < 3) throw new RuleError('NOTE_REQUIRED', 'Say why the request is being rejected.');
  return trimmed;
}

/** Days already approved in a year, per person, for the balance check. */
export function sumApprovedDays(
  rows: { type: LeaveType; workingDays: number; startDate: Date; status: LeaveStatus }[],
  year: number,
): number {
  return rows
    .filter((row) => row.status === 'APPROVED' && row.type === 'VACATION' && row.startDate.getUTCFullYear() === year)
    .reduce((total, row) => total + row.workingDays, 0);
}
