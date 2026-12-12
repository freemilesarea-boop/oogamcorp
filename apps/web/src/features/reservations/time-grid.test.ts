import { describe, expect, it } from 'vitest';
import {
  addDaysKey, dateKeyOf, dragRange, findConflict, gridBounds, hhmm, layoutBlocks, minuteOf, nowLine, parseHhmm, rangeLabel, ruleHint, tapRange, toIso, weekKeys, yToMinute,
} from './time-grid';

const rules = { minDurationMin: 30, maxDurationMin: 240, openMinute: 480, closeMinute: 1320, maxAdvanceDays: 30 };
const now = new Date('2026-12-14T00:00:00Z'); // 09:00 KST

describe('reservation time grid helpers (KST)', () => {
  it('converts KST date + minute to ISO and back', () => {
    expect(toIso('2026-12-15', 600)).toBe('2026-12-15T01:00:00.000Z');
    expect(minuteOf('2026-12-15T01:00:00.000Z')).toBe(600);
    expect(dateKeyOf('2026-12-14T15:30:00Z')).toBe('2026-12-15');
    expect(minuteOf(toIso('2026-12-16', 0), '2026-12-15')).toBe(1440);
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(hhmm(1335)).toBe('22:15');
    expect(parseHhmm('9:05')).toBe(545);
    expect(parseHhmm('25:00')).toBeNull();
  });

  it('week starts on Monday', () => {
    expect(weekKeys('2026-12-17')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(weekKeys('2026-12-20')[0]).toBe('2026-12-14');
  });

  it('maps pointer y to snapped minutes and drag ranges', () => {
    // 분당 1px, 08:00 시작
    expect(yToMinute(0, 480, 1)).toBe(480);
    expect(yToMinute(37, 480, 1)).toBe(510);
    expect(yToMinute(-10, 480, 1)).toBe(480);
    const b = { start: 480, end: 1320 };
    expect(dragRange(600, 660, b)).toEqual({ start: 600, end: 675 });
    expect(dragRange(660, 600, b)).toEqual({ start: 600, end: 675 });
    expect(dragRange(600, 600, b)).toEqual({ start: 600, end: 615 });
    expect(dragRange(1305, 1350, b)).toEqual({ start: 1305, end: 1320 });
  });

  it('tap creates a default one-hour slot within bounds', () => {
    const b = { start: 480, end: 1320 };
    expect(tapRange(610, b)).toEqual({ start: 600, end: 660 });
    expect(tapRange(1300, b)).toEqual({ start: 1260, end: 1320 });
    expect(tapRange(600, b, 90)).toEqual({ start: 600, end: 690 });
  });

  it('computes grid bounds from resources', () => {
    expect(gridBounds([])).toEqual({ start: 480, end: 1320 });
    expect(gridBounds([{ openMinute: 510, closeMinute: 1200 }, { openMinute: 420, closeMinute: 1290 }])).toEqual({ start: 420, end: 1320 });
  });

  it('lays out bookings (clipped to visible range)', () => {
    const items = [
      { id: 'a', startAt: toIso('2026-12-15', 600), endAt: toIso('2026-12-15', 660) },
      { id: 'b', startAt: toIso('2026-12-15', 420), endAt: toIso('2026-12-15', 510) },
      { id: 'c', startAt: toIso('2026-12-16', 600), endAt: toIso('2026-12-16', 660) },
    ];
    const blocks = layoutBlocks(items, '2026-12-15', { start: 480, end: 1320 }, 0.8);
    expect(blocks.map((x) => [x.id, x.top, x.height, x.clippedStart])).toEqual([['a', 96, 48, false], ['b', 0, 24, true]]);
  });

  it('detects conflicts (touching boundaries allowed, canceled ignored)', () => {
    const items = [
      { id: '1', startAt: toIso('2026-12-15', 600), endAt: toIso('2026-12-15', 660), status: 'CONFIRMED', resource: { id: 'r1' } },
      { id: '2', startAt: toIso('2026-12-15', 700), endAt: toIso('2026-12-15', 760), status: 'CANCELED', resource: { id: 'r1' } },
    ];
    expect(findConflict(items, 'r1', toIso('2026-12-15', 660), toIso('2026-12-15', 720))).toBeNull();
    expect(findConflict(items, 'r1', toIso('2026-12-15', 630), toIso('2026-12-15', 690))?.id).toBe('1');
    expect(findConflict(items, 'r2', toIso('2026-12-15', 630), toIso('2026-12-15', 690))).toBeNull();
    expect(findConflict(items, 'r1', toIso('2026-12-15', 630), toIso('2026-12-15', 690), '1')).toBeNull();
  });

  it('pre-checks booking rules like the server', () => {
    expect(ruleHint(rules, '2026-12-15', 600, 660, now)).toBeNull();
    expect(ruleHint(rules, '2026-12-15', 450, 510, now)).toContain('08:00~22:00');
    expect(ruleHint(rules, '2026-12-15', 600, 615, now)).toContain('최소 30분');
    expect(ruleHint(rules, '2026-12-15', 600, 900, now)).toContain('최대 4시간');
    expect(ruleHint(rules, '2026-12-14', 480, 540, now)).toContain('지난 시간');
    expect(ruleHint(rules, '2027-01-14', 600, 660, now)).toContain('30일 이내');
  });

  it('labels and now-line', () => {
    expect(rangeLabel(toIso('2026-12-15', 600), toIso('2026-12-15', 690))).toBe('12월 15일 (화) 10:00~11:30');
    expect(nowLine('2026-12-14', { start: 480, end: 1320 }, 1, now)).toBe(60);
    expect(nowLine('2026-12-15', { start: 480, end: 1320 }, 1, now)).toBeNull();
  });
});
