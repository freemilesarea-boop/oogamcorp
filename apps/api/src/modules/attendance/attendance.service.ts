import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, type AttendanceRecord } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { AuditService } from '../../common/audit/audit.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  LEAVE_TYPE_LABELS, WEEKLY_LIMIT_MINUTES, addDays, addMonths, dateOnly, dayMetrics, eachDate, isOfficeIp, isYmd, kstDate, normalizePolicy,
  weekStart, ymd, type AttendancePolicy, type DayMetrics, type LeaveTypeKey,
} from './attendance-rules';
import { AttendanceCloseService } from './attendance-close.service';
import { AttendanceScope, POLICY_KEY } from './attendance-scope.service';
import type { CreateCorrectionDto, DecideDto, StatusQueryDto, UpdatePolicyDto } from './attendance.dto';

type Rec = Pick<AttendanceRecord, 'workDate' | 'clockInAt' | 'clockOutAt' | 'clockInOffice' | 'clockOutOffice' | 'adjusted' | 'note'>;

export interface DayRow {
  date: string;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  clockInOffice: boolean;
  clockOutOffice: boolean;
  adjusted: boolean;
  note: string | null;
  leave: { type: LeaveTypeKey; label: string } | null;
  metrics: DayMetrics;
}

export interface MonthSummary {
  workMinutes: number;
  overtimeMinutes: number;
  /** 야간(22~06시) 근로 분 */
  nightMinutes: number;
  /** 휴일(주말·휴무일) 근로 분 */
  holidayMinutes: number;
  workDays: number;
  attendedDays: number;
  lateCount: number;
  shortCount: number;
  missingOutCount: number;
  absentCount: number;
  leaveDays: number;
  weeks: { weekStart: string; workMinutes: number; over52: boolean }[];
}

