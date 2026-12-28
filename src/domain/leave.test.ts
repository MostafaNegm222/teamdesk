import { describe, expect, it } from 'vitest';
import {
  RuleError,
  assertBalance,
  assertCanDecide,
  assertRejectionNote,
  assertRequestWindow,
  assertTransition,
  day,
  rangesOverlap,
  remainingDays,
  sumApprovedDays,
  workingDaysBetween,
} from './leave';

describe('workingDaysBetween', () => {
  it('counts weekdays and skips the weekend', () => {
    // Friday 2027-03-05 to Monday 2027-03-08: Friday and Monday only.
    expect(workingDaysBetween(day('2027-03-05'), day('2027-03-08'))).toBe(2);
    // A full Monday-to-Friday week.
    expect(workingDaysBetween(day('2027-03-01'), day('2027-03-05'))).toBe(5);
  });

  it('returns zero for a weekend and for a backwards window', () => {
    expect(workingDaysBetween(day('2027-03-06'), day('2027-03-07'))).toBe(0);
    expect(workingDaysBetween(day('2027-03-08'), day('2027-03-05'))).toBe(0);
  });

  it('ignores the time of day', () => {
    const late = new Date('2027-03-01T23:30:00.000Z');
    expect(workingDaysBetween(late, day('2027-03-02'))).toBe(2);
  });
});

describe('assertRequestWindow', () => {
  it('accepts a normal window and returns its working days', () => {
    expect(assertRequestWindow(day('2027-03-01'), day('2027-03-03'))).toBe(3);
  });

  it('refuses a backwards window', () => {
    expect(() => assertRequestWindow(day('2027-03-03'), day('2027-03-01'))).toThrow(RuleError);
  });

  it('refuses a window longer than 30 calendar days', () => {
    expect(() => assertRequestWindow(day('2027-03-01'), day('2027-04-15'))).toThrow(/at most 30/);
  });

  it('refuses a weekend-only window', () => {
    expect(() => assertRequestWindow(day('2027-03-06'), day('2027-03-07'))).toThrow(/no working days/);
  });
});

describe('rangesOverlap', () => {
  it('treats touching days as an overlap', () => {
    expect(rangesOverlap(day('2027-03-01'), day('2027-03-03'), day('2027-03-03'), day('2027-03-05'))).toBe(true);
  });

  it('separates a gap', () => {
    expect(rangesOverlap(day('2027-03-01'), day('2027-03-02'), day('2027-03-03'), day('2027-03-05'))).toBe(false);
  });
});

describe('assertCanDecide', () => {
  it('lets an admin or owner decide someone else’s request', () => {
    expect(() => assertCanDecide('ADMIN', 'a', 'b')).not.toThrow();
    expect(() => assertCanDecide('OWNER', 'a', 'b')).not.toThrow();
  });

  it('stops a member deciding anyone', () => {
    expect(() => assertCanDecide('MEMBER', 'a', 'b')).toThrow(/Only an owner or an admin/);
  });

  it('stops an admin deciding their own request', () => {
    expect(() => assertCanDecide('ADMIN', 'a', 'a')).toThrow(/your own request/);
  });
});

describe('assertBalance', () => {
  it('refuses vacation beyond what is left', () => {
    expect(() => assertBalance('VACATION', 5, 20, 18)).toThrow(/only 2 of 20 are left/);
  });

  it('allows vacation that exactly fits', () => {
    expect(() => assertBalance('VACATION', 2, 20, 18)).not.toThrow();
  });

  it('never checks sick leave against the allowance', () => {
    expect(() => assertBalance('SICK', 10, 20, 20)).not.toThrow();
  });

  it('reports the remaining days without going negative', () => {
    expect(remainingDays(20, 17)).toBe(3);
    expect(remainingDays(20, 25)).toBe(0);
  });
});

describe('transitions and notes', () => {
  it('allows pending to approved, rejected or cancelled', () => {
    expect(() => assertTransition('PENDING', 'APPROVED')).not.toThrow();
    expect(() => assertTransition('PENDING', 'REJECTED')).not.toThrow();
    expect(() => assertTransition('PENDING', 'CANCELLED')).not.toThrow();
  });

  it('allows an approved request to be cancelled', () => {
    expect(() => assertTransition('APPROVED', 'CANCELLED')).not.toThrow();
  });

  it('refuses to revive a rejected or cancelled request', () => {
    expect(() => assertTransition('REJECTED', 'APPROVED')).toThrow(/cannot become/);
    expect(() => assertTransition('CANCELLED', 'APPROVED')).toThrow(/cannot become/);
  });

  it('requires a real reason to reject', () => {
    expect(() => assertRejectionNote('  ')).toThrow(/why/);
    expect(() => assertRejectionNote('ab')).toThrow(/why/);
    expect(assertRejectionNote('  Team is short that week. ')).toBe('Team is short that week.');
  });
});

describe('sumApprovedDays', () => {
  const rows = [
    { type: 'VACATION' as const, workingDays: 3, startDate: day('2027-02-01'), status: 'APPROVED' as const },
    { type: 'VACATION' as const, workingDays: 2, startDate: day('2027-06-01'), status: 'APPROVED' as const },
    { type: 'VACATION' as const, workingDays: 4, startDate: day('2027-07-01'), status: 'PENDING' as const },
    { type: 'SICK' as const, workingDays: 1, startDate: day('2027-08-01'), status: 'APPROVED' as const },
    { type: 'VACATION' as const, workingDays: 5, startDate: day('2026-12-01'), status: 'APPROVED' as const },
  ];

  it('counts only approved vacation in the given year', () => {
    expect(sumApprovedDays(rows, 2027)).toBe(5);
    expect(sumApprovedDays(rows, 2026)).toBe(5);
  });
});
