import type { DashboardToday } from './types';

export type TodayItemKind = 'overdue' | 'event' | 'due' | 'approval' | 'attendance' | 'leave';

export interface TodayItem {
  key: string;
  kind: TodayItemKind;
  /** 왼쪽 시각 칸 (예: '10:00', '종일', '지남') */
  when: string;
  title: string;
  sub: string;
  href: string;
  /** 강조 (마감 지남 등) */
  danger?: boolean;
}

const hm = (iso: string) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** 'YYYY-MM-DD' 두 날짜 사이 일수 */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
}

const LEAVE_STATUS: Record<string, string> = { PENDING: '승인 대기', APPROVED: '승인됨', REJECTED: '반려됨', CANCELLED: '취소됨' };

const taskHref = (t: { id: string; project: { id: string } | null }) => (t.project ? `/admin/projects/${t.project.id}?task=${t.id}` : `/admin/my-tasks?task=${t.id}`);
const taskSub = (t: { project: { key: string; name: string } | null }) => (t.project ? `${t.project.key} · ${t.project.name}` : '개인 업무');

/**
 * '오늘 할 일' 한 줄 목록: 마감 지난 업무 → 오늘 일정(시간순) → 오늘 마감 업무 → 내 차례 결재 → 근태 승인 대기 → 내 휴가 신청 결과.
 */
export function buildTodayItems(t: DashboardToday): TodayItem[] {
  const out: TodayItem[] = [];
  const tasks = t.tasks.items;
  for (const task of tasks.filter((x) => x.overdue)) {
    const due = task.dueDate?.slice(0, 10);
    const late = due ? daysBetween(due, t.date) : 0;
    out.push({ key: `task-${task.id}`, kind: 'overdue', when: late > 0 ? `${late}일 지남` : '지남', title: task.title, sub: taskSub(task), href: taskHref(task), danger: true });
  }
  for (const e of t.events) {
    // 어제 시작해 오늘까지 이어지는 일정
    const ongoingFromBefore = !e.allDay && Date.parse(e.startAt) < Date.parse(`${t.date}T00:00:00+09:00`);
    const range = e.allDay ? '종일' : `${ongoingFromBefore ? '어제부터' : hm(e.startAt)} ~ ${hm(e.endAt)}`;
    out.push({
      key: `event-${e.id}-${e.occurrenceStart ?? ''}`,
      kind: 'event',
      when: e.allDay ? '종일' : ongoingFromBefore ? '진행 중' : hm(e.startAt),
      title: e.title,
      sub: [e.kind === 'LEAVE' ? '휴가' : e.organizer ? '내 일정' : '참석', range, e.location].filter(Boolean).join(' · '),
      href: `/admin/calendar?event=${e.id}`,
    });
  }
  for (const task of tasks.filter((x) => !x.overdue)) {
    out.push({ key: `task-${task.id}`, kind: 'due', when: '오늘 마감', title: task.title, sub: taskSub(task), href: taskHref(task) });
  }
  for (const a of t.approvals.items) {
    out.push({ key: `approval-${a.stepId}`, kind: 'approval', when: '결재', title: a.title, sub: `${a.requester?.name ?? '-'} · ${a.number}`, href: `/admin/approvals?id=${a.id}` });
  }
  for (const a of t.attendance?.items ?? []) {
    out.push({
      key: `att-${a.kind}-${a.id}`,
      kind: 'attendance',
      when: a.kind === 'LEAVE' ? '휴가 승인' : '근태 승인',
      title: `${a.userName ?? '-'} · ${a.label}`,
      sub: a.date,
      href: a.kind === 'LEAVE' ? '/admin/leave?tab=approvals' : '/admin/attendance?tab=approvals',
    });
  }
  for (const l of t.myLeave ?? []) {
    out.push({
      key: `leave-${l.id}`,
      kind: 'leave',
      when: '내 휴가',
      title: `${l.typeLabel} ${LEAVE_STATUS[l.status] ?? l.status}`,
      sub: l.startDate === l.endDate ? l.startDate : `${l.startDate} ~ ${l.endDate}`,
      href: '/admin/leave',
      danger: l.status === 'REJECTED',
    });
  }
  return out;
}

/** 오늘 출퇴근 한 줄 요약 */
export function clockSummary(c: NonNullable<DashboardToday['clock']>): string {
  if (c.leave && !c.clockInAt) return `오늘 ${c.leave}`;
  if (!c.clockInAt) return c.openYesterday ? '어제 퇴근 기록 없음' : '아직 출근 전';
  return c.clockOutAt ? `출근 ${hm(c.clockInAt)} · 퇴근 ${hm(c.clockOutAt)}` : `출근 ${hm(c.clockInAt)} · 근무 중`;
}
