import { compareRange, kstTodayYmd, monthsInRange, presetRange, rangeLabel, wholeMonths } from '@oogam/shared';
import { describe, expect, it } from 'vitest';
import { compareLabel, filterFromSearch, filterRange, formatChange, reportParams, type ReportFilter } from './report-period';

const base: ReportFilter = { preset: 'this_month', from: '', to: '', compare: 'previous', businessUnitId: '' };

describe('경영 리포트 기간 프리셋', () => {
  it('이번 달 · 지난 달 (연초·윤년 경계)', () => {
    expect(presetRange('this_month', '2026-12-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('last_month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('last_month', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(presetRange('this_month', '2027-02-10')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('분기 · 올해 · 작년', () => {
    expect(presetRange('this_quarter', '2026-05-20')).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(presetRange('this_quarter', '2026-12-31')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(presetRange('last_quarter', '2026-02-01')).toEqual({ from: '2025-10-01', to: '2025-12-31' });
    expect(presetRange('this_year', '2026-07-07')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetRange('last_year', '2026-07-07')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('직전 기간: 꽉 찬 달이면 같은 개월 수만큼 앞, 아니면 같은 일수만큼 앞', () => {
    expect(compareRange({ from: '2026-03-01', to: '2026-03-31' }, 'previous')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(compareRange({ from: '2026-04-01', to: '2026-06-30' }, 'previous')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(compareRange({ from: '2026-01-01', to: '2026-12-31' }, 'previous')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(compareRange({ from: '2026-03-10', to: '2026-03-19' }, 'previous')).toEqual({ from: '2026-02-28', to: '2026-03-09' });
  });

  it('전년 동기: 2월 말일·윤일 보정', () => {
    expect(compareRange({ from: '2028-02-01', to: '2028-02-29' }, 'last_year')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(compareRange({ from: '2028-02-10', to: '2028-02-29' }, 'last_year')).toEqual({ from: '2027-02-10', to: '2027-02-28' });
    expect(compareRange({ from: '2026-01-01', to: '2026-03-31' }, 'last_year')).toEqual({ from: '2025-01-01', to: '2025-03-31' });
    expect(compareRange({ from: '2026-01-01', to: '2026-03-31' }, 'none')).toBeNull();
  });

  it('월 목록·꽉 찬 달·표시 문자열', () => {
    expect(monthsInRange({ from: '2025-11-15', to: '2026-02-03' })).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(wholeMonths({ from: '2026-01-01', to: '2026-03-31' })).toBe(3);
    expect(wholeMonths({ from: '2026-01-02', to: '2026-03-31' })).toBeNull();
    expect(rangeLabel({ from: '2026-03-01', to: '2026-03-31' })).toBe('2026년 3월');
    expect(rangeLabel({ from: '2026-04-01', to: '2026-06-30' })).toBe('2026년 2분기');
    expect(rangeLabel({ from: '2026-01-01', to: '2026-12-31' })).toBe('2026년');
    expect(rangeLabel({ from: '2026-01-05', to: '2026-01-09' })).toBe('2026-01-05 ~ 2026-01-09');
  });

  it('한국 날짜 기준 오늘 (UTC 15시 이후는 다음 날)', () => {
    expect(kstTodayYmd(new Date('2026-12-31T14:59:00Z'))).toBe('2026-12-31');
    expect(kstTodayYmd(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
  });
});

describe('화면 조건 → 조회 매개변수', () => {
  it('프리셋은 오늘 기준 기간으로, 사용자 지정은 그대로', () => {
    expect(reportParams({ ...base, preset: 'last_month' }, '2026-12-12')).toEqual({ from: '2026-11-01', to: '2026-11-30', compare: 'previous' });
    expect(reportParams({ ...base, preset: 'custom', from: '2026-01-05', to: '2026-02-10', compare: 'last_year', businessUnitId: 'u1' }, '2026-12-12'))
      .toEqual({ from: '2026-01-05', to: '2026-02-10', compare: 'last_year', businessUnitId: 'u1' });
  });

  it('잘못된 사용자 지정 기간은 조회하지 않는다', () => {
    expect(filterRange({ ...base, preset: 'custom', from: '2026-03-01', to: '2026-01-01' })).toBeNull();
    expect(reportParams({ ...base, preset: 'custom', from: '', to: '2026-01-01' })).toBeNull();
  });

  it('비교 기간 설명', () => {
    expect(compareLabel({ ...base, preset: 'this_quarter', compare: 'last_year' }, '2026-05-01')).toBe('2025년 2분기');
    expect(compareLabel({ ...base, compare: 'none' }, '2026-05-01')).toBeNull();
  });

  it('알림 링크(?from&to)·프리셋 링크에서 초기 조건', () => {
    const sp = (q: string) => new URLSearchParams(q);
    expect(filterFromSearch(sp('from=2026-11-01&to=2026-11-30'))).toMatchObject({ preset: 'custom', from: '2026-11-01', to: '2026-11-30', compare: 'previous' });
    expect(filterFromSearch(sp('preset=this_year&compare=last_year'))).toMatchObject({ preset: 'this_year', compare: 'last_year' });
    expect(filterFromSearch(sp('compare=bogus')).compare).toBe('previous');
  });

  it('증감률 표시', () => {
    expect(formatChange(12.5)).toBe('+12.5%');
    expect(formatChange(-3)).toBe('-3%');
    expect(formatChange(0)).toBe('0%');
    expect(formatChange(null)).toBe('-');
  });
});
