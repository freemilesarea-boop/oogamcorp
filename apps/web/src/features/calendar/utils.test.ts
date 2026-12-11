import { describe, expect, it } from 'vitest';
import { buildRule, describeRule, parseRule } from './utils';

const mon = new Date(2026, 11, 7, 10, 0); // 2026-12-07 (월)

describe('반복 규칙 폼', () => {
  it('round-trips weekly rules with days, interval and end date', () => {
    const f = parseRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270331T235959', mon);
    expect(f).toMatchObject({ freq: 'WEEKLY', interval: 2, days: ['MO', 'WE'], until: '2027-03-31' });
    expect(buildRule(f, false)).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270331T235959');
    expect(buildRule(f, true)).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270331');
  });

  it('recognises weekdays and keeps unknown rules as custom', () => {
    expect(parseRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', mon).freq).toBe('WEEKDAYS');
    expect(buildRule({ freq: 'WEEKDAYS', interval: 1, days: [], until: '', raw: '' }, false)).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    const custom = parseRule('FREQ=MONTHLY;BYDAY=1MO', mon);
    expect(custom.freq).toBe('CUSTOM');
    expect(buildRule(custom, false)).toBe('FREQ=MONTHLY;BYDAY=1MO');
    expect(parseRule(null, mon)).toMatchObject({ freq: '', days: ['MO'] });
    expect(buildRule(parseRule(null, mon), false)).toBeNull();
  });

  it('describes rules in Korean', () => {
    expect(describeRule('FREQ=WEEKLY;BYDAY=MO', mon)).toBe('매주 월요일');
    expect(describeRule('FREQ=DAILY;UNTIL=20261231', mon)).toBe('매일 · 2026.12.31까지');
    expect(describeRule('FREQ=MONTHLY', mon)).toBe('매월 7일');
  });
});
