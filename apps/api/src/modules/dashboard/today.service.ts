import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AttendanceService } from '../attendance/attendance.service';
import { LEAVE_TYPE_LABELS, type LeaveTypeKey } from '../attendance/attendance-rules';
import { LeaveService } from '../attendance/leave.service';
import { expand } from '../calendar/recurrence';
import { eventVisibleWhere } from '../search/visibility';

const DAY = 86400_000;
const KST = 9 * 3600_000;

/** 한국 날짜 (UTC 자정으로 표현 — DATE 컬럼·종일 일정 기준) */
export function kstToday(now = new Date()): Date {
  const kst = new Date(now.getTime() + KST);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()));
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export interface TodayEvent {
  id: string;
  title: string;
  location: string | null;
  kind: string;
  allDay: boolean;
  startAt: Date;
  endAt: Date;
  /** 반복 일정의 회차 시작 시각 (단일 일정은 null) */
  occurrenceStart: Date | null;
  organizer: boolean;
}

export interface AttendanceInbox {
  leave: number;
  corrections: number;
  total: number;
  items: { kind: 'LEAVE' | 'CORRECTION'; id: string; userName: string | null; label: string; date: string; createdAt: Date }[];
}

export interface TodaySummaryCounts {
  overdue: number;
  dueToday: number;
  approvals: number;
  attendance: number;
  events: number;
}

/**
 * '오늘' 묶음: 오늘 일정·오늘 마감/지난 업무·내 차례 결재·근태 승인 대기·내 휴가 신청·오늘 출퇴근.
 * 대시보드와 아침 요약 알림(크론)이 함께 쓴다. 근태 모듈이 없는 배포에서도 실패하지 않는다.
 */