const LINK = '/admin/attendance';

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AttendanceScope,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly closes: AttendanceCloseService,
  ) {}

  // ───────────── 정책 ─────────────

  getPolicy(auth: AuthContext) {
    return this.scope.policy(auth.organizationId);
  }

  async updatePolicy(auth: AuthContext, dto: UpdatePolicyDto) {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('근무 정책을 바꿀 권한이 없습니다.');
    const cur = await this.scope.policy(auth.organizationId);
    const bad = (dto.officeIps ?? []).filter((x) => !normalizePolicy({ officeIps: [x] }).officeIps.length);
    if (bad.length) throw new BadRequestException(`사무실 IP 형식이 올바르지 않습니다: ${bad.join(', ')}`);
    if ((dto.holidays ?? []).some((d) => !isYmd(d))) throw new BadRequestException('휴무일 날짜가 올바르지 않습니다.');
    const next = normalizePolicy({ ...cur, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) });
    await this.prisma.systemSetting.upsert({
      where: { organizationId_key: { organizationId: auth.organizationId, key: POLICY_KEY } },
      create: { organizationId: auth.organizationId, key: POLICY_KEY, value: next as unknown as Prisma.InputJsonValue, updatedById: auth.userId },
      update: { value: next as unknown as Prisma.InputJsonValue, updatedById: auth.userId },
    });
    await this.audit.forUser(auth, 'attendance.policy_updated', { metadata: { fields: Object.keys(dto) } });
    return next;
  }

  // ───────────── 출퇴근 ─────────────

  async today(auth: AuthContext) {
    const policy = await this.scope.policy(auth.organizationId);
    const today = kstDate(new Date());
    const [rec, open, leave] = await Promise.all([
      this.prisma.attendanceRecord.findUnique({ where: { userId_workDate: { userId: auth.userId, workDate: dateOnly(today) } } }),
      this.openFromYesterday(auth.userId, today),
      this.leaveOn(auth.userId, today),
    ]);
    return {
      date: today,
      record: rec ? this.presentRec(rec) : null,
      /** 어제 출근하고 아직 퇴근을 안 찍은 기록 (자정 넘긴 근무) */
      openYesterday: open ? this.presentRec(open) : null,
      leave: leave ? { type: leave, label: LEAVE_TYPE_LABELS[leave] } : null,
      metrics: dayMetrics({ date: today, clockInAt: rec?.clockInAt ?? null, clockOutAt: rec?.clockOutAt ?? null, leave }, policy, today),
      policy: { earliestStart: policy.earliestStart, latestStart: policy.latestStart, dailyMinutes: policy.dailyMinutes, breakMinutes: policy.breakMinutes, officeIpsSet: policy.officeIps.length > 0 },
    };
  }

  async clockIn(auth: AuthContext, ip: string, note?: string) {
    const policy = await this.scope.policy(auth.organizationId);
    const now = new Date();
    const date = kstDate(now);
    const office = isOfficeIp(ip, policy.officeIps);
    try {
      const existing = await this.prisma.attendanceRecord.findUnique({ where: { userId_workDate: { userId: auth.userId, workDate: dateOnly(date) } } });
      if (existing?.clockInAt) throw new ConflictException(`오늘은 이미 ${this.hm(existing.clockInAt)}에 출근했습니다.`);
      if (existing) {
        await this.prisma.attendanceRecord.update({ where: { id: existing.id }, data: { clockInAt: now, clockInIp: ip.slice(0, 64), clockInOffice: office, note: note ?? existing.note } });
      } else {
        await this.prisma.attendanceRecord.create({
          data: { organizationId: auth.organizationId, userId: auth.userId, workDate: dateOnly(date), clockInAt: now, clockInIp: ip.slice(0, 64), clockInOffice: office, note: note || null },
        });
      }
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('오늘은 이미 출근했습니다.');
      throw e;
    }
    return this.today(auth);
  }

  async clockOut(auth: AuthContext, ip: string, note?: string) {
    const policy = await this.scope.policy(auth.organizationId);
    const now = new Date();
    const date = kstDate(now);
    const office = isOfficeIp(ip, policy.officeIps);
    let rec = await this.prisma.attendanceRecord.findUnique({ where: { userId_workDate: { userId: auth.userId, workDate: dateOnly(date) } } });
    if (!rec?.clockInAt) {
      // 자정을 넘겨 일한 경우: 어제 기록을 닫는다
      const open = await this.openFromYesterday(auth.userId, date);
      if (!open) throw new BadRequestException('오늘 출근 기록이 없습니다. 출근을 빠뜨렸다면 ‘수정 요청’을 보내 주세요.');
      rec = open;
    }
    await this.prisma.attendanceRecord.update({
      where: { id: rec.id },
      data: { clockOutAt: now, clockOutIp: ip.slice(0, 64), clockOutOffice: office, ...(note ? { note } : {}) },
    });
    return this.today(auth);
  }

  /** 어제 출근 후 퇴근을 안 찍었고, 출근한 지 20시간이 안 된 기록 */
  private async openFromYesterday(userId: string, today: string) {
    const rec = await this.prisma.attendanceRecord.findUnique({ where: { userId_workDate: { userId, workDate: dateOnly(addDays(today, -1)) } } });
    if (!rec?.clockInAt || rec.clockOutAt) return null;
    return Date.now() - rec.clockInAt.getTime() < 20 * 3600_000 ? rec : null;
  }

  // ───────────── 월별 기록 ─────────────

  async month(auth: AuthContext, month: string, userId = auth.userId) {
    await this.scope.assertCanView(auth, userId);
    const policy = await this.scope.policy(auth.organizationId);
    const [{ days, summary }, close] = await Promise.all([this.monthFor(auth.organizationId, userId, month, policy), this.closes.status(auth.organizationId, month)]);
    if (userId !== auth.userId) await this.audit.forUser(auth, 'attendance.viewed', { entityType: 'user', entityId: userId, metadata: { month } });
    return { month, userId, days, summary, close };
  }

  /** 팀(볼 수 있는 직원) 한 달 요약 */
  async teamMonth(auth: AuthContext, month: string) {
    const members = await this.scope.members(auth, { includeSelf: true, includeResigned: false });
    const policy = await this.scope.policy(auth.organizationId);
    const rows = [];
    for (const m of members) {
      const { summary } = await this.monthFor(auth.organizationId, m.userId, month, policy);
      rows.push({ member: m, summary });
    }
    return { month, rows, close: await this.closes.status(auth.organizationId, month) };
  }

  /** 오늘(또는 지정일) 현황: 누가 출근했고 누가 휴가인지 */
  async board(auth: AuthContext, date = kstDate(new Date())) {
    const members = await this.scope.members(auth, { includeSelf: true });
    const ids = members.map((m) => m.userId);
    const policy = await this.scope.policy(auth.organizationId);
    const today = kstDate(new Date());
    const [recs, leaves] = await Promise.all([
      this.prisma.attendanceRecord.findMany({ where: { userId: { in: ids }, workDate: dateOnly(date) } }),
      this.leavesIn(ids, date, date),
    ]);
    const byUser = new Map(recs.map((r) => [r.userId, r]));
    const rows = members.map((m) => {
      const r = byUser.get(m.userId);
      const leave = leaves.get(`${m.userId}:${date}`) ?? null;
      const metrics = dayMetrics({ date, clockInAt: r?.clockInAt ?? null, clockOutAt: r?.clockOutAt ?? null, leave }, policy, today);
      const status = leave && !['HALF_AM', 'HALF_PM'].includes(leave) ? 'LEAVE' : r?.clockOutAt ? 'OUT' : r?.clockInAt ? 'IN' : metrics.workday ? 'NOT_IN' : 'OFF';
      return { member: m, status, record: r ? this.presentRec(r) : null, leave: leave ? { type: leave, label: LEAVE_TYPE_LABELS[leave] } : null, metrics };
    });
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    return { date, workday: rows[0]?.metrics.workday ?? true, counts: { in: count('IN'), out: count('OUT'), leave: count('LEAVE'), notIn: count('NOT_IN') }, rows };
  }

  async monthFor(organizationId: string, userId: string, month: string, policy: AttendancePolicy): Promise<{ days: DayRow[]; summary: MonthSummary }> {
    const from = `${month}-01`;
    const to = addDays(addMonths(from, 1), -1);
    const today = kstDate(new Date());
    const [recs, leaves, member] = await Promise.all([
      this.prisma.attendanceRecord.findMany({ where: { organizationId, userId, workDate: { gte: dateOnly(from), lte: dateOnly(to) } } }),
      this.leavesIn([userId], from, to),
      this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: { hireDate: true } }),
    ]);
    const hire = member?.hireDate ? ymd(member.hireDate) : null;
    const byDate = new Map(recs.map((r) => [ymd(r.workDate), r]));
    const days: DayRow[] = eachDate(from, to).map((date) => {
      const r = byDate.get(date);
      const leave = leaves.get(`${userId}:${date}`) ?? null;
      const metrics = dayMetrics({ date, clockInAt: r?.clockInAt ?? null, clockOutAt: r?.clockOutAt ?? null, leave }, policy, today);
      // 입사 전 날짜는 결근으로 세지 않는다
      if (hire && date < hire) metrics.absent = false;
      return {
        date,
        clockInAt: r?.clockInAt ?? null,
        clockOutAt: r?.clockOutAt ?? null,
        clockInOffice: r?.clockInOffice ?? false,
        clockOutOffice: r?.clockOutOffice ?? false,
        adjusted: r?.adjusted ?? false,
        note: r?.note ?? null,
        leave: leave ? { type: leave, label: LEAVE_TYPE_LABELS[leave] } : null,
        metrics,
      };
    });
    const weeks = new Map<string, number>();
    for (const d of days) weeks.set(weekStart(d.date), (weeks.get(weekStart(d.date)) ?? 0) + d.metrics.workMinutes);
    const sum = (f: (d: DayRow) => number) => days.reduce((a, d) => a + f(d), 0);
    const summary: MonthSummary = {
      workMinutes: sum((d) => d.metrics.workMinutes),
      overtimeMinutes: sum((d) => d.metrics.overtimeMinutes),
      nightMinutes: sum((d) => d.metrics.nightMinutes),
      holidayMinutes: sum((d) => d.metrics.holidayMinutes),
      workDays: sum((d) => (d.metrics.workday ? 1 : 0)),
      attendedDays: sum((d) => (d.clockInAt ? 1 : 0)),
      lateCount: sum((d) => (d.metrics.late ? 1 : 0)),
      shortCount: sum((d) => (d.metrics.short ? 1 : 0)),
      missingOutCount: sum((d) => (d.metrics.missingOut ? 1 : 0)),
      absentCount: sum((d) => (d.metrics.absent ? 1 : 0)),
      leaveDays: sum((d) => (d.leave && d.metrics.workday ? (['HALF_AM', 'HALF_PM'].includes(d.leave.type) ? 0.5 : 1) : 0)),
      weeks: [...weeks.entries()].map(([w, m]) => ({ weekStart: w, workMinutes: m, over52: m > WEEKLY_LIMIT_MINUTES })),
    };
    return { days, summary };
  }

  /** 승인된 휴가: `${userId}:${date}` → 종류 */
  async leavesIn(userIds: string[], from: string, to: string): Promise<Map<string, LeaveTypeKey>> {
    const out = new Map<string, LeaveTypeKey>();
    if (!userIds.length) return out;
    const rows = await this.prisma.leaveRequest.findMany({
      where: { userId: { in: userIds }, status: 'APPROVED', startDate: { lte: dateOnly(to) }, endDate: { gte: dateOnly(from) } },
      select: { userId: true, type: true, startDate: true, endDate: true },
    });
    for (const r of rows) {
      const s = ymd(r.startDate) < from ? from : ymd(r.startDate);
      const e = ymd(r.endDate) > to ? to : ymd(r.endDate);
      for (const d of eachDate(s, e)) {
        const k = `${r.userId}:${d}`;
        const cur = out.get(k);
        // 같은 날 오전·오후 반차가 모두 있으면 종일 휴가로 본다
        if (cur && cur !== r.type && ['HALF_AM', 'HALF_PM'].includes(cur) && ['HALF_AM', 'HALF_PM'].includes(r.type)) out.set(k, 'ANNUAL');
        else if (!cur || ['HALF_AM', 'HALF_PM'].includes(cur)) out.set(k, r.type as LeaveTypeKey);
      }
    }
    return out;
  }

  private async leaveOn(userId: string, date: string): Promise<LeaveTypeKey | null> {
    return (await this.leavesIn([userId], date, date)).get(`${userId}:${date}`) ?? null;
  }

  // ───────────── CSV 내보내기 ─────────────

  async exportCsv(auth: AuthContext, month: string): Promise<string> {
    const s = await this.scope.scope(auth);
    if (s !== 'all' && s.size === 0) throw new ForbiddenException('내보낼 수 있는 직원이 없습니다.');
    const members = await this.scope.members(auth, { includeSelf: true, includeResigned: true });
    const policy = await this.scope.policy(auth.organizationId);
    const lines = [['이름', '이메일', '부서', '날짜', '요일', '출근', '퇴근', '근무(분)', '연장(분)', '야간(분)', '휴일(분)', '휴가', '지각', '근무부족', '퇴근미기록', '결근', '사무실 출근', '수정됨', '메모']];
    const W = ['일', '월', '화', '수', '목', '금', '토'];
    for (const m of members) {
      const { days } = await this.monthFor(auth.organizationId, m.userId, month, policy);
      for (const d of days) {
        lines.push([
          m.name, m.email, m.department ?? '', d.date, W[dateOnly(d.date).getUTCDay()],
          d.clockInAt ? this.hm(d.clockInAt, d.date) : '', d.clockOutAt ? this.hm(d.clockOutAt, d.date) : '',
          String(d.metrics.workMinutes), String(d.metrics.overtimeMinutes), String(d.metrics.nightMinutes), String(d.metrics.holidayMinutes), d.leave?.label ?? '',
          d.metrics.late ? 'Y' : '', d.metrics.short ? 'Y' : '', d.metrics.missingOut ? 'Y' : '', d.metrics.absent ? 'Y' : '',
          d.clockInAt ? (d.clockInOffice ? 'Y' : 'N') : '', d.adjusted ? 'Y' : '', d.note ?? '',
        ]);
      }
    }
    await this.audit.forUser(auth, 'attendance.exported', { metadata: { month, members: members.length } });
    return '﻿' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // ───────────── 수정 요청 ─────────────

  async createCorrection(auth: AuthContext, dto: CreateCorrectionDto) {
    const today = kstDate(new Date());
    if (!isYmd(dto.workDate) || dto.workDate > today) throw new BadRequestException('오늘 이후 날짜는 수정 요청할 수 없습니다.');
    if (!dto.clockInAt && !dto.clockOutAt) throw new BadRequestException('출근 또는 퇴근 시각 중 하나는 입력해 주세요.');
    await this.closes.assertOpen(auth.organizationId, dto.workDate, '수정 요청을 할');
    const inAt = dto.clockInAt ? new Date(dto.clockInAt) : null;
    const outAt = dto.clockOutAt ? new Date(dto.clockOutAt) : null;
    const dayStart = new Date(`${dto.workDate}T00:00:00+09:00`).getTime();
    const within = (d: Date | null) => !d || (d.getTime() >= dayStart && d.getTime() < dayStart + 2 * 86400_000);
    if (!within(inAt) || !within(outAt)) throw new BadRequestException('시각은 그 근무일(다음 날 새벽 포함) 안이어야 합니다.');
    if (inAt && kstDate(inAt) !== dto.workDate) throw new BadRequestException('출근 시각은 그 근무일 날짜여야 합니다.');
    if (outAt && outAt.getTime() > Date.now()) throw new BadRequestException('아직 오지 않은 시각은 입력할 수 없습니다.');
    const rec = await this.prisma.attendanceRecord.findUnique({ where: { userId_workDate: { userId: auth.userId, workDate: dateOnly(dto.workDate) } } });
    const effIn = inAt ?? rec?.clockInAt ?? null;
    const effOut = outAt ?? rec?.clockOutAt ?? null;
    if (!effIn && effOut) throw new BadRequestException('출근 기록이 없어 퇴근만 고칠 수 없습니다. 출근 시각도 함께 입력해 주세요.');
    if (effIn && effOut && effOut <= effIn) throw new BadRequestException('퇴근 시각은 출근 시각 이후여야 합니다.');
    const dup = await this.prisma.attendanceCorrection.findFirst({ where: { userId: auth.userId, workDate: dateOnly(dto.workDate), status: 'PENDING' }, select: { id: true } });
    if (dup) throw new ConflictException('이 날짜에 처리 대기 중인 수정 요청이 이미 있습니다.');
    const row = await this.prisma.attendanceCorrection.create({
      data: { organizationId: auth.organizationId, userId: auth.userId, workDate: dateOnly(dto.workDate), clockInAt: inAt, clockOutAt: outAt, reason: dto.reason.trim() },
    });
    const approvers = await this.scope.approversFor(auth.organizationId, auth.userId);
    await this.notify.send({
      organizationId: auth.organizationId, userIds: approvers, type: NotificationType.APPROVAL_REQUESTED, actorId: auth.userId,
      title: `출퇴근 수정 요청: ${auth.name} (${dto.workDate})`, body: dto.reason.slice(0, 200), link: `${LINK}?tab=approvals`,
    });
    return this.presentCorrection(row, null);
  }

  async listCorrections(auth: AuthContext, q: StatusQueryDto & { mine?: boolean }) {
    const approvals = q.view === 'approvals';
    const status = approvals ? 'PENDING' : q.status && q.status !== 'all' ? (q.status as 'PENDING') : undefined;
    let userFilter: Prisma.AttendanceCorrectionWhereInput = { userId: auth.userId };
    if (!q.mine) {
      const s = await this.scope.scope(auth);
      if (q.userId) {
        await this.scope.assertCanView(auth, q.userId);
        userFilter = { userId: q.userId };
      } else userFilter = s === 'all' ? {} : { userId: { in: [...s] } };
    }
    const rows = await this.prisma.attendanceCorrection.findMany({
      where: { organizationId: auth.organizationId, ...userFilter, ...(status ? { status } : {}) },
      include: { user: { select: { name: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const out = [];
    for (const r of rows) {
      const canDecide = q.mine ? false : await this.scope.canDecide(auth, r.userId);
      if (approvals && !canDecide) continue;
      out.push({ ...this.presentCorrection(r, r.user.name), canDecide });
    }
    return out;
  }

  async decideCorrection(auth: AuthContext, id: string, dto: DecideDto) {
    const c = await this.prisma.attendanceCorrection.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!c) throw new NotFoundException('수정 요청을 찾을 수 없습니다.');
    if (!(await this.scope.canDecide(auth, c.userId))) throw new ForbiddenException('이 요청을 처리할 권한이 없습니다.');
    if (c.status !== 'PENDING') throw new ConflictException('이미 처리된 요청입니다.');
    const approve = dto.decision === 'APPROVE';
    // 마감된 달은 승인할 수 없다 (반려는 허용 — 대기 건 정리용)
    if (approve) await this.closes.assertOpen(auth.organizationId, ymd(c.workDate), '수정 요청을 승인할');
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.attendanceCorrection.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: dto.note ?? null },
      });
      if (claimed.count !== 1) throw new ConflictException('이미 처리된 요청입니다.');
      if (!approve) return;
      const rec = await tx.attendanceRecord.findUnique({ where: { userId_workDate: { userId: c.userId, workDate: c.workDate } } });
      const before = rec ? { clockInAt: rec.clockInAt, clockOutAt: rec.clockOutAt } : null;
      const inAt = c.clockInAt ?? rec?.clockInAt ?? null;
      const outAt = c.clockOutAt ?? rec?.clockOutAt ?? null;
      if (inAt && outAt && outAt <= inAt) throw new BadRequestException('고친 뒤 퇴근 시각이 출근 시각보다 빠릅니다. 반려 후 다시 요청하게 해 주세요.');
      if (rec) {
        await tx.attendanceRecord.update({ where: { id: rec.id }, data: { clockInAt: inAt, clockOutAt: outAt, adjusted: true } });
      } else {
        await tx.attendanceRecord.create({ data: { organizationId: c.organizationId, userId: c.userId, workDate: c.workDate, clockInAt: inAt, clockOutAt: outAt, adjusted: true } });
      }
      await tx.attendanceCorrection.update({ where: { id }, data: { before: (before ?? Prisma.JsonNull) as Prisma.InputJsonValue } });
    });
    await this.audit.forUser(auth, approve ? 'attendance.correction_approved' : 'attendance.correction_rejected', { entityType: 'user', entityId: c.userId, metadata: { workDate: ymd(c.workDate) } });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: [c.userId], type: NotificationType.APPROVAL_COMPLETED, actorId: auth.userId,
      title: `출퇴근 수정 요청 ${approve ? '승인' : '반려'} (${ymd(c.workDate)})`, body: dto.note, link: LINK,
    });
    return { ok: true };
  }

  async cancelCorrection(auth: AuthContext, id: string) {
    const r = await this.prisma.attendanceCorrection.updateMany({ where: { id, userId: auth.userId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (r.count !== 1) throw new NotFoundException('취소할 수 있는 요청이 없습니다.');
    return { ok: true };
  }

  // ───────────── 표시 ─────────────

  private presentRec(r: Rec) {
    return {
      workDate: ymd(r.workDate),
      clockInAt: r.clockInAt,
      clockOutAt: r.clockOutAt,
      clockInOffice: r.clockInOffice,
      clockOutOffice: r.clockOutOffice,
      adjusted: r.adjusted,
      note: r.note,
    };
  }

  private presentCorrection(r: { id: string; userId: string; workDate: Date; clockInAt: Date | null; clockOutAt: Date | null; reason: string; status: string; before: Prisma.JsonValue; decidedAt: Date | null; decisionNote: string | null; createdAt: Date }, name: string | null) {
    return {
      id: r.id, userId: r.userId, userName: name, workDate: ymd(r.workDate), clockInAt: r.clockInAt, clockOutAt: r.clockOutAt,
      reason: r.reason, status: r.status, before: r.before, decidedAt: r.decidedAt, decisionNote: r.decisionNote, createdAt: r.createdAt,
    };
  }

  /** 한국 시:분 (근무일 다음 날이면 '+1') */
  private hm(d: Date, workDate?: string): string {
    const k = new Date(d.getTime() + 9 * 3600_000).toISOString();
    return `${k.slice(11, 16)}${workDate && k.slice(0, 10) !== workDate ? '(+1)' : ''}`;
  }
}

function csvCell(v: string): string {
  // 수식 주입 방지: = + - @ 로 시작하면 앞에 작은따옴표
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
