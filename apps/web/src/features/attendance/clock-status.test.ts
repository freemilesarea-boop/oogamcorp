import { describe, expect, it } from 'vitest';
import { clockStatus } from './clock-status';
import type { DayMetrics, Rec } from './common';

const metrics = { workMinutes: 0 } as DayMetrics;
const rec = (r: Partial<Rec>): Rec => ({ workDate: '2026-12-11', clockInAt: null, clockOutAt: null, clockInOffice: true, clockOutOffice: true, adjusted: false, note: null, ...r });

describe('clockStatus', () => {
  const now = new Date('2026-12-11T03:30:00Z'); // KST 12:30

  it('기록이 없으면 출근 전', () => {
    expect(clockStatus({ record: null, openYesterday: null, metrics }, now)).toEqual({ kind: 'before', action: 'in' });
    expect(clockStatus({ record: rec({}), openYesterday: null, metrics }, now).kind).toBe('before');
  });

  it('출근만 했으면 근무 중 + 경과 분', () => {
    const s = clockStatus({ record: rec({ clockInAt: '2026-12-11T00:00:00Z' }), openYesterday: null, metrics }, now);
    expect(s).toMatchObject({ kind: 'working', since: '2026-12-11T00:00:00Z', minutes: 210, action: 'out' });
  });

  it('퇴근까지 했으면 완료 (근무 시간은 서버 계산값)', () => {
    const s = clockStatus({ record: rec({ clockInAt: '2026-12-11T00:00:00Z', clockOutAt: '2026-12-11T09:00:00Z' }), openYesterday: null, metrics: { ...metrics, workMinutes: 480 } }, now);
    expect(s).toEqual({ kind: 'done', inAt: '2026-12-11T00:00:00Z', outAt: '2026-12-11T09:00:00Z', minutes: 480, action: null });
  });

  it('어제 퇴근 누락이면 퇴근 버튼', () => {
    const s = clockStatus({ record: null, openYesterday: rec({ workDate: '2026-12-10', clockInAt: '2026-12-10T00:00:00Z' }), metrics }, now);
    expect(s).toEqual({ kind: 'open-yesterday', since: '2026-12-10T00:00:00Z', action: 'out' });
  });
});
