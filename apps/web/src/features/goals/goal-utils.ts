/** 목표 화면 공용 도우미 (React 의존 없음) */
import { toPercent, type GoalCycleStatus, type GoalMetricType, type ObjectiveStatus } from '@oogam/shared';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'muted';

export const STATUS_TONE: Record<ObjectiveStatus, Tone> = {
  ON_TRACK: 'success', AT_RISK: 'warning', OFF_TRACK: 'danger', DONE: 'info', CANCELED: 'muted',
};

/** 진행률 막대 색 (상태 기준) */
export const STATUS_BAR: Record<ObjectiveStatus, string> = {
  ON_TRACK: 'bg-green-600', AT_RISK: 'bg-amber-500', OFF_TRACK: 'bg-red-600', DONE: 'bg-blue-600', CANCELED: 'bg-gray-400',
};

export const CYCLE_TONE: Record<GoalCycleStatus, Tone> = { PLANNING: 'muted', ACTIVE: 'success', CLOSED: 'info' };

/** 숫자 문자열을 보기 좋게 (불필요한 소수점 0 제거, 천 단위 구분) */
export function formatValue(v: string | number | null | undefined, unit?: string | null): string {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return String(v ?? '');
  const s = n.toLocaleString('ko-KR', { maximumFractionDigits: 4 });
  return unit ? `${s}${unit === '%' ? '' : ' '}${unit}` : s;
}

/** KR 현재 상태 한 줄 요약 */
export function krValueLabel(kr: { metricType: GoalMetricType; startValue: string; targetValue: string; currentValue: string; unit: string | null; linked: { done: number; total: number } | null }): string {
  switch (kr.metricType) {
    case 'BOOLEAN':
      return Number(kr.currentValue) !== 0 ? '달성' : '미달성';
    case 'MILESTONE':
      return `${Math.floor(Number(kr.currentValue))} / ${Math.floor(Number(kr.targetValue))} 단계`;
    case 'LINKED_TASKS':
      return kr.linked ? `업무 ${kr.linked.done} / ${kr.linked.total} 완료` : '연결된 업무 없음';
    default: {
      const unit = kr.metricType === 'PERCENT' ? kr.unit ?? '%' : kr.unit;
      return `${formatValue(kr.currentValue, unit)} (목표 ${formatValue(kr.targetValue, unit)}, 시작 ${formatValue(kr.startValue, unit)})`;
    }
  }
}

/** 체크인 기록 → 스파크라인 데이터 (오래된 순, 진행률 %) */
export function sparklineData(checkIns: { progress: number; createdAt: string }[]): { at: string; value: number }[] {
  return [...checkIns]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => ({ at: c.createdAt.slice(0, 10), value: toPercent(c.progress) }));
}

/** 자신감 1~10 → 표시 색 */
export function confidenceTone(c: number | null | undefined): Tone {
  if (c === null || c === undefined) return 'muted';
  return c <= 3 ? 'danger' : c <= 6 ? 'warning' : 'success';
}

/** 체크인 폼 값 검증 (서버와 같은 형식). 오류 메시지 또는 null */
export function validateCheckInValue(metric: GoalMetricType, raw: string): string | null {
  if (metric === 'LINKED_TASKS') return null;
  const v = raw.trim();
  if (!v) return '현재 값을 입력하세요.';
  if (!/^-?\d{1,14}(\.\d{1,4})?$/.test(v.replace(/,/g, ''))) return '숫자(소수점 4자리까지)를 입력하세요.';
  if (metric === 'BOOLEAN' && v !== '0' && v !== '1') return '달성 여부를 선택하세요.';
  return null;
}

export const pct = (fraction: number | null | undefined) => `${toPercent(fraction ?? 0)}%`;
