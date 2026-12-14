import { BadRequestException } from '@nestjs/common';
import type { DbPropertyType } from '@prisma/client';
import { applyFilters, groupCounts, kstDay, resolveRelative, sanitizeViewConfig, validateFilters, valueDay, type FilterNode, type RowLike } from './query';
import { fillSystem, type PropLike } from './schema';

const prop = (id: string, type: DbPropertyType, config: unknown = {}): PropLike => ({ id, name: id, type, config });
const props: PropLike[] = [
  prop('title', 'TITLE'),
  prop('n', 'NUMBER'),
  prop('d', 'DATE'),
  prop('who', 'PERSON'),
  prop('st', 'STATUS', { options: [{ id: 'a', name: '시작 전', color: 'gray', group: 'todo' }, { id: 'b', name: '진행 중', color: 'blue', group: 'in_progress' }, { id: 'c', name: '완료', color: 'green', group: 'complete' }] }),
  prop('mail', 'EMAIL'),
  prop('ct', 'CREATED_TIME'),
  prop('cb', 'CREATED_BY'),
  prop('uid', 'UNIQUE_ID', { prefix: 'T' }),
];
const map = new Map(props.map((p) => [p.id, p]));
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function row(id: string, cells: Record<string, unknown>, meta: Partial<RowLike> = {}): RowLike {
  return { id, position: 0, createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-01T00:00:00Z'), createdById: OTHER, number: 1, cells, ...meta };
}
const ids = (rows: RowLike[]) => rows.map((r) => r.id);

describe('relative dates (KST)', () => {
  // 2026-12-14(월) 23:30 KST = 2026-12-14T14:30Z, 2026-12-15(화) 00:30 KST = 2026-12-14T15:30Z
  const lateMonday = new Date('2026-12-14T14:30:00Z');
  const earlyTuesday = new Date('2026-12-14T15:30:00Z');

  it('uses the Korean calendar day, not UTC', () => {
    expect(kstDay(earlyTuesday)).toBe('2026-12-15');
    expect(resolveRelative({ relative: 'today' }, lateMonday)).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(resolveRelative({ relative: 'today' }, earlyTuesday)).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(resolveRelative({ relative: 'yesterday' }, earlyTuesday)).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(resolveRelative({ relative: 'tomorrow' }, lateMonday)).toEqual({ from: '2026-12-15', to: '2026-12-15' });
  });

  it('weeks start on Monday; months handle year boundaries', () => {
    const sunday = new Date('2026-12-20T03:00:00Z'); // 일요일 12:00 KST
    expect(resolveRelative({ relative: 'this_week' }, sunday)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(resolveRelative({ relative: 'last_week' }, sunday)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(resolveRelative({ relative: 'next_week' }, sunday)).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(resolveRelative({ relative: 'this_month' }, lateMonday)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(resolveRelative({ relative: 'next_month' }, lateMonday)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(resolveRelative({ relative: 'last_month' }, new Date('2027-03-10T00:00:00Z'))).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    // 12월 31일 23:30 KST 는 아직 12월
    expect(resolveRelative({ relative: 'this_month' }, new Date('2026-12-31T14:30:00Z')).from).toBe('2026-12-01');
    expect(resolveRelative({ relative: 'this_month' }, new Date('2026-12-31T15:30:00Z')).from).toBe('2027-01-01');
    expect(resolveRelative({ relative: 'past_days', days: 7 }, lateMonday)).toEqual({ from: '2026-12-07', to: '2026-12-14' });
    expect(resolveRelative({ relative: 'next_days', days: 3 }, lateMonday)).toEqual({ from: '2026-12-14', to: '2026-12-17' });
  });

  it('timestamps are compared by their KST day; date-only values as-is', () => {
    expect(valueDay('2026-12-14')).toBe('2026-12-14');
    expect(valueDay('2026-12-14T16:00:00Z')).toBe('2026-12-15');
    expect(valueDay('2026-12-15T00:30:00+09:00')).toBe('2026-12-15');
    const rows = [
      row('utcSameDay', { d: { start: '2026-12-14T16:00:00Z' } }), // KST 15일 01:00
      row('dateOnly', { d: { start: '2026-12-14' } }),
      row('yesterday', { d: { start: '2026-12-13T14:59:00Z' } }), // KST 13일 23:59
      row('empty', {}),
    ];
    const today = applyFilters(rows, [{ propertyId: 'd', operator: 'equals', value: { relative: 'today' } }], 'and', map, { now: lateMonday });
    expect(ids(today)).toEqual(['dateOnly']);
    const tomorrow = applyFilters(rows, [{ propertyId: 'd', operator: 'equals', value: { relative: 'tomorrow' } }], 'and', map, { now: lateMonday });
    expect(ids(tomorrow)).toEqual(['utcSameDay']);
    const before = applyFilters(rows, [{ propertyId: 'd', operator: 'before', value: { relative: 'today' } }], 'and', map, { now: lateMonday });
    expect(ids(before)).toEqual(['yesterday']);
    const onOrAfter = applyFilters(rows, [{ propertyId: 'd', operator: 'on_or_after', value: { relative: 'today' } }], 'and', map, { now: lateMonday });
    expect(ids(onOrAfter)).toEqual(['utcSameDay', 'dateOnly']);
    const week = applyFilters(rows, [{ propertyId: 'd', operator: 'equals', value: { relative: 'this_week' } }], 'and', map, { now: lateMonday });
    expect(ids(week)).toEqual(['utcSameDay', 'dateOnly']);
  });

  it('created time (system property) filters by KST day', () => {
    const rows = [
      row('r1', {}, { createdAt: new Date('2026-12-14T15:10:00Z') }), // KST 15일
      row('r2', {}, { createdAt: new Date('2026-12-14T14:50:00Z') }), // KST 14일
    ];
    fillSystem(props, rows);
    const out = applyFilters(rows, [{ propertyId: 'ct', operator: 'equals', value: { relative: 'today' } }], 'and', map, { now: earlyTuesday });
    expect(ids(out)).toEqual(['r1']);
  });
});

describe('filter groups', () => {
  const rows = [
    row('a', { title: '사과', n: 5, st: 'a', who: [ME] }),
    row('b', { title: '바나나', n: 15, st: 'b', who: [OTHER] }),
    row('c', { title: '체리', n: 25, st: 'c', who: [ME, OTHER] }),
    row('d', { title: '두리안', n: 35 }),
  ];

  it('evaluates nested AND/OR groups (2 levels)', () => {
    // n < 10 OR (status in progress-group AND (who contains me OR n > 30))
    const filters: FilterNode[] = [
      { propertyId: 'n', operator: 'lt', value: 10 },
      {
        mode: 'and',
        filters: [
          { propertyId: 'n', operator: 'gte', value: 10 },
          { mode: 'or', filters: [{ propertyId: 'who', operator: 'contains', value: 'me' }, { propertyId: 'n', operator: 'gt', value: 30 }] },
        ],
      },
    ];
    expect(ids(applyFilters(rows, filters, 'or', map, { userId: ME }))).toEqual(['a', 'c', 'd']);
    expect(ids(applyFilters(rows, filters, 'and', map, { userId: ME }))).toEqual([]);
  });

  it('person "me": contains me / is me, created by me', () => {
    expect(ids(applyFilters(rows, [{ propertyId: 'who', operator: 'contains', value: 'me' }], 'and', map, { userId: ME }))).toEqual(['a', 'c']);
    expect(ids(applyFilters(rows, [{ propertyId: 'who', operator: 'equals', value: 'me' }], 'and', map, { userId: ME }))).toEqual(['a']);
    expect(ids(applyFilters(rows, [{ propertyId: 'who', operator: 'not_contains', value: 'me' }], 'and', map, { userId: ME }))).toEqual(['b', 'd']);
    const sys = [row('mine', {}, { createdById: ME }), row('theirs', {}, { createdById: OTHER })];
    fillSystem(props, sys);
    expect(ids(applyFilters(sys, [{ propertyId: 'cb', operator: 'contains', value: 'me' }], 'and', map, { userId: ME }))).toEqual(['mine']);
  });

  it('status equals / in group', () => {
    expect(ids(applyFilters(rows, [{ propertyId: 'st', operator: 'in_group', value: 'complete' }], 'and', map))).toEqual(['c']);
    expect(ids(applyFilters(rows, [{ propertyId: 'st', operator: 'not_in_group', value: 'todo' }], 'and', map))).toEqual(['b', 'c', 'd']);
    expect(ids(applyFilters(rows, [{ propertyId: 'st', operator: 'equals', value: 'b' }], 'and', map))).toEqual(['b']);
  });

  it('empty groups and conditions on deleted properties are ignored', () => {
    expect(ids(applyFilters(rows, [{ mode: 'or', filters: [] }], 'and', map))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(applyFilters(rows, [{ propertyId: 'gone', operator: 'equals', value: 'x' }], 'and', map))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('validates depth, shape and relative values', () => {
    const ok = validateFilters([{ mode: 'or', filters: [{ mode: 'and', filters: [{ propertyId: 'n', operator: 'gt', value: 1 }] }] }], map, 'filters');
    expect(ok).toHaveLength(1);
    const tooDeep = [{ mode: 'or', filters: [{ mode: 'and', filters: [{ mode: 'or', filters: [] }] }] }];
    expect(() => validateFilters(tooDeep, map, 'filters')).toThrow(BadRequestException);
    expect(() => validateFilters([{ mode: 'xor', filters: [] }], map, 'filters')).toThrow(BadRequestException);
    expect(() => validateFilters([{ propertyId: 'd', operator: 'equals', value: { relative: 'someday' } }], map, 'filters')).toThrow(BadRequestException);
    expect(() => validateFilters([{ propertyId: 'd', operator: 'equals', value: { relative: 'past_days' } }], map, 'filters')).toThrow(BadRequestException);
    expect(() => validateFilters([{ propertyId: 'd', operator: 'equals', value: { relative: 'today', days: 3 } }], map, 'filters')).toThrow(BadRequestException);
    expect(validateFilters([{ propertyId: 'd', operator: 'equals', value: { relative: 'past_days', days: 30 } }], map, 'f')[0]).toEqual({ propertyId: 'd', operator: 'equals', value: { relative: 'past_days', days: 30 } });
    expect(() => validateFilters([{ propertyId: 'st', operator: 'in_group', value: 'nope' }], map, 'f')).toThrow(BadRequestException);
    expect(() => validateFilters([{ propertyId: 'mail', operator: 'gt', value: 1 }], map, 'f')).toThrow(BadRequestException);
    const many = Array.from({ length: 6 }, () => ({ mode: 'and', filters: Array.from({ length: 10 }, () => ({ propertyId: 'n', operator: 'gt', value: 1 })) }));
    expect(() => validateFilters(many, map, 'f')).toThrow(/50/);
  });

  it('sanitizes saved configs recursively (drops deleted properties, too-deep groups)', () => {
    const c = sanitizeViewConfig({ filters: [{ propertyId: 'gone', operator: 'equals', value: 1 }, { mode: 'or', filters: [{ propertyId: 'n', operator: 'gt', value: 1 }, { propertyId: 'gone', operator: 'equals' }] }] }, props);
    expect(c.filters).toEqual([{ mode: 'or', filters: [{ propertyId: 'n', operator: 'gt', value: 1 }] }]);
  });
});

describe('system properties & grouping', () => {
  it('fills created/edited/by/unique id from row metadata', () => {
    const r = row('x', {}, { number: 7, createdById: ME, updatedById: null, updatedAt: new Date('2026-12-02T00:00:00Z') });
    fillSystem(props, [r]);
    expect(r.cells.uid).toBe(7);
    expect(r.cells.cb).toEqual([ME]);
    expect(r.cells.ct).toEqual({ start: '2026-12-01T00:00:00.000Z' });
  });

  it('groups by status in option order, created-by like a person', () => {
    const rows = [row('a', { st: 'c' }), row('b', { st: 'a' }), row('c', {})];
    expect(groupCounts(rows, map.get('st')!)).toEqual([{ key: 'a', count: 1 }, { key: 'b', count: 0 }, { key: 'c', count: 1 }, { key: null, count: 1 }]);
    const sys = [row('a', {}, { createdById: ME }), row('b', {}, { createdById: ME })];
    fillSystem(props, sys);
    expect(groupCounts(sys, map.get('cb')!)).toEqual([{ key: ME, count: 2 }]);
  });
});
