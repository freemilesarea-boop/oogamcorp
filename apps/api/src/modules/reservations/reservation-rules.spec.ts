import {
  expandSeries, fmtKstRange, horizonEnd, kstDateKey, kstMinuteOfDay, overlaps, recurrenceError, ruleViolation, rulesError, seriesHasMore,
} from './reservation-rules';

const rules = { minDurationMin: 30, maxDurationMin: 240, openMinute: 480, closeMinute: 1320, maxAdvanceDays: 30 };
const k = (s: string) => new Date(`${s}+09:00`);
const now = k('2026-12-14T09:00:00');

describe('reservation rules', () => {
  it('KST helpers', () => {
    expect(kstDateKey(new Date('2026-12-14T15:30:00Z'))).toBe('2026-12-15');
    expect(kstMinuteOfDay(k('2026-12-14T08:15:00'))).toBe(495);
    expect(fmtKstRange(k('2026-12-14T10:00:00'), k('2026-12-14T11:30:00'))).toBe('12월 14일(월) 10:00~11:30');
    expect(fmtKstRange(k('2026-12-14T21:00:00'), k('2026-12-15T00:00:00'))).toBe('12월 14일(월) 21:00~24:00');
  });

  it('overlap uses half-open intervals (touching is fine)', () => {
    expect(overlaps(k('2026-12-14T10:00:00'), k('2026-12-14T11:00:00'), k('2026-12-14T11:00:00'), k('2026-12-14T12:00:00'))).toBe(false);
    expect(overlaps(k('2026-12-14T10:00:00'), k('2026-12-14T11:00:00'), k('2026-12-14T10:59:00'), k('2026-12-14T12:00:00'))).toBe(true);
  });

  it('validates hours, duration, past and advance window', () => {
    expect(ruleViolation(rules, k('2026-12-15T10:00:00'), k('2026-12-15T11:00:00'), now)).toBeNull();
    expect(ruleViolation(rules, k('2026-12-15T08:00:00'), k('2026-12-15T08:30:00'), now)).toBeNull();
    expect(ruleViolation(rules, k('2026-12-15T21:00:00'), k('2026-12-15T22:00:00'), now)).toBeNull();
    expect(ruleViolation(rules, k('2026-12-15T07:30:00'), k('2026-12-15T08:30:00'), now)).toContain('08:00~22:00');
    expect(ruleViolation(rules, k('2026-12-15T21:30:00'), k('2026-12-15T22:30:00'), now)).toContain('08:00~22:00');
    expect(ruleViolation(rules, k('2026-12-15T10:00:00'), k('2026-12-15T10:20:00'), now)).toContain('최소 30분');
    expect(ruleViolation(rules, k('2026-12-15T09:00:00'), k('2026-12-15T13:30:00'), now)).toContain('최대 4시간');
    expect(ruleViolation(rules, k('2026-12-14T08:00:00'), k('2026-12-14T08:30:00'), now)).toContain('지난 시간');
    expect(ruleViolation(rules, k('2027-01-13T10:00:00'), k('2027-01-13T11:00:00'), now)).toBeNull();
    expect(ruleViolation(rules, k('2027-01-14T10:00:00'), k('2027-01-14T11:00:00'), now)).toContain('30일 이내');
    expect(ruleViolation(rules, k('2026-12-15T11:00:00'), k('2026-12-15T10:00:00'), now)).toContain('종료 시각');
    // 24시간 운영 자원은 자정까지
    expect(ruleViolation({ ...rules, openMinute: 0, closeMinute: 1440 }, k('2026-12-15T23:00:00'), k('2026-12-16T00:00:00'), now)).toBeNull();
  });

  it('validates resource rules', () => {
    expect(rulesError(rules)).toBeNull();
    expect(rulesError({ ...rules, closeMinute: 400 })).not.toBeNull();
    expect(rulesError({ ...rules, maxDurationMin: 10 })).not.toBeNull();
  });

  it('expands weekly/daily series up to the horizon, with until date or count', () => {
    const first = { start: k('2026-12-15T10:00:00'), end: k('2026-12-15T11:00:00') };
    const weekly = expandSeries(first, { frequency: 'WEEKLY', interval: 1, count: 10 }, horizonEnd(rules, now));
    expect(weekly.map((o) => kstDateKey(o.start))).toEqual(['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12']);
    expect(weekly[4].end.getTime() - weekly[4].start.getTime()).toBe(3600_000);
    const daily = expandSeries(first, { frequency: 'DAILY', interval: 2, untilDate: '2026-12-21' }, horizonEnd(rules, now));
    expect(daily.map((o) => kstDateKey(o.start))).toEqual(['2026-12-15', '2026-12-17', '2026-12-19', '2026-12-21']);
    const rest = expandSeries(first, { frequency: 'WEEKLY', interval: 1, count: 10 }, k('2027-03-01T00:00:00'), 5);
    expect(rest.map((o) => o.index)).toEqual([5, 6, 7, 8, 9]);
    expect(seriesHasMore(first.start, { frequency: 'WEEKLY', interval: 1, count: 10 }, 10)).toBe(false);
    expect(seriesHasMore(first.start, { frequency: 'DAILY', interval: 1, untilDate: '2026-12-20' }, 5)).toBe(true);
    expect(seriesHasMore(first.start, { frequency: 'DAILY', interval: 1, untilDate: '2026-12-20' }, 6)).toBe(false);
  });

  it('validates recurrence', () => {
    const s = k('2026-12-15T10:00:00');
    expect(recurrenceError(s, { frequency: 'DAILY', interval: 1 })).toContain('종료일 또는 횟수');
    expect(recurrenceError(s, { frequency: 'DAILY', interval: 1, count: 500 })).toContain('1~200');
    expect(recurrenceError(s, { frequency: 'DAILY', interval: 1, untilDate: '2026-12-01' })).toContain('이후');
    expect(recurrenceError(s, { frequency: 'WEEKLY', interval: 1, untilDate: '2028-01-01' })).toContain('1년');
    expect(recurrenceError(s, { frequency: 'WEEKLY', interval: 1, untilDate: '2027-03-01' })).toBeNull();
  });
});
