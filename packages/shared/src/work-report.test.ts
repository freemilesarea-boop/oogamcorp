import { describe, expect, it } from 'vitest';
import { computeChange, formatPct, isSafeLinkUrl, isYmd, normalizeTaskTitle, periodEnd, periodLabel, periodStartOf, previousPeriodStart, todayKst } from './work-report';

describe('work report periods', () => {
  it('normalizes to Monday / first day', () => {
    expect(periodStartOf('WEEKLY', '2026-12-16')).toBe('2026-12-14'); // 수 → 월
    expect(periodStartOf('WEEKLY', '2026-12-20')).toBe('2026-12-14'); // 일 → 월
    expect(periodStartOf('WEEKLY', '2026-12-14')).toBe('2026-12-14');
    expect(periodStartOf('MONTHLY', '2026-12-16')).toBe('2026-12-01');
  });
  it('previous period and end', () => {
    expect(previousPeriodStart('WEEKLY', '2027-01-04')).toBe('2026-12-28');
    expect(previousPeriodStart('MONTHLY', '2027-01-01')).toBe('2026-12-01');
    expect(periodEnd('MONTHLY', '2027-02-01')).toBe('2027-02-28');
    expect(periodEnd('WEEKLY', '2026-12-28')).toBe('2027-01-03');
  });
  it('labels', () => {
    expect(periodLabel('MONTHLY', '2026-12-01')).toBe('2026년 12월');
    expect(periodLabel('WEEKLY', '2026-12-14')).toBe('2026년 12월 3주차 (12/14~12/20)');
    expect(periodLabel('WEEKLY', '2026-11-30')).toBe('2026년 12월 1주차 (11/30~12/6)');
  });
  it('validates dates and KST today', () => {
    expect(isYmd('2026-02-30')).toBe(false);
    expect(isYmd('2026-02-28')).toBe(true);
    expect(todayKst(new Date('2026-12-15T16:00:00Z'))).toBe('2026-12-16');
  });
});

describe('computeChange', () => {
  it('computes from values (higher is better)', () => {
    expect(computeChange({ value: 120, prevValue: 100 })).toEqual({ pct: 20, source: 'auto', outcome: 'improved' });
    expect(computeChange({ value: 80, prevValue: 100 })).toEqual({ pct: -20, source: 'auto', outcome: 'worse' });
  });
  it('lower is better flips the outcome', () => {
    expect(computeChange({ value: 8, prevValue: 10, direction: 'LOWER' }).outcome).toBe('improved');
    expect(computeChange({ value: 12, prevValue: 10, direction: 'LOWER' }).outcome).toBe('worse');
  });
  it('rounds to one decimal and handles negative baselines', () => {
    expect(computeChange({ value: 1, prevValue: 3 }).pct).toBe(-66.7);
    expect(computeChange({ value: -5, prevValue: -10 }).pct).toBe(50);
  });
  it('falls back to manual pct, else none', () => {
    expect(computeChange({ changePct: 12.345 })).toEqual({ pct: 12.3, source: 'manual', outcome: 'improved' });
    expect(computeChange({ value: 10, prevValue: 0, changePct: null }).outcome).toBe('none');
    expect(computeChange({ value: 0, prevValue: 0 }).outcome).toBe('same');
    expect(computeChange({ value: 10 }).outcome).toBe('none');
  });
  it('accepts numeric strings (Prisma Decimal)', () => {
    expect(computeChange({ value: '150' as unknown as number, prevValue: '100' as unknown as number }).pct).toBe(50);
  });
});

describe('helpers', () => {
  it('formats pct', () => {
    expect(formatPct(12.5)).toBe('+12.5%');
    expect(formatPct(-3)).toBe('-3%');
    expect(formatPct(0)).toBe('0%');
    expect(formatPct(null)).toBe('—');
  });
  it('normalizes titles and links', () => {
    expect(normalizeTaskTitle(' 인스타 광고  집행 ')).toBe(normalizeTaskTitle('인스타광고집행'));
    expect(isSafeLinkUrl('https://oogam.co.kr/a')).toBe(true);
    expect(isSafeLinkUrl('javascript:alert(1)')).toBe(false);
  });
});
