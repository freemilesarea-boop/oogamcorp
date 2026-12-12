import { describe, expect, it } from 'vitest';
import { buildTodayItems, clockSummary } from '@/features/dashboard/today';
import type { DashboardToday } from '@/features/dashboard/types';
import { categoryOf, categoryQuery, dateGroupOf, groupByDate } from './categories';

describe('notification categories', () => {
  it('maps types to categories; unknown types go to 시스템', () => {
    expect(categoryOf('MENTION')).toBe('work');
    expect(categoryOf('APPROVAL_COMPLETED')).toBe('approval');
    expect(categoryOf('ANNOUNCEMENT')).toBe('announcement');
    expect(categoryOf('SYSTEM')).toBe('system');
    expect(categoryOf('REPORT')).toBe('system');
  });

  it('builds list queries', () => {
    expect(categoryQuery('all')).toEqual({});
    expect(categoryQuery('work').types).toBe('TASK_ASSIGNED,TASK_DUE,MENTION,COMMENT');
    expect(categoryQuery('system').types).toBeUndefined();
    expect(categoryQuery('system').excludeTypes).toContain('ANNOUNCEMENT');
  });
});

describe('date groups (KST)', () => {
  // 2026-12-12(토) 10:00 KST
  const now = new Date('2026-12-12T01:00:00Z');
  it('classifies 오늘/어제/이번 주/이전', () => {
    expect(dateGroupOf('2026-12-11T15:30:00Z', now)).toBe('오늘'); // 12일 00:30 KST
    expect(dateGroupOf('2026-12-11T14:59:00Z', now)).toBe('어제'); // 11일 23:59 KST
    expect(dateGroupOf('2026-12-07T00:00:00Z', now)).toBe('이번 주'); // 월요일
    expect(dateGroupOf('2026-12-06T10:00:00Z', now)).toBe('이전'); // 지난 일요일
  });
  it('groups consecutive items', () => {
    const g = groupByDate([{ createdAt: '2026-12-12T00:00:00Z' }, { createdAt: '2026-12-11T00:00:00Z' }, { createdAt: '2026-12-01T00:00:00Z' }], now);
    expect(g.map((x) => [x.group, x.items.length])).toEqual([['오늘', 1], ['어제', 1], ['이전', 1]]);
  });
});

describe('today items', () => {
  const base: DashboardToday = {
    date: '2026-12-12',
    events: [
      { id: 'e2', title: '회의', location: '3층', kind: 'EVENT', allDay: false, startAt: '2026-12-12T01:00:00Z', endAt: '2026-12-12T02:00:00Z', occurrenceStart: null, organizer: false },
      { id: 'e1', title: '워크숍', location: null, kind: 'EVENT', allDay: true, startAt: '2026-12-12T00:00:00Z', endAt: '2026-12-12T23:59:59.999Z', occurrenceStart: null, organizer: true },
    ],
    tasks: {
      overdueCount: 1,
      dueTodayCount: 1,
      items: [
        { id: 't1', title: '지난 업무', status: 'TODO', priority: 'HIGH', dueDate: '2026-12-10T00:00:00.000Z', project: null, overdue: true },
        { id: 't2', title: '오늘 업무', status: 'TODO', priority: 'MEDIUM', dueDate: '2026-12-12T00:00:00.000Z', project: { id: 'p', key: 'WEB', name: '웹' }, overdue: false },
      ],
    },
    approvals: { count: 1, items: [{ stepId: 's', order: 1, id: 'a', number: 'A-1', title: '구매', type: 'EXPENSE', submittedAt: null, requester: { id: 'u', name: '홍길동' } }] },
    attendance: { leave: 0, corrections: 1, total: 1, items: [{ kind: 'CORRECTION', id: 'c', userName: '김', label: '출퇴근 수정 요청', date: '2026-12-11', createdAt: '2026-12-11T00:00:00Z' }] },
    myLeave: [],
    clock: { date: '2026-12-12', clockInAt: '2026-12-12T00:05:00Z', clockOutAt: null, leave: null, openYesterday: null },
  };

  it('orders overdue → events (given order) → due today → approvals → attendance', () => {
    const items = buildTodayItems(base);
    expect(items.map((i) => i.kind)).toEqual(['overdue', 'event', 'event', 'due', 'approval', 'attendance']);
    expect(items[0]).toEqual(expect.objectContaining({ when: '2일 지남', href: '/admin/my-tasks?task=t1', danger: true }));
    expect(items[1].when).toBe('10:00');
    expect(items[2].when).toBe('종일');
    expect(items[3].href).toBe('/admin/projects/p?task=t2');
    expect(items[5].href).toBe('/admin/attendance?tab=approvals');
  });

  it('summarises clock status', () => {
    expect(clockSummary(base.clock!)).toBe('출근 09:05 · 근무 중');
    expect(clockSummary({ ...base.clock!, clockInAt: null })).toBe('아직 출근 전');
  });
});
