import { describe, expect, it } from 'vitest';
import { confidenceTone, formatValue, krValueLabel, pct, sparklineData, validateCheckInValue } from './goal-utils';

describe('goal utils', () => {
  it('formats values and KR labels', () => {
    expect(formatValue('1200.5000', '원')).toBe('1,200.5 원');
    expect(formatValue('40', '%')).toBe('40%');
    expect(krValueLabel({ metricType: 'BOOLEAN', startValue: '0', targetValue: '1', currentValue: '1', unit: null, linked: null })).toBe('달성');
    expect(krValueLabel({ metricType: 'MILESTONE', startValue: '0', targetValue: '4', currentValue: '2', unit: null, linked: null })).toBe('2 / 4 단계');
    expect(krValueLabel({ metricType: 'LINKED_TASKS', startValue: '0', targetValue: '100', currentValue: '0', unit: null, linked: { done: 1, total: 3 } })).toBe('업무 1 / 3 완료');
    expect(krValueLabel({ metricType: 'PERCENT', startValue: '40', targetValue: '20', currentValue: '30', unit: null, linked: null })).toBe('30% (목표 20%, 시작 40%)');
  });
  it('builds sparkline data oldest first', () => {
    expect(sparklineData([
      { progress: 0.5, createdAt: '2027-01-08T00:00:00Z' },
      { progress: 0.25, createdAt: '2027-01-01T00:00:00Z' },
    ])).toEqual([{ at: '2027-01-01', value: 25 }, { at: '2027-01-08', value: 50 }]);
  });
  it('validates check-in values and maps confidence', () => {
    expect(validateCheckInValue('NUMBER', '')).toBe('현재 값을 입력하세요.');
    expect(validateCheckInValue('NUMBER', '12.5')).toBeNull();
    expect(validateCheckInValue('NUMBER', '1.23456')).not.toBeNull();
    expect(validateCheckInValue('BOOLEAN', '2')).toBe('달성 여부를 선택하세요.');
    expect(validateCheckInValue('LINKED_TASKS', '')).toBeNull();
    expect(confidenceTone(2)).toBe('danger');
    expect(confidenceTone(5)).toBe('warning');
    expect(confidenceTone(9)).toBe('success');
    expect(pct(0.654)).toBe('65%');
  });
});
