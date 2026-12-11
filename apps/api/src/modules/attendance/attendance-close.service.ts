import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthContext } from '../../common/auth/auth.types';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstDate } from './attendance-rules';
import { AttendanceScope } from './attendance-scope.service';

export interface MonthCloseStatus {
  month: string;
  closed: boolean;
  closedAt: Date | null;
  closedBy: string | null;
  reopenedAt: Date | null;
  reopenedBy: string | null;
  reopenReason: string | null;
}

/**
 * 월말 근태 마감·잠금 (조직 단위).
 * - 마감된 달의 날짜는 출퇴근 정정 요청·승인을 막는다 (반려는 허용)
 * - 출근·퇴근 버튼은 막지 않는다 (마감은 지난 달만 가능)
 * - 마감 해제는 사유를 받고 감사 로그에 남긴다
 */
@Injectable()
export class AttendanceCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AttendanceScope,
    private readonly audit: AuditService,
  ) {}

  async status(organizationId: string, month: string): Promise<MonthCloseStatus> {
    const row = await this.prisma.attendanceMonthClose.findUnique({ where: { organizationId_month: { organizationId, month } } });
    if (!row) return { month, closed: false, closedAt: null, closedBy: null, reopenedAt: null, reopenedBy: null, reopenReason: null };
    const ids = [row.closedById, row.reopenedById].filter((x): x is string => !!x);
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      month,
      closed: row.closed,
      closedAt: row.closedAt,
      closedBy: names.get(row.closedById) ?? null,
      reopenedAt: row.reopenedAt,
      reopenedBy: row.reopenedById ? names.get(row.reopenedById) ?? null : null,
      reopenReason: row.reopenReason,
    };
  }

  async isClosed(organizationId: string, date: string): Promise<boolean> {
    const row = await this.prisma.attendanceMonthClose.findUnique({ where: { organizationId_month: { organizationId, month: date.slice(0, 7) } }, select: { closed: true } });
    return !!row?.closed;
  }

  /** 마감된 달이면 409 */
  async assertOpen(organizationId: string, date: string, what = '출퇴근 기록을 고칠'): Promise<void> {
    if (await this.isClosed(organizationId, date)) {
      const [y, m] = date.slice(0, 7).split('-');
      throw new ConflictException(`${y}년 ${Number(m)}월 근태가 마감되어 ${what} 수 없습니다. 근태 관리자에게 마감 해제를 요청해 주세요.`);
    }
  }

  async close(auth: AuthContext, month: string): Promise<MonthCloseStatus> {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('근태를 마감할 권한이 없습니다.');
    if (month >= kstDate(new Date()).slice(0, 7)) throw new BadRequestException('지난 달만 마감할 수 있습니다.');
    const now = new Date();
    const cur = await this.prisma.attendanceMonthClose.findUnique({ where: { organizationId_month: { organizationId: auth.organizationId, month } } });
    if (cur?.closed) throw new ConflictException('이미 마감된 달입니다.');
    await this.prisma.attendanceMonthClose.upsert({
      where: { organizationId_month: { organizationId: auth.organizationId, month } },
      create: { organizationId: auth.organizationId, month, closed: true, closedAt: now, closedById: auth.userId },
      update: { closed: true, closedAt: now, closedById: auth.userId },
    });
    const pending = await this.prisma.attendanceCorrection.count({
      where: { organizationId: auth.organizationId, status: 'PENDING', workDate: { gte: new Date(`${month}-01T00:00:00Z`), lt: nextMonthStart(month) } },
    });
    await this.audit.forUser(auth, 'attendance.month_closed', { entityType: 'attendance_month', entityId: month, metadata: { month, pendingCorrections: pending } });
    return this.status(auth.organizationId, month);
  }

  async reopen(auth: AuthContext, month: string, reason: string): Promise<MonthCloseStatus> {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('근태 마감을 해제할 권한이 없습니다.');
    const r = await this.prisma.attendanceMonthClose.updateMany({
      where: { organizationId: auth.organizationId, month, closed: true },
      data: { closed: false, reopenedAt: new Date(), reopenedById: auth.userId, reopenReason: reason.trim() },
    });
    if (r.count !== 1) throw new ConflictException('마감되지 않은 달입니다.');
    await this.audit.forUser(auth, 'attendance.month_reopened', { entityType: 'attendance_month', entityId: month, metadata: { month, reason: reason.trim() } });
    return this.status(auth.organizationId, month);
  }
}

export function nextMonthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1));
}
