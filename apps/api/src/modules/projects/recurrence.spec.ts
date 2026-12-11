import { describeRule, nextOccurrence, normalizeRule } from './recurrence';

describe('recurrence rules', () => {
  it('daily with interval', () => {
    expect(nextOccurrence({ freq: 'DAILY' }, '2026-12-31')).toBe('2027-01-01');
    expect(nextOccurrence({ freq: 'DAILY', interval: 3 }, '2026-12-11')).toBe('2026-12-14');
  });
  it('weekly on chosen weekdays', () => {
    const r = { freq: 'WEEKLY' as const, weekdays: [1, 3] };
    expect(nextOccurrence(r, '2026-12-14')).toBe('2026-12-16'); // 월 → 수
    expect(nextOccurrence(r, '2026-12-16')).toBe('2026-12-21'); // 수 → 다음 주 월
    expect(nextOccurrence({ ...r, interval: 2 }, '2026-12-16')).toBe('2026-12-28');
  });
  it('monthly on day N clamps to month end', () => {
    expect(nextOccurrence({ freq: 'MONTHLY', monthDay: 31 }, '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence({ freq: 'MONTHLY', monthDay: 31 }, '2027-02-28')).toBe('2027-03-31');
    expect(nextOccurrence({ freq: 'MONTHLY', monthDay: 15 }, '2027-01-10')).toBe('2027-01-15');
    expect(nextOccurrence({ freq: 'MONTHLY', monthDay: 5, interval: 3 }, '2026-12-05')).toBe('2027-03-05');
  });
  it('stops after the end date', () => {
    expect(nextOccurrence({ freq: 'DAILY', until: '2026-12-12' }, '2026-12-11')).toBe('2026-12-12');
    expect(nextOccurrence({ freq: 'DAILY', until: '2026-12-12' }, '2026-12-12')).toBeNull();
  });
  it('validates and describes', () => {
    expect(typeof normalizeRule({ freq: 'WEEKLY', weekdays: [] })).toBe('string');
    expect(typeof normalizeRule({ freq: 'MONTHLY' })).toBe('string');
    expect(normalizeRule({ freq: 'WEEKLY', weekdays: [3, 1, 3] })).toEqual({ freq: 'WEEKLY', interval: 1, weekdays: [1, 3] });
    expect(describeRule({ freq: 'WEEKLY', interval: 1, weekdays: [1, 3] })).toBe('매주 월·수요일');
  });
});
