import type { Today } from './common';

/** 홈 출퇴근 위젯 상태 (순수 함수 — 단위 테스트 대상) */
export type ClockStatus =
  | { kind: 'before'; action: 'in' }
  | { kind: 'open-yesterday'; since: string; action: 'out' }
  | { kind: 'working'; since: string; minutes: number; action: 'out' }
  | { kind: 'done'; inAt: string; outAt: string; minutes: number; action: null };

export function clockStatus(t: Pick<Today, 'record' | 'openYesterday' | 'metrics'>, now: Date): ClockStatus {
  const inAt = t.record?.clockInAt ?? null;
  const outAt = t.record?.clockOutAt ?? null;
  if (inAt && outAt) return { kind: 'done', inAt, outAt, minutes: t.metrics.workMinutes, action: null };
  if (inAt) return { kind: 'working', since: inAt, minutes: Math.max(0, Math.round((now.getTime() - new Date(inAt).getTime()) / 60_000)), action: 'out' };
  // 어제 출근하고 퇴근을 안 찍은 경우: 지금 퇴근하면 어제 근무로 기록된다
  if (t.openYesterday?.clockInAt && !t.openYesterday.clockOutAt) return { kind: 'open-yesterday', since: t.openYesterday.clockInAt, action: 'out' };
  return { kind: 'before', action: 'in' };
}
