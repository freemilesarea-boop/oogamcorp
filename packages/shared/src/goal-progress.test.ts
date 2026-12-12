import { describe, expect, it } from 'vitest';
import {
  canAlign, computeObjectiveStatus, cycleElapsed, effectiveProgress, keyResultProgress, needsCheckIn, rollupProgress, toPercent, weightedProgress,
} from './goal-progress';

describe('keyResultProgress', () => {
  it('linear numeric progress, clamped to 0..1', () => {
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: 0, targetValue: 200, currentValue: 50 })).toBe(0.25);
    expect(keyResultProgress({ metricType: 'CURRENCY', startValue: '1000', targetValue: '3000', currentValue: '2000' })).toBe(0.5);
    expect(keyResultProgress({ metricType: 'PERCENT', startValue: 10, targetValue: 50, currentValue: 70 })).toBe(1);
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: 10, targetValue: 50, currentValue: 5 })).toBe(0);
  });
  it('handles decreasing targets', () => {
    // 이탈률 40% → 20%
    expect(keyResultProgress({ metricType: 'PERCENT', startValue: 40, targetValue: 20, currentValue: 30 })).toBe(0.5);
    expect(keyResultProgress({ metricType: 'PERCENT', startValue: 40, targetValue: 20, currentValue: 15 })).toBe(1);
    expect(keyResultProgress({ metricType: 'PERCENT', startValue: 40, targetValue: 20, currentValue: 45 })).toBe(0);
  });
  it('target equal to start counts as reached only when current equals it', () => {
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: 5, targetValue: 5, currentValue: 5 })).toBe(1);
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: 5, targetValue: 5, currentValue: 4 })).toBe(0);
  });
  it('boolean and milestone metrics', () => {
    expect(keyResultProgress({ metricType: 'BOOLEAN', currentValue: 0, targetValue: 1 })).toBe(0);
    expect(keyResultProgress({ metricType: 'BOOLEAN', currentValue: 1, targetValue: 1 })).toBe(1);
    expect(keyResultProgress({ metricType: 'MILESTONE', startValue: 2, targetValue: 4, currentValue: 3 })).toBe(0.75);
    expect(keyResultProgress({ metricType: 'MILESTONE', targetValue: 4, currentValue: 2.9 })).toBe(0.5);
    expect(keyResultProgress({ metricType: 'MILESTONE', targetValue: 0, currentValue: 2 })).toBe(0);
  });
  it('linked tasks ratio', () => {
    expect(keyResultProgress({ metricType: 'LINKED_TASKS', linkedDone: 1, linkedTotal: 4 })).toBe(0.25);
    expect(keyResultProgress({ metricType: 'LINKED_TASKS', linkedDone: 0, linkedTotal: 0 })).toBe(0);
  });
  it('tolerates null / invalid values', () => {
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: null, targetValue: 'x', currentValue: undefined })).toBe(1);
    expect(keyResultProgress({ metricType: 'NUMBER', startValue: null, targetValue: 10, currentValue: undefined })).toBe(0);
  });
});

describe('weightedProgress', () => {
  it('weighted average ignoring non-positive weights', () => {
    expect(weightedProgress([{ progress: 1, weight: 3 }, { progress: 0, weight: 1 }])).toBe(0.75);
    expect(weightedProgress([{ progress: 0.5 }, { progress: 1, weight: 0 }])).toBe(0.5);
    expect(weightedProgress([])).toBe(0);
    expect(weightedProgress([{ progress: 2, weight: '1' }])).toBe(1);
  });
});

describe('rollup', () => {
  const tree = {
    id: 'company', progress: 0, hasKeyResults: false,
    children: [
      { id: 'team-a', progress: 0.5, hasKeyResults: true },
      {
        id: 'team-b', progress: 0, hasKeyResults: false,
        children: [{ id: 'p1', progress: 1, hasKeyResults: true }, { id: 'p2', progress: 0, hasKeyResults: true }],
      },
      { id: 'cancelled', progress: 0, hasKeyResults: true, status: 'CANCELED' },
    ],
  };
  it('averages effective progress of aligned children, skipping canceled', () => {
    expect(rollupProgress(tree)).toBe(0.5);
    expect(effectiveProgress(tree)).toBe(0.5);
    expect(rollupProgress({ id: 'leaf', progress: 0.3, hasKeyResults: true })).toBeNull();
    expect(effectiveProgress({ id: 'empty', progress: 0, hasKeyResults: false })).toBe(0);
  });
});

describe('status & helpers', () => {
  it('computes status from progress vs elapsed and confidence', () => {
    expect(computeObjectiveStatus({ progress: 1, elapsed: 0.2 })).toBe('DONE');
    expect(computeObjectiveStatus({ progress: 0, elapsed: 0.05 })).toBe('ON_TRACK');
    expect(computeObjectiveStatus({ progress: 0.4, elapsed: 0.5 })).toBe('ON_TRACK');
    expect(computeObjectiveStatus({ progress: 0.25, elapsed: 0.5 })).toBe('AT_RISK');
    expect(computeObjectiveStatus({ progress: 0.1, elapsed: 0.5 })).toBe('OFF_TRACK');
    expect(computeObjectiveStatus({ progress: 0.5, elapsed: 0.5, confidences: [5, 6] })).toBe('AT_RISK');
    expect(computeObjectiveStatus({ progress: 0.5, elapsed: 0.5, confidences: [2, 3] })).toBe('OFF_TRACK');
  });
  it('cycle elapsed in KST', () => {
    expect(cycleElapsed('2027-01-01', '2027-03-31', new Date('2026-12-01T00:00:00Z'))).toBe(0);
    expect(cycleElapsed('2027-01-01', '2027-03-31', new Date('2027-05-01T00:00:00Z'))).toBe(1);
    const mid = cycleElapsed('2027-01-01', '2027-01-02', new Date('2027-01-01T15:00:00Z'));
    expect(mid).toBeGreaterThan(0.49);
    expect(mid).toBeLessThan(0.51);
  });
  it('percent, check-in staleness and alignment rule', () => {
    expect(toPercent(0.666)).toBe(67);
    const now = new Date('2027-01-15T00:00:00Z');
    expect(needsCheckIn(null, '2027-01-01T00:00:00Z', now)).toBe(true);
    expect(needsCheckIn('2027-01-10T00:00:00Z', '2027-01-01T00:00:00Z', now)).toBe(false);
    expect(needsCheckIn('2027-01-08T00:00:00Z', '2027-01-01T00:00:00Z', now)).toBe(true);
    expect(canAlign('COMPANY', 'PERSONAL')).toBe(true);
    expect(canAlign('TEAM', 'TEAM')).toBe(true);
    expect(canAlign('PERSONAL', 'TEAM')).toBe(false);
  });
});
