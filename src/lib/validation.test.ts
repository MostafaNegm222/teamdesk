import { describe, expect, it } from 'vitest';
import { MAX_NOTE_LENGTH, validateRequestForm } from './validation';

const now = new Date('2026-12-28T12:00:00.000Z');

const valid = { type: 'VACATION', startDate: '2027-03-08', endDate: '2027-03-10', reason: 'Spring break' };

describe('validateRequestForm', () => {
  it('accepts a sensible request and reports its working days', () => {
    const result = validateRequestForm(valid, now);
    expect(result.errors).toEqual({});
    expect(result.value?.workingDays).toBe(3);
    expect(result.value?.reason).toBe('Spring break');
  });

  it('turns an empty note into null', () => {
    const result = validateRequestForm({ ...valid, reason: '   ' }, now);
    expect(result.value?.reason).toBeNull();
  });

  it('requires both dates', () => {
    expect(validateRequestForm({ ...valid, startDate: '' }, now).errors.startDate).toMatch(/Pick the first day/);
    expect(validateRequestForm({ ...valid, endDate: '' }, now).errors.endDate).toMatch(/Pick the last day/);
  });

  it('rejects a malformed date', () => {
    expect(validateRequestForm({ ...valid, startDate: '08/03/2027' }, now).errors.startDate).toMatch(/like 2027-03-08/);
  });

  it('rejects a date in the past', () => {
    expect(validateRequestForm({ ...valid, startDate: '2026-01-05', endDate: '2026-01-06' }, now).errors.startDate).toMatch(
      /already passed/,
    );
  });

  it('accepts today', () => {
    const result = validateRequestForm({ ...valid, startDate: '2026-12-28', endDate: '2026-12-29' }, now);
    expect(result.errors).toEqual({});
  });

  it('rejects a last day before the first day', () => {
    expect(validateRequestForm({ ...valid, startDate: '2027-03-10', endDate: '2027-03-08' }, now).errors.endDate).toMatch(
      /cannot be before/,
    );
  });

  it('rejects a range longer than 30 days', () => {
    expect(validateRequestForm({ ...valid, startDate: '2027-03-01', endDate: '2027-04-15' }, now).errors.endDate).toMatch(
      /at most 30 days/,
    );
  });

  it('rejects a weekend-only range', () => {
    expect(validateRequestForm({ ...valid, startDate: '2027-03-06', endDate: '2027-03-07' }, now).errors.startDate).toMatch(
      /no working days/,
    );
  });

  it('rejects a note that is too long', () => {
    const result = validateRequestForm({ ...valid, reason: 'x'.repeat(MAX_NOTE_LENGTH + 1) }, now);
    expect(result.errors.reason).toMatch(/under 200 characters/);
  });

  it('rejects an unknown leave type', () => {
    expect(validateRequestForm({ ...valid, type: 'HOLIDAY' }, now).errors.type).toMatch(/vacation or sick/);
  });

  it('reports several problems at once', () => {
    const result = validateRequestForm({ type: '', startDate: '', endDate: '', reason: 'x'.repeat(300) }, now);
    expect(Object.keys(result.errors).sort()).toEqual(['endDate', 'reason', 'startDate', 'type']);
  });
});