@Injectable()
export class TodayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private attendanceServices(): { leave: LeaveService; att: AttendanceService } | null {
    try {
      const leave = this.moduleRef.get(LeaveService, { strict: false });
      const att = this.moduleRef.get(AttendanceService, { strict: false });
      return leave && att ? { leave, att } : null;
    } catch {
      return null;
    }
  }

  /** 오늘(한국 날짜) 내가 만들었거나 참석하는(거절 제외) 일정 — 반복 일정은 회차로 펼친다 */
  async events(auth: AuthContext, now = new Date()): Promise<TodayEvent[]> {
    const day = kstToday(now);
    const dayStart = new Date(day.getTime() - KST); // 한국 자정
    const dayEnd = new Date(dayStart.getTime() + DAY);
    // 종일 일정은 UTC 날짜(00:00~23:59:59.999Z)로 저장되므로 조회 범위를 그만큼 넓힌다
    const from = dayStart;
    const to = new Date(day.getTime() + DAY);
    const scope: Prisma.CalendarEventWhereInput = {
      AND: [
        eventVisibleWhere(auth),
        { OR: [{ createdById: auth.userId }, { attendees: { some: { userId: auth.userId, response: { not: 'DECLINED' } } } }] },
      ],
    };
    const select = {
      id: true, title: true, location: true, kind: true, allDay: true, startAt: true, endAt: true,
      recurrence: true, exdates: true, createdById: true,
    } satisfies Prisma.CalendarEventSelect;
    const [singles, series] = await Promise.all([
      this.prisma.calendarEvent.findMany({ where: { AND: [scope, { recurrence: null, startAt: { lt: to }, endAt: { gte: from } }] }, select, take: 200 }),
      this.prisma.calendarEvent.findMany({ where: { AND: [scope, { recurrence: { not: null }, startAt: { lt: to } }] }, select, take: 300 }),
    ]);
    const isToday = (allDay: boolean, start: Date, end: Date) =>
      allDay ? start < to && end >= day : start < dayEnd && (end > dayStart || start >= dayStart);
    const out: TodayEvent[] = [];
    const push = (e: (typeof singles)[number], start: Date, end: Date, recurring: boolean) => {
      if (!isToday(e.allDay, start, end)) return;
      out.push({
        id: e.id, title: e.title, location: e.location, kind: e.kind, allDay: e.allDay, startAt: start, endAt: end,
        occurrenceStart: recurring ? start : null, organizer: e.createdById === auth.userId,
      });
    };
    for (const e of singles) push(e, e.startAt, e.endAt, false);
    for (const s of series) for (const occ of expand(s, from, to, 50)) push(s, occ.start, occ.end, true);
    // 종일 일정 먼저, 그다음 시작 시각 순
    out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startAt.getTime() - b.startAt.getTime() || a.title.localeCompare(b.title));
    return out.slice(0, 30);
  }

  /** 내게 배정된 미완료 업무 중 마감이 지났거나 오늘 마감인 것 */
  async dueTasks(auth: AuthContext, now = new Date()) {
    const today = kstToday(now);
    const tomorrow = new Date(today.getTime() + DAY);
    const base: Prisma.TaskWhereInput = {
      organizationId: auth.organizationId,
      deletedAt: null,
      status: { not: 'DONE' },
      assignees: { some: { userId: auth.userId } },
      OR: [{ projectId: null }, { project: { deletedAt: null } }],
    };
    const [overdueCount, dueTodayCount, items] = await Promise.all([
      this.prisma.task.count({ where: { ...base, dueDate: { lt: today } } }),
      this.prisma.task.count({ where: { ...base, dueDate: { gte: today, lt: tomorrow } } }),
      this.prisma.task.findMany({
        where: { ...base, dueDate: { lt: tomorrow } },
        select: { id: true, title: true, status: true, priority: true, dueDate: true, project: { select: { id: true, key: true, name: true } } },
        orderBy: [{ dueDate: 'asc' }, { priority: 'desc' }],
        take: 15,
      }),
    ]);
    const todayYmd = ymd(today);
    return {
      overdueCount,
      dueTodayCount,
      items: items.map((t) => ({ ...t, overdue: !!t.dueDate && ymd(t.dueDate) < todayYmd })),
    };
  }

  /** 내 차례 결재 (결재선의 현재 단계가 나인 것) */
  async approvals(auth: AuthContext) {
    const where: Prisma.ApprovalStepWhereInput = {
      approverId: auth.userId,
      status: 'PENDING',
      request: { organizationId: auth.organizationId, status: 'PENDING', deletedAt: null },
    };
    const [count, steps] = await Promise.all([
      this.prisma.approvalStep.count({ where }),
      this.prisma.approvalStep.findMany({
        where,
        orderBy: { request: { submittedAt: 'asc' } },
        take: 5,
        select: {
          id: true,
          order: true,
          request: { select: { id: true, number: true, title: true, type: true, submittedAt: true, requesterId: true } },
        },
      }),
    ]);
    const requesters = await this.prisma.user.findMany({ where: { id: { in: steps.map((s) => s.request.requesterId) } }, select: { id: true, name: true } });
    const r = new Map(requesters.map((u) => [u.id, u]));
    return { count, items: steps.map((s) => ({ stepId: s.id, order: s.order, ...s.request, requester: r.get(s.request.requesterId) ?? null })) };
  }

  /** 근태 승인 대기 (휴가 신청 + 출퇴근 정정 중 내가 결정할 수 있는 것). 근태 모듈·권한이 없으면 null */
  async attendanceInbox(auth: AuthContext): Promise<AttendanceInbox | null> {
    if (!auth.permissions.has('attendance.use')) return null;
    const svc = this.attendanceServices();
    if (!svc) return null;
    try {
      const [l, c] = await Promise.all([svc.leave.list(auth, 'approvals', {}), svc.att.listCorrections(auth, { view: 'approvals' })]);
      const items: AttendanceInbox['items'] = [
        ...l.map((r) => ({ kind: 'LEAVE' as const, id: r.id, userName: r.userName, label: r.typeLabel, date: r.startDate === r.endDate ? r.startDate : `${r.startDate} ~ ${r.endDate}`, createdAt: r.createdAt })),
        ...c.map((r) => ({ kind: 'CORRECTION' as const, id: r.id, userName: r.userName, label: '출퇴근 수정 요청', date: r.workDate, createdAt: r.createdAt })),
      ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return { leave: l.length, corrections: c.length, total: l.length + c.length, items: items.slice(0, 5) };
    } catch {
      return null;
    }
  }

  /** 내 휴가 신청: 대기 중 + 최근 3일 안에 결정된 것 */
  async myLeave(auth: AuthContext, now = new Date()) {
    if (!auth.permissions.has('attendance.use')) return null;
    try {
      const rows = await this.prisma.leaveRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          OR: [{ status: 'PENDING' }, { status: { in: ['APPROVED', 'REJECTED'] }, decidedAt: { gte: new Date(now.getTime() - 3 * DAY) } }],
        },
        orderBy: [{ status: 'asc' }, { startDate: 'asc' }],
        take: 5,
        select: { id: true, type: true, startDate: true, endDate: true, status: true, decidedAt: true },
      });
      return rows.map((r) => ({
        id: r.id, type: r.type, typeLabel: LEAVE_TYPE_LABELS[r.type as LeaveTypeKey] ?? r.type,
        startDate: ymd(r.startDate), endDate: ymd(r.endDate), status: r.status, decidedAt: r.decidedAt,
      }));
    } catch {
      return null;
    }
  }

  /** 오늘 내 출퇴근 (근태 모듈의 today 를 그대로 사용) */
  async clock(auth: AuthContext) {
    if (!auth.permissions.has('attendance.use')) return null;
    const svc = this.attendanceServices();
    if (!svc) return null;
    try {
      const t = await svc.att.today(auth);
      return {
        date: t.date,
        clockInAt: t.record?.clockInAt ?? null,
        clockOutAt: t.record?.clockOutAt ?? null,
        leave: t.leave?.label ?? null,
        openYesterday: t.openYesterday ? { workDate: t.openYesterday.workDate, clockInAt: t.openYesterday.clockInAt } : null,
      };
    } catch {
      return null;
    }
  }

  /** 받은 리포트: 열린 것 중 내 담당 / 미배정 건수 (reports.read 가 없으면 null) */
  async reports(auth: AuthContext): Promise<{ mine: number; unassigned: number } | null> {
    if (!auth.permissions.has('reports.read')) return null;
    const base: Prisma.InboundReportWhereInput = { organizationId: auth.organizationId, status: { in: ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS'] } };
    const [mine, unassigned] = await Promise.all([
      this.prisma.inboundReport.count({ where: { ...base, assigneeId: auth.userId } }),
      this.prisma.inboundReport.count({ where: { ...base, assigneeId: null } }),
    ]);
    return { mine, unassigned };
  }

  /** 대시보드 '오늘' 묶음 */
  async today(auth: AuthContext, pre: { approvals?: Awaited<ReturnType<TodayService['approvals']>>; attendance?: AttendanceInbox | null } = {}) {
    const can = (p: Parameters<typeof auth.permissions.has>[0]) => auth.permissions.has(p);
    const [events, tasks, approvals, attendance, myLeave, clock, reports] = await Promise.all([
      can('calendar.read') ? this.events(auth).catch(() => []) : Promise.resolve([]),
      this.dueTasks(auth),
      pre.approvals !== undefined ? pre.approvals : can('approvals.request') ? this.approvals(auth) : Promise.resolve({ count: 0, items: [] }),
      pre.attendance !== undefined ? pre.attendance : this.attendanceInbox(auth),
      this.myLeave(auth),
      this.clock(auth),
      this.reports(auth).catch(() => null),
    ]);
    return { date: ymd(kstToday()), events, tasks, approvals, attendance, myLeave, clock, reports };
  }

  /** 아침 요약용 건수 */
  async counts(auth: AuthContext): Promise<TodaySummaryCounts> {
    const can = (p: Parameters<typeof auth.permissions.has>[0]) => auth.permissions.has(p);
    const today = kstToday();
    const tomorrow = new Date(today.getTime() + DAY);
    const base: Prisma.TaskWhereInput = {
      organizationId: auth.organizationId,
      deletedAt: null,
      status: { not: 'DONE' },
      assignees: { some: { userId: auth.userId } },
      OR: [{ projectId: null }, { project: { deletedAt: null } }],
    };
    const [overdue, dueToday, approvals, attendance, events] = await Promise.all([
      this.prisma.task.count({ where: { ...base, dueDate: { lt: today } } }),
      this.prisma.task.count({ where: { ...base, dueDate: { gte: today, lt: tomorrow } } }),
      can('approvals.request')
        ? this.prisma.approvalStep.count({ where: { approverId: auth.userId, status: 'PENDING', request: { organizationId: auth.organizationId, status: 'PENDING', deletedAt: null } } })
        : Promise.resolve(0),
      this.attendanceInbox(auth).then((a) => a?.total ?? 0),
      can('calendar.read') ? this.events(auth).then((e) => e.length).catch(() => 0) : Promise.resolve(0),
    ]);
    return { overdue, dueToday, approvals, attendance, events };
  }
}
