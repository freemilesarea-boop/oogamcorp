import { describe, expect, it } from 'vitest';
import { presetRange } from './revenue-view';

describe('총 매출 기간 버튼', () => {
  it('이번 달·지난 달·최근 30일·올해', () => {
    expect(presetRange('this_month', '2026-12-17')).toEqual({ from: '2026-12-01', to: '2026-12-17' });
    expect(presetRange('last_month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('last_month', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(presetRange('last_30', '2026-12-17')).toEqual({ from: '2026-11-18', to: '2026-12-17' });
    expect(presetRange('this_year', '2026-12-17')).toEqual({ from: '2026-01-01', to: '2026-12-17' });
  });
});
