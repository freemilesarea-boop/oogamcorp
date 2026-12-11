import { describe, expect, it } from 'vitest';
import { dayIndex, dragDates, fromIndex } from './gantt-utils';
import { describeRecurrence } from './recurrence';

describe('gantt date helpers', () => {
  it('round-trips day indexes', () => {
    expect(fromIndex(dayIndex('2026-12-11T00:00:00.000Z'))).toBe('2026-12-11');
    expect(dayIndex('2027-01-01') - dayIndex('2026-12-31')).toBe(1);
  });
  it('moves a bar and resizes its edges without crossing', () => {
    const t = { startDate: '2026-12-01T00:00:00.000Z', dueDate: '2026-12-05T00:00:00.000Z' };
    expect(dragDates(t, 'move', 3)).toEqual({ startDate: '2026-12-04', dueDate: '2026-12-08' });
    expect(dragDates(t, 'end', 2)).toEqual({ startDate: '2026-12-01', dueDate: '2026-12-07' });
    expect(dragDates(t, 'start', -1)).toEqual({ startDate: '2026-11-30', dueDate: '2026-12-05' });
    expect(dragDates(t, 'start', 10)).toEqual({ startDate: '2026-12-05', dueDate: '2026-12-05' });
    expect(dragDates(t, 'end', -10)).toEqual({ startDate: '2026-12-01', dueDate: '2026-12-01' });
  });
  it('moves a single-date (point) task', () => {
    expect(dragDates({ startDate: null, dueDate: '2026-12-31' }, 'move', 1)).toEqual({ startDate: null, dueDate: '2027-01-01' });
  });
});

describe('describeRecurrence', () => {
  it('describes rules in Korean', () => {
    expect(describeRecurrence(null)).toBe('반복 안 함');
    expect(describeRecurrence({ freq: 'DAILY', interval: 2 })).toBe('2일마다');
    expect(describeRecurrence({ freq: 'WEEKLY', weekdays: [1, 3] })).toBe('매주 월·수요일');
    expect(describeRecurrence({ freq: 'MONTHLY', monthDay: 25, until: '2027-06-30' })).toBe('매월 25일 (2027-06-30까지)');
  });
});
