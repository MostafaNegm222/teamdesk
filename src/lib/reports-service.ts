import type { PrismaClient } from '@prisma/client';
import { sumApprovedDays, type LeaveStatus, type LeaveType, type Role } from '../domain/leave';

/**
 * The three reports: leave balance and usage, salary over the last months, and
 * the full leave history. They only read; nothing here writes a row.
 */

const num = (value: unknown) => Number(value ?? 0);

export type LeaveBalanceRow = {
  userId: string;
  name: string;
  role: Role;
  allowance: number;
  vacationUsed: number;
  sickUsed: number;
  remaining: number;
  pendingRequests: number;
};

export type LeaveHistoryRow = {
  id: string;
  name: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  workingDays: number;
  status: LeaveStatus;
  decidedBy: string | null;
  decisionNote: string | null;
};

export type SalaryRow = {
  userId: string;
  name: string;
  gross: number;
  bonus: number;
  incomeTax: number;
  net: number;
  employerCost: number;
};

export type SalaryMonth = {
  month: string;
  currency: string;
  status: string;
  totals: { gross: number; bonus: number; incomeTax: number; net: number; employerCost: number };
  rows: SalaryRow[];
};

export class ReportsService {
  constructor(private db: PrismaClient) {}

  /** Leave balance and usage for a calendar year, one row per member. */
  async leaveBalances(tenantId: string, year: number, viewerId?: string): Promise<LeaveBalanceRow[]> {
    const tenant = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const memberships = await this.db.membership.findMany({
      where: { tenantId, ...(viewerId ? { userId: viewerId } : {}) },
      include: { user: true },
      orderBy: { user: { name: 'asc' } },
    });
    const requests = await this.db.leaveRequest.findMany({
      where: { tenantId },
      select: { userId: true, type: true, status: true, workingDays: true, startDate: true },
    });

    return memberships.map((membership) => {
      const mine = requests.filter((request) => request.userId === membership.userId);
      const inYear = mine.filter((request) => request.startDate.getUTCFullYear() === year);
      const vacationUsed = sumApprovedDays(inYear, year);
      const sickUsed = inYear
        .filter((request) => request.status === 'APPROVED' && request.type === 'SICK')
        .reduce((total, request) => total + request.workingDays, 0);
      return {
        userId: membership.userId,
        name: membership.user.name,
        role: membership.role as Role,
        allowance: tenant.annualLeaveDays,
        vacationUsed,
        sickUsed,
        remaining: Math.max(0, tenant.annualLeaveDays - vacationUsed),
        pendingRequests: inYear.filter((request) => request.status === 'PENDING').length,
      };
    });
  }

  /** Every request in the workspace, newest first, whoever decided it. */
  async leaveHistory(tenantId: string, limit = 200, viewerId?: string): Promise<LeaveHistoryRow[]> {
    const rows = await this.db.leaveRequest.findMany({
      where: { tenantId, ...(viewerId ? { userId: viewerId } : {}) },
      include: { user: { select: { name: true } }, decidedBy: { select: { name: true } } },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.user.name,
      type: row.type as LeaveType,
      startDate: row.startDate.toISOString().slice(0, 10),
      endDate: row.endDate.toISOString().slice(0, 10),
      workingDays: row.workingDays,
      status: row.status as LeaveStatus,
      decidedBy: row.decidedBy?.name ?? null,
      decisionNote: row.decisionNote ?? null,
    }));
  }

  /** Payroll months, newest first, with a total per month. */
  async salaryHistory(tenantId: string, months = 6, viewerId?: string): Promise<SalaryMonth[]> {
    const runs = await this.db.payrollRun.findMany({
      where: { tenantId },
      include: { lines: { include: { user: { select: { id: true, name: true } } } } },
      orderBy: { month: 'desc' },
      take: months,
    });

    return runs.map((run) => {
      const lines = viewerId ? run.lines.filter((line) => line.userId === viewerId) : run.lines;
      const rows = lines
        .map((line) => ({
          userId: line.userId,
          name: line.user.name,
          gross: num(line.gross),
          bonus: num(line.bonus),
          incomeTax: num(line.incomeTax),
          net: num(line.net),
          employerCost: num(line.employerCost),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const totals = rows.reduce(
        (sum, row) => ({
          gross: sum.gross + row.gross,
          bonus: sum.bonus + row.bonus,
          incomeTax: sum.incomeTax + row.incomeTax,
          net: sum.net + row.net,
          employerCost: sum.employerCost + row.employerCost,
        }),
        { gross: 0, bonus: 0, incomeTax: 0, net: 0, employerCost: 0 },
      );

      return { month: run.month, currency: run.currency, status: run.status, totals, rows };
    });
  }
}
