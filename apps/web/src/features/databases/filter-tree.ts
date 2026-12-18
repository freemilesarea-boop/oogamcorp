import { NO_VALUE_OPERATORS, isFilterGroup, type Filter, type FilterGroup, type FilterNode, type RelativeValue } from './types';

/** 필터 그룹 최대 중첩 깊이 (서버 MAX_FILTER_DEPTH 와 동일: 최상위 → 그룹 → 그룹) */
export const MAX_FILTER_DEPTH = 2;

const isRelative = (v: unknown): v is RelativeValue => !!v && typeof v === 'object' && typeof (v as RelativeValue).relative === 'string';

/** 값이 채워진 조건인지 (비교 값 불필요 연산자 포함) */
export function isCompleteFilter(f: Filter): boolean {
  if (NO_VALUE_OPERATORS.includes(f.operator)) return true;
  if (f.value === undefined || f.value === null || f.value === '') return false;
  if (isRelative(f.value) && (f.value.relative === 'past_days' || f.value.relative === 'next_days')) {
    return typeof f.value.days === 'number' && Number.isInteger(f.value.days) && f.value.days >= 1 && f.value.days <= 366;
  }
  return true;
}

/** 서버로 보낼 조건만 남김: 미완성 조건·빈 그룹 제거 (재귀) */
export function pruneFilters(nodes: FilterNode[] | undefined): FilterNode[] {
  const out: FilterNode[] = [];
  for (const n of nodes ?? []) {
    if (isFilterGroup(n)) {
      const filters = pruneFilters(n.filters);
      if (filters.length) out.push({ mode: n.mode, filters });
    } else if (isCompleteFilter(n)) {
      out.push(n);
    }
  }
  return out;
}

/** 완성된 조건 수 (그룹 안 포함) */
export function countFilters(nodes: FilterNode[] | undefined): number {
  return (nodes ?? []).reduce((n, x) => n + (isFilterGroup(x) ? countFilters(x.filters) : isCompleteFilter(x) ? 1 : 0), 0);
}

/** 경로(인덱스 배열)의 노드를 바꾼 새 트리. next 가 null 이면 삭제 */
export function updateAt(nodes: FilterNode[], path: number[], next: FilterNode | null): FilterNode[] {
  const [i, ...rest] = path;
  if (rest.length === 0) {
    return next === null ? nodes.filter((_, j) => j !== i) : nodes.map((x, j) => (j === i ? next : x));
  }
  return nodes.map((x, j) => {
    if (j !== i || !isFilterGroup(x)) return x;
    return { ...x, filters: updateAt(x.filters, rest, next) } as FilterGroup;
  });
}

/** 현재 깊이(최상위 = 0)에서 하위 그룹을 더 만들 수 있는지 */
export const canAddGroup = (depth: number) => depth < MAX_FILTER_DEPTH;

const PREFILL_TYPES = ['SELECT', 'STATUS', 'TEXT', 'URL', 'EMAIL', 'PHONE', 'NUMBER'];

/**
 * 필터가 걸린 뷰에서 새 항목을 만들 때 미리 채울 값.
 * 최상위 '같음(equals)' 조건만 사용 — 새 항목이 지금 보고 있는 뷰에 그대로 보이도록.
 * OR 모드(조건 2개 이상)는 어느 값을 넣을지 알 수 없어 채우지 않는다.
 */
export function prefillFromFilters(
  nodes: FilterNode[] | undefined,
  mode: 'and' | 'or' | undefined,
  properties: { id: string; type: string }[],
): Record<string, unknown> {
  const top = pruneFilters(nodes);
  if (mode === 'or' && top.length > 1) return {};
  const out: Record<string, unknown> = {};
  for (const n of top) {
    if (isFilterGroup(n) || n.operator !== 'equals') continue;
    const p = properties.find((x) => x.id === n.propertyId);
    if (!p || !PREFILL_TYPES.includes(p.type) || n.propertyId in out) continue;
    if (p.type === 'NUMBER') {
      const num = typeof n.value === 'number' ? n.value : Number(n.value);
      if (Number.isFinite(num)) out[n.propertyId] = num;
    } else if (typeof n.value === 'string') {
      out[n.propertyId] = n.value;
    }
  }
  return out;
}
