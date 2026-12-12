/**
 * 목표·성과 관리(OKR) 진행률 계산 — 서버(API)와 화면(Web)이 같은 규칙을 쓰도록 순수 함수로 둔다.
 * 진행률은 0~1 사이 비율(fraction)로 계산하고, 화면 표시용 백분율은 toPercent() 로 변환한다.
 */

export const GOAL_METRIC_TYPES = ['NUMBER', 'PERCENT', 'CURRENCY', 'BOOLEAN', 'MILESTONE', 'LINKED_TASKS'] as const;
export type GoalMetricType = (typeof GOAL_METRIC_TYPES)[number];

export const GOAL_METRIC_LABELS: Record<GoalMetricType, string> = {
  NUMBER: '숫자', PERCENT: '비율(%)', CURRENCY: '금액', BOOLEAN: '달성 여부', MILESTONE: '단계(마일스톤)', LINKED_TASKS: '연결된 업무 완료율',
};

export const OBJECTIVE_LEVELS = ['COMPANY', 'TEAM', 'PERSONAL'] as const;
export type ObjectiveLevel = (typeof OBJECTIVE_LEVELS)[number];
export const OBJECTIVE_LEVEL_LABELS: Record<ObjectiveLevel, string> = { COMPANY: '회사', TEAM: '팀', PERSONAL: '개인' };

export const OBJECTIVE_STATUSES = ['ON_TRACK', 'AT_RISK', 'OFF_TRACK', 'DONE', 'CANCELED'] as const;
export type ObjectiveStatus = (typeof OBJECTIVE_STATUSES)[number];
export const OBJECTIVE_STATUS_LABELS: Record<ObjectiveStatus, string> = {
  ON_TRACK: '순조로움', AT_RISK: '주의', OFF_TRACK: '위험', DONE: '완료', CANCELED: '취소',
};

export const OBJECTIVE_VISIBILITIES = ['PUBLIC', 'TEAM', 'PRIVATE'] as const;
export type ObjectiveVisibility = (typeof OBJECTIVE_VISIBILITIES)[number];
export const OBJECTIVE_VISIBILITY_LABELS: Record<ObjectiveVisibility, string> = { PUBLIC: '전체 공개', TEAM: '부서 공개', PRIVATE: '비공개' };

export const GOAL_CYCLE_STATUSES = ['PLANNING', 'ACTIVE', 'CLOSED'] as const;
export type GoalCycleStatus = (typeof GOAL_CYCLE_STATUSES)[number];
export const GOAL_CYCLE_STATUS_LABELS: Record<GoalCycleStatus, string> = { PLANNING: '계획', ACTIVE: '진행 중', CLOSED: '마감' };

type Num = number | string | null | undefined;

