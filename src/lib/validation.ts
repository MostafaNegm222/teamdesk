/**
 * Field-level validation for the request form. The same function runs in the
 * browser (before submit) and on the server (route handler), so the two cannot
 * drift apart. Messages are written to sit next to the field they belong to.
 */
import { RuleError, assertRequestWindow, day, workingDaysBetween } from '../domain/leave';

export type FieldName = 'type' | 'startDate' | 'endDate' | 'reason';
export type FieldErrors = Partial<Record<FieldName, string>>;

export interface RequestFormValues {
  type: string;
  startDate: string;
  endDate: string;
  reason: string;
}

export const MAX_NOTE_LENGTH = 200;
export const MAX_RANGE_DAYS = 30;

export interface ValidatedRequest {
  type: 'VACATION' | 'SICK';
  startDate: Date;
  endDate: Date;
  workingDays: number;
  reason: string | null;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Today at UTC midnight, so "in the past" means the same thing everywhere. */
export function today(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function validateRequestForm(values: RequestFormValues, now = new Date()): { errors: FieldErrors; value?: ValidatedRequest } {
  const errors: FieldErrors = {};
  const type = values.type === 'SICK' ? 'SICK' : values.type === 'VACATION' ? 'VACATION' : null;
  if (!type) errors.type = 'Choose vacation or sick leave.';

  const startRaw = values.startDate?.trim() ?? '';
  const endRaw = values.endDate?.trim() ?? '';
  let start: Date | null = null;
  let end: Date | null = null;

  if (!startRaw) errors.startDate = 'Pick the first day.';
  else if (!DATE_PATTERN.test(startRaw)) errors.startDate = 'Use a date like 2027-03-08.';
  else {
    start = day(startRaw);
    if (Number.isNaN(start.getTime())) errors.startDate = 'That date does not exist.';
    else if (start < today(now)) errors.startDate = 'That day has already passed.';
  }

  if (!endRaw) errors.endDate = 'Pick the last day.';
  else if (!DATE_PATTERN.test(endRaw)) errors.endDate = 'Use a date like 2027-03-10.';
  else {
    end = day(endRaw);
    if (Number.isNaN(end.getTime())) errors.endDate = 'That date does not exist.';
  }

  if (start && end && !errors.startDate && !errors.endDate) {
    if (end < start) {
      errors.endDate = 'The last day cannot be before the first day.';
    } else {
      const span = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
      if (span > MAX_RANGE_DAYS) {
        errors.endDate = `A single request covers at most ${MAX_RANGE_DAYS} days.`;
      } else if (workingDaysBetween(start, end) === 0) {
        errors.startDate = 'That range has no working days in it.';
      }
    }
  }

  const reason = values.reason?.trim() ?? '';
  if (reason.length > MAX_NOTE_LENGTH) {
    errors.reason = `Keep the note under ${MAX_NOTE_LENGTH} characters.`;
  }

  if (Object.keys(errors).length > 0 || !type || !start || !end) return { errors };

  try {
    const workingDays = assertRequestWindow(start, end);
    return { errors, value: { type, startDate: start, endDate: end, workingDays, reason: reason || null } };
  } catch (error) {
    if (error instanceof RuleError) {
      return { errors: { startDate: error.message } };
    }
    throw error;
  }
}

/** Turns a domain rule error into the field it belongs to, so the page can show it in place. */
export function fieldForRule(code: string): FieldName | null {
  switch (code) {
    case 'INVALID_WINDOW':
    case 'WINDOW_TOO_LONG':
    case 'NO_WORKING_DAYS':
      return 'startDate';
    case 'OVERLAPS_EXISTING':
      return 'startDate';
    case 'INSUFFICIENT_BALANCE':
      return 'endDate';
    default:
      return null;
  }
}