const toNum = (v: Num): number => {
  if (v === null || v === undefined || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

export interface KeyResultProgressInput {
  metricType: GoalMetricType;
  startValue?: Num;
  targetValue?: Num;
  currentValue?: Num;
  /** LINKED_TASKS: 연결된 업무(직접 연결 + 연결된 프로젝트의 업무) 중 완료 수 / 전체 수 */
  linkedDone?: number;
  linkedTotal?: number;
}

/**
 * 핵심 결과(KR) 진행률 (0~1).
 * - NUMBER·PERCENT·CURRENCY: (현재-시작)/(목표-시작) 를 0~1 로 자른다. 목표가 시작보다 작으면(감소 목표) 같은 식이 그대로 성립한다.
 *   목표 = 시작이면 현재가 목표에 도달(감소 목표 포함)했는지로 0 또는 1.
 * - BOOLEAN: 현재 값이 0 이 아니면 달성(1), 아니면 0.
 * - MILESTONE: 완료한 단계 수(정수로 내림) / 전체 단계 수 — 시작 값은 무시한다(0 단계부터).
 * - LINKED_TASKS: 연결된 업무 완료 비율. 연결된 업무가 없으면 0.
 */
export function keyResultProgress(kr: KeyResultProgressInput): number {
  switch (kr.metricType) {
    case 'BOOLEAN':
      return toNum(kr.currentValue) !== 0 ? 1 : 0;
    case 'MILESTONE': {
      const target = Math.floor(toNum(kr.targetValue));
      if (target <= 0) return 0;
      return clamp01(Math.floor(toNum(kr.currentValue)) / target);
    }
    case 'LINKED_TASKS': {
      const total = kr.linkedTotal ?? 0;
      return total > 0 ? clamp01((kr.linkedDone ?? 0) / total) : 0;
    }
    default: {
      const start = toNum(kr.startValue);
      const target = toNum(kr.targetValue);
      const current = toNum(kr.currentValue);
      if (target === start) return current === target ? 1 : 0;
      return clamp01((current - start) / (target - start));
    }
  }
}

export interface WeightedProgress {
  progress: number;
  weight?: Num;
}

/** 목표 진행률 = KR 진행률의 가중 평균 (가중치 0 이하는 제외). KR 이 없으면 0 */
export function weightedProgress(items: WeightedProgress[]): number {
  let sum = 0;
  let w = 0;
  for (const it of items) {
    const weight = it.weight === undefined || it.weight === null ? 1 : toNum(it.weight);
    if (weight <= 0) continue;
    sum += clamp01(it.progress) * weight;
    w += weight;
  }
  return w > 0 ? sum / w : 0;
}

export interface RollupNode {
  id: string;
  /** 자기 KR 로 계산한 진행률 */
  progress: number;
  /** 자기 KR 이 하나라도 있는지 (없으면 하위 목표 롤업을 대표 진행률로 쓴다) */
  hasKeyResults: boolean;
  status?: ObjectiveStatus | string;
  children?: RollupNode[];
}

/**
 * 정렬(aligned) 하위 목표 롤업 — 표시 전용.
 * 하위 목표마다 '대표 진행률'(자기 KR 이 있으면 자기 진행률, 없으면 그 하위 롤업)을 구해 단순 평균한다.
 * 취소된 하위 목표는 제외한다. 하위가 없으면 null.
 */
export function rollupProgress(node: RollupNode): number | null {
  const kids = (node.children ?? []).filter((c) => c.status !== 'CANCELED');
  if (!kids.length) return null;
  const values = kids.map((c) => effectiveProgress(c));
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** 목표의 대표 진행률: 자기 KR 이 있으면 그 값, 없으면 하위 롤업(없으면 0) */
export function effectiveProgress(node: RollupNode): number {
  if (node.hasKeyResults) return clamp01(node.progress);
  return rollupProgress(node) ?? 0;
}

/** 주기 경과 비율 (0~1). 날짜는 YYYY-MM-DD 또는 Date */
export function cycleElapsed(start: string | Date, end: string | Date, now: Date = new Date()): number {
  const s = new Date(typeof start === 'string' ? `${start.slice(0, 10)}T00:00:00+09:00` : start).getTime();
  const e = new Date(typeof end === 'string' ? `${end.slice(0, 10)}T23:59:59+09:00` : end).getTime();
  if (!(e > s)) return 1;
  return clamp01((now.getTime() - s) / (e - s));
}

export interface StatusInput {
  progress: number;
  /** 주기 경과 비율 (0~1) */
  elapsed: number;
  /** KR 별 최신 체크인 자신감(1~10) — 없으면 생략 */
  confidences?: number[];
}

/**
 * 자동 상태 판정.
 * - 진행률 100% → DONE
 * - 기대 진행률(=경과 비율) 대비 실제 진행률: 70% 이상 ON_TRACK, 40% 이상 AT_RISK, 그 밖 OFF_TRACK
 *   (주기 초반 10% 이전에는 진행률로 판단하지 않는다)
 * - 최신 자신감 평균이 3 이하면 OFF_TRACK, 6 이하면 최소 AT_RISK
 */
export function computeObjectiveStatus(input: StatusInput): ObjectiveStatus {
  const p = clamp01(input.progress);
  if (p >= 1) return 'DONE';
  let status: ObjectiveStatus = 'ON_TRACK';
  const elapsed = clamp01(input.elapsed);
  if (elapsed >= 0.1) {
    const ratio = p / elapsed;
    status = ratio >= 0.7 ? 'ON_TRACK' : ratio >= 0.4 ? 'AT_RISK' : 'OFF_TRACK';
  }
  const conf = (input.confidences ?? []).filter((c) => Number.isFinite(c));
  if (conf.length) {
    const avg = conf.reduce((a, b) => a + b, 0) / conf.length;
    if (avg <= 3) status = 'OFF_TRACK';
    else if (avg <= 6 && status === 'ON_TRACK') status = 'AT_RISK';
  }
  return status;
}

/** 0~1 → 0~100 정수 백분율 */
export const toPercent = (fraction: number): number => Math.round(clamp01(fraction) * 100);

/** 체크인 필요 여부: 마지막 체크인(없으면 KR 생성 시각)이 days 일 이상 지났는지 */
export function needsCheckIn(lastCheckInAt: string | Date | null | undefined, createdAt: string | Date, now: Date = new Date(), days = 7): boolean {
  const base = new Date(lastCheckInAt ?? createdAt).getTime();
  return now.getTime() - base >= days * 86_400_000;
}

/** 수준(회사 → 팀 → 개인) 정렬 규칙: 상위 목표의 수준은 하위와 같거나 더 높아야 한다 */
const LEVEL_RANK: Record<ObjectiveLevel, number> = { COMPANY: 0, TEAM: 1, PERSONAL: 2 };
export function canAlign(parent: ObjectiveLevel, child: ObjectiveLevel): boolean {
  return LEVEL_RANK[parent] <= LEVEL_RANK[child];
}
