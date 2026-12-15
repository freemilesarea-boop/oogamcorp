import { BadRequestException } from '@nestjs/common';
import type { DbPropertyType, DbViewType } from '@prisma/client';
import { cfg, effType, isIsoDate, STATUS_GROUPS, type PropLike } from './schema';

/**
 * 행 필터/정렬/그룹 엔진 + 뷰 설정 검증.
 * 현재는 DB 단위로 행을 읽어 서버 메모리에서 평가한다(데이터베이스당 수천 행 규모 전제).
 * 대규모 확장 시 동일 연산자를 JSONB 조건(SQL)으로 컴파일하도록 교체한다.
 */

export const OPERATORS: Record<string, string[]> = {
  TITLE: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'],
  TEXT: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'],
  URL: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
  EMAIL: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'],
  PHONE: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'],
  NUMBER: ['equals', 'not_equals', 'gt', 'gte', 'lt', 'lte', 'is_empty', 'is_not_empty'],
  SELECT: ['equals', 'not_equals', 'is_empty', 'is_not_empty'],
  STATUS: ['equals', 'not_equals', 'in_group', 'not_in_group', 'is_empty', 'is_not_empty'],
  MULTI_SELECT: ['contains', 'not_contains', 'is_empty', 'is_not_empty'],
  PERSON: ['contains', 'not_contains', 'equals', 'is_empty', 'is_not_empty'],
  RELATION: ['contains', 'not_contains', 'is_empty', 'is_not_empty'],
  FILE: ['is_empty', 'is_not_empty'],
  CHECKBOX: ['is_checked', 'is_not_checked'],
  DATE: ['equals', 'before', 'after', 'on_or_before', 'on_or_after', 'is_empty', 'is_not_empty'],
};
const NO_VALUE = ['is_empty', 'is_not_empty', 'is_checked', 'is_not_checked'];
export const GROUPABLE: DbPropertyType[] = ['SELECT', 'STATUS', 'PERSON', 'CHECKBOX', 'CREATED_BY', 'LAST_EDITED_BY'];
export const SYSTEM_SORT_FIELDS = ['createdAt', 'updatedAt', 'position'] as const;
/** 필터 그룹 최대 중첩 깊이 (최상위 목록 → 그룹 → 그룹) */
export const MAX_FILTER_DEPTH = 2;
/** 그룹 포함 전체 조건 수 상한 */
export const MAX_FILTER_LEAVES = 50;

/** 상대 날짜 (한국 시간 기준) */
export const RELATIVE_DATES = ['today', 'yesterday', 'tomorrow', 'this_week', 'last_week', 'next_week', 'this_month', 'last_month', 'next_month', 'past_days', 'next_days'] as const;
export type RelativeDate = (typeof RELATIVE_DATES)[number];
export interface RelativeValue { relative: RelativeDate; days?: number }

export interface Filter { propertyId: string; operator: string; value?: unknown }
export interface FilterGroup { mode: 'and' | 'or'; filters: FilterNode[] }
export type FilterNode = Filter | FilterGroup;
export interface Sort { propertyId: string; direction: 'asc' | 'desc' }
export interface ViewConfig {
  filters?: FilterNode[];
  filterMode?: 'and' | 'or';
  sorts?: Sort[];
  groupBy?: string | null;
  visibleProperties?: string[];
  datePropertyId?: string | null;
  propertyWidths?: Record<string, number>;
}
export interface RowLike {
  id: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  createdById?: string;
  updatedById?: string | null;
  number?: number;
  cells: Record<string, unknown>;
}
/** 필터 평가 문맥: "나"(me) 치환·상대 날짜 기준 시각 */
export interface FilterCtx { userId?: string; now?: Date }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const isGroup = (n: unknown): n is FilterGroup => isObj(n) && Array.isArray(n.filters);
const isRelative = (v: unknown): v is RelativeValue => isObj(v) && typeof v.relative === 'string';

function validateRelative(v: unknown, path: string): RelativeValue {
  if (!isObj(v)) throw new BadRequestException(`${path}: 상대 날짜 형식이 올바르지 않습니다.`);
  const { relative, days, ...rest } = v;
  if (Object.keys(rest).length) throw new BadRequestException(`${path}: 허용되지 않는 필드가 있습니다.`);
  if (typeof relative !== 'string' || !(RELATIVE_DATES as readonly string[]).includes(relative)) throw new BadRequestException(`${path}.relative: 지원하지 않는 상대 날짜입니다.`);
  if (relative === 'past_days' || relative === 'next_days') {
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 366) throw new BadRequestException(`${path}.days: 1~366 사이 정수여야 합니다.`);
    return { relative: relative as RelativeDate, days };
  }
  if (days !== undefined) throw new BadRequestException(`${path}.days: 지난/다음 N일에서만 쓸 수 있습니다.`);
  return { relative: relative as RelativeDate };
}

/** 필터 1건 검증 (속성/연산자/값 형태) */
export function validateFilter(f: unknown, props: Map<string, PropLike>, path: string): Filter {
  if (!isObj(f)) throw new BadRequestException(`${path}: 필터 형식이 올바르지 않습니다.`);
  const { propertyId, operator, value, ...rest } = f;
  if (Object.keys(rest).length) throw new BadRequestException(`${path}: 허용되지 않는 필드가 있습니다.`);
  if (typeof propertyId !== 'string' || !props.has(propertyId)) throw new BadRequestException(`${path}.propertyId: 존재하지 않는 속성입니다.`);
  const prop = props.get(propertyId)!;
  const t = effType(prop);
  const ops = OPERATORS[t] ?? [];
  if (typeof operator !== 'string' || !ops.includes(operator)) {
    throw new BadRequestException(`${path}.operator: ${prop.name}(${t}) 속성은 ${ops.join(', ')} 연산자만 지원합니다.`);
  }
  if (NO_VALUE.includes(operator)) return { propertyId, operator };
  if (value === undefined || value === null || value === '') throw new BadRequestException(`${path}.value: 비교 값이 필요합니다.`);
  if (t === 'NUMBER' && (typeof value !== 'number' || !Number.isFinite(value))) throw new BadRequestException(`${path}.value: 숫자여야 합니다.`);
  if (t === 'DATE') {
    if (isRelative(value)) return { propertyId, operator, value: validateRelative(value, `${path}.value`) };
    if (!isIsoDate(value)) throw new BadRequestException(`${path}.value: ISO 날짜 또는 { relative } 상대 날짜여야 합니다.`);
  }
  if (t === 'STATUS' && (operator === 'in_group' || operator === 'not_in_group') && !(STATUS_GROUPS as readonly unknown[]).includes(value)) {
    throw new BadRequestException(`${path}.value: todo, in_progress, complete 중 하나여야 합니다.`);
  }
  if (['TITLE', 'TEXT', 'URL', 'EMAIL', 'PHONE', 'SELECT', 'STATUS', 'MULTI_SELECT', 'PERSON', 'RELATION'].includes(t) && (typeof value !== 'string' || value.length > 500)) {
    throw new BadRequestException(`${path}.value: 500자 이하 문자열이어야 합니다.`);
  }
  return { propertyId, operator, value };
}

/** 필터 목록 검증 (그룹 중첩 MAX_FILTER_DEPTH 단계까지) */
export function validateFilters(list: unknown, props: Map<string, PropLike>, path: string, depth = 0, counter = { n: 0 }): FilterNode[] {
  if (!Array.isArray(list) || list.length > 30) throw new BadRequestException(`${path}: 최대 30개의 배열이어야 합니다.`);
  return list.map((f, i) => {
    const p = `${path}[${i}]`;
    if (isGroup(f)) {
      if (depth >= MAX_FILTER_DEPTH) throw new BadRequestException(`${p}: 필터 그룹은 ${MAX_FILTER_DEPTH}단계까지만 중첩할 수 있습니다.`);
      const { mode, filters, ...rest } = f as unknown as Record<string, unknown>;
      if (Object.keys(rest).length) throw new BadRequestException(`${p}: 허용되지 않는 필드가 있습니다.`);
      if (mode !== 'and' && mode !== 'or') throw new BadRequestException(`${p}.mode: and 또는 or 여야 합니다.`);
      return { mode, filters: validateFilters(filters, props, `${p}.filters`, depth + 1, counter) };
    }
    counter.n += 1;
    if (counter.n > MAX_FILTER_LEAVES) throw new BadRequestException(`${path}: 필터 조건은 모두 합쳐 ${MAX_FILTER_LEAVES}개까지입니다.`);
    return validateFilter(f, props, p);
  });
}

export function validateSort(s: unknown, props: Map<string, PropLike>, path: string): Sort {
  if (!isObj(s)) throw new BadRequestException(`${path}: 정렬 형식이 올바르지 않습니다.`);
  const { propertyId, direction, ...rest } = s;
  if (Object.keys(rest).length) throw new BadRequestException(`${path}: 허용되지 않는 필드가 있습니다.`);
  const ok = typeof propertyId === 'string' && (props.has(propertyId) || (SYSTEM_SORT_FIELDS as readonly string[]).includes(propertyId));
  if (!ok) throw new BadRequestException(`${path}.propertyId: 정렬할 수 없는 속성입니다.`);
  if (direction !== 'asc' && direction !== 'desc') throw new BadRequestException(`${path}.direction: asc 또는 desc 여야 합니다.`);
  return { propertyId: propertyId as string, direction };
}

export function parseJsonParam(raw: string | undefined, name: string): unknown[] | undefined {
  if (raw === undefined || raw === '') return undefined;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new BadRequestException(`${name}: JSON 형식이 올바르지 않습니다.`);
  }
  if (!Array.isArray(v) || v.length > 30) throw new BadRequestException(`${name}: 최대 30개 항목의 배열이어야 합니다.`);
  return v;
}

/** 뷰 설정 검증 (공유 뷰/개인 설정 공통) */
export function validateViewConfig(raw: Record<string, unknown> | undefined, props: PropLike[], viewType?: DbViewType): ViewConfig {
  const c = raw ?? {};
  const map = new Map(props.map((p) => [p.id, p]));
  const allowed = ['filters', 'filterMode', 'sorts', 'groupBy', 'visibleProperties', 'datePropertyId', 'propertyWidths'];
  for (const k of Object.keys(c)) if (!allowed.includes(k)) throw new BadRequestException(`config.${k}: 지원하지 않는 뷰 설정입니다.`);
  const out: ViewConfig = {};
  if (c.filters !== undefined) out.filters = validateFilters(c.filters, map, 'config.filters');
  if (c.filterMode !== undefined) {
    if (c.filterMode !== 'and' && c.filterMode !== 'or') throw new BadRequestException('config.filterMode: and 또는 or 여야 합니다.');
    out.filterMode = c.filterMode;
  }
  if (c.sorts !== undefined) {
    if (!Array.isArray(c.sorts) || c.sorts.length > 10) throw new BadRequestException('config.sorts: 최대 10개의 배열이어야 합니다.');
    out.sorts = c.sorts.map((s, i) => validateSort(s, map, `config.sorts[${i}]`));
  }
  if (c.groupBy !== undefined && c.groupBy !== null) {
    const p = typeof c.groupBy === 'string' ? map.get(c.groupBy) : undefined;
    if (!p || !GROUPABLE.includes(p.type)) throw new BadRequestException('config.groupBy: 선택/상태/사람/체크박스 속성만 그룹 기준이 될 수 있습니다.');
    out.groupBy = p.id;
  } else if (c.groupBy === null) out.groupBy = null;
  if (c.visibleProperties !== undefined) {
    if (!Array.isArray(c.visibleProperties) || c.visibleProperties.some((id) => typeof id !== 'string' || !map.has(id))) {
      throw new BadRequestException('config.visibleProperties: 존재하는 속성 ID 배열이어야 합니다.');
    }
    out.visibleProperties = [...new Set(c.visibleProperties as string[])];
  }
  if (c.datePropertyId !== undefined && c.datePropertyId !== null) {
    const p = typeof c.datePropertyId === 'string' ? map.get(c.datePropertyId) : undefined;
    if (!p || effType(p) !== 'DATE') throw new BadRequestException('config.datePropertyId: 날짜 속성이어야 합니다.');
    out.datePropertyId = p.id;
  } else if (c.datePropertyId === null) out.datePropertyId = null;
  if (c.propertyWidths !== undefined) {
    if (!isObj(c.propertyWidths)) throw new BadRequestException('config.propertyWidths: 객체여야 합니다.');
    const w: Record<string, number> = {};
    for (const [k, v] of Object.entries(c.propertyWidths)) {
      if (!map.has(k) || typeof v !== 'number' || v < 40 || v > 1200) throw new BadRequestException('config.propertyWidths: 속성별 40~1200 숫자여야 합니다.');
      w[k] = Math.round(v);
    }
    out.propertyWidths = w;
  }
  if (viewType === 'BOARD' && out.groupBy) {
    // 보드는 그룹 기준이 필수는 아니지만, 지정 시 그룹 가능한 속성이어야 한다 (위에서 검증)
  }
  return out;
}

/** 저장된 설정 중 삭제된 속성을 가리키는 항목 제거 (조회 시 안전하게 적용) */
export function sanitizeViewConfig(raw: unknown, props: PropLike[]): ViewConfig {
  const c = isObj(raw) ? raw : {};
  const map = new Map(props.map((p) => [p.id, p]));
  const clean = (list: unknown[], depth: number): FilterNode[] => list.flatMap((f): FilterNode[] => {
    if (isGroup(f)) return depth < MAX_FILTER_DEPTH ? [{ mode: f.mode === 'or' ? 'or' : 'and', filters: clean(f.filters, depth + 1) }] : [];
    return isObj(f) && typeof f.propertyId === 'string' && map.has(f.propertyId) && (OPERATORS[effType(map.get(f.propertyId)!)] ?? []).includes(f.operator as string) ? [f as unknown as Filter] : [];
  });
  const filters = Array.isArray(c.filters) ? clean(c.filters, 0) : undefined;
  const sorts = Array.isArray(c.sorts) ? (c.sorts as Sort[]).filter((s) => isObj(s) && (map.has(s.propertyId) || (SYSTEM_SORT_FIELDS as readonly string[]).includes(s.propertyId))) : undefined;
  return {
    ...(c as ViewConfig),
    filters,
    sorts,
    groupBy: typeof c.groupBy === 'string' && map.has(c.groupBy) ? c.groupBy : null,
    datePropertyId: typeof c.datePropertyId === 'string' && map.has(c.datePropertyId) ? c.datePropertyId : null,
    visibleProperties: Array.isArray(c.visibleProperties) ? (c.visibleProperties as string[]).filter((id) => map.has(id)) : undefined,
  };
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const dayOf = (s: string) => s.slice(0, 10);
const KST_OFFSET_MS = 9 * 3600_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** 순간(Date)의 한국 날짜 YYYY-MM-DD */
export function kstDay(d: Date): string {
  return new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}
/** 저장된 날짜 값의 한국 날짜 (날짜만 있으면 그대로, 시각이 있으면 KST 로 환산) */
export function valueDay(start: string): string {
  if (DATE_ONLY.test(start)) return start;
  const t = Date.parse(start);
  return Number.isNaN(t) ? dayOf(start) : kstDay(new Date(t));
}
function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
function monthRange(day: string, delta: number): { from: string; to: string } {
  const [y, m] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + delta, 1));
  const last = new Date(Date.UTC(y, m + delta, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/** 상대 날짜 → 한국 날짜 구간 [from, to] (양 끝 포함). 주는 월요일 시작 */
export function resolveRelative(v: RelativeValue, now: Date = new Date()): { from: string; to: string } {
  const today = kstDay(now);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, -((dow + 6) % 7));
  switch (v.relative) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const d = addDays(today, -1); return { from: d, to: d }; }
    case 'tomorrow': { const d = addDays(today, 1); return { from: d, to: d }; }
    case 'this_week': return { from: monday, to: addDays(monday, 6) };
    case 'last_week': return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case 'next_week': return { from: addDays(monday, 7), to: addDays(monday, 13) };
    case 'this_month': return monthRange(today, 0);
    case 'last_month': return monthRange(today, -1);
    case 'next_month': return monthRange(today, 1);
    case 'past_days': return { from: addDays(today, -(v.days ?? 7)), to: today };
    case 'next_days': return { from: today, to: addDays(today, v.days ?? 7) };
  }
}

function matches(row: RowLike, f: Filter, prop: PropLike, ctx: FilterCtx): boolean {
  const v = row.cells[f.propertyId];
  switch (f.operator) {
    case 'is_empty': return isEmpty(v);
    case 'is_not_empty': return !isEmpty(v);
    case 'is_checked': return v === true;
    case 'is_not_checked': return v !== true;
  }
  const t = effType(prop);
  if (t === 'DATE') {
    const start = (v as { start?: string } | undefined)?.start;
    if (!start) return false;
    if (isRelative(f.value)) {
      const { from, to } = resolveRelative(f.value, ctx.now);
      const d = valueDay(start);
      switch (f.operator) {
        case 'equals': return d >= from && d <= to;
        case 'before': return d < from;
        case 'after': return d > to;
        case 'on_or_before': return d <= to;
        case 'on_or_after': return d >= from;
      }
      return false;
    }
    const a = Date.parse(start);
    const b = Date.parse(f.value as string);
    switch (f.operator) {
      case 'equals': return dayOf(start) === dayOf(f.value as string);
      case 'before': return a < b;
      case 'after': return a > b;
      case 'on_or_before': return a <= b || dayOf(start) === dayOf(f.value as string);
      case 'on_or_after': return a >= b || dayOf(start) === dayOf(f.value as string);
    }
    return false;
  }
  if (t === 'NUMBER') {
    if (typeof v !== 'number') return f.operator === 'not_equals';
    const n = f.value as number;
    switch (f.operator) {
      case 'equals': return v === n;
      case 'not_equals': return v !== n;
      case 'gt': return v > n;
      case 'gte': return v >= n;
      case 'lt': return v < n;
      case 'lte': return v <= n;
    }
    return false;
  }
  if (t === 'STATUS' && (f.operator === 'in_group' || f.operator === 'not_in_group')) {
    const group = (cfg(prop).options ?? []).find((o) => o.id === v)?.group;
    const inGroup = !!group && group === f.value;
    return f.operator === 'in_group' ? inGroup : !inGroup;
  }
  if (Array.isArray(v) || ['MULTI_SELECT', 'PERSON', 'RELATION'].includes(t)) {
    const arr = Array.isArray(v) ? v : [];
    // 사람 속성의 "나"
    const target = t === 'PERSON' && f.value === 'me' ? ctx.userId : f.value;
    if (f.operator === 'contains') return arr.includes(target);
    if (f.operator === 'not_contains') return !arr.includes(target);
    if (f.operator === 'equals') return arr.length === 1 && arr[0] === target;
    return false;
  }
  const s = typeof v === 'string' ? v : '';
  const q = String(f.value);
  const exact = t === 'SELECT' || t === 'STATUS';
  switch (f.operator) {
    case 'equals': return exact ? s === q : s.toLowerCase() === q.toLowerCase();
    case 'not_equals': return exact ? s !== q : s.toLowerCase() !== q.toLowerCase();
    case 'contains': return s.toLowerCase().includes(q.toLowerCase());
    case 'not_contains': return !s.toLowerCase().includes(q.toLowerCase());
    case 'starts_with': return s.toLowerCase().startsWith(q.toLowerCase());
  }
  return false;
}

/** 필터 트리 평가 (그룹 포함). 존재하지 않는 속성의 조건은 무시한다 */
export function matchNode(row: RowLike, node: FilterNode, props: Map<string, PropLike>, ctx: FilterCtx): boolean | null {
  if (isGroup(node)) {
    const results = node.filters.map((n) => matchNode(row, n, props, ctx)).filter((r): r is boolean => r !== null);
    if (!results.length) return null;
    return node.mode === 'or' ? results.some(Boolean) : results.every(Boolean);
  }
  const prop = props.get(node.propertyId);
  if (!prop) return null;
  return matches(row, node, prop, ctx);
}

export function applyFilters(rows: RowLike[], filters: FilterNode[], mode: 'and' | 'or', props: Map<string, PropLike>, ctx: FilterCtx = {}): RowLike[] {
  if (!filters.length) return rows;
  const root: FilterGroup = { mode, filters };
  const c = { ...ctx, now: ctx.now ?? new Date() };
  return rows.filter((r) => matchNode(r, root, props, c) !== false);
}

function sortKey(row: RowLike, propertyId: string, props: Map<string, PropLike>): string | number | null {
  if (propertyId === 'createdAt') return row.createdAt.getTime();
  if (propertyId === 'updatedAt') return row.updatedAt.getTime();
  if (propertyId === 'position') return row.position;
  const prop = props.get(propertyId);
  const v = row.cells[propertyId];
  if (!prop || isEmpty(v)) return null;
  switch (effType(prop)) {
    case 'NUMBER': return v as number;
    case 'CHECKBOX': return v ? 1 : 0;
    case 'DATE': return Date.parse((v as { start: string }).start);
    case 'SELECT':
    case 'STATUS': {
      // 옵션 순서대로 정렬 (Notion 과 동일)
      const opts = ((prop.config as { options?: { id: string }[] })?.options ?? []);
      const i = opts.findIndex((o) => o.id === v);
      return i < 0 ? null : i;
    }
    case 'MULTI_SELECT':
    case 'PERSON':
    case 'RELATION':
    case 'FILE': return (v as unknown[]).length;
    default: return String(v).toLowerCase();
  }
}

export function applySorts(rows: RowLike[], sorts: Sort[], props: Map<string, PropLike>): RowLike[] {
  const all = [...sorts, { propertyId: 'position', direction: 'asc' as const }];
  const collator = new Intl.Collator('ko');
  return [...rows].sort((a, b) => {
    for (const s of all) {
      const x = sortKey(a, s.propertyId, props);
      const y = sortKey(b, s.propertyId, props);
      if (x === y) continue;
      // 빈 값은 항상 뒤로
      if (x === null) return 1;
      if (y === null) return -1;
      const cmp = typeof x === 'string' && typeof y === 'string' ? collator.compare(x, y) : (x as number) < (y as number) ? -1 : 1;
      if (cmp !== 0) return s.direction === 'asc' ? cmp : -cmp;
    }
    return a.id < b.id ? -1 : 1;
  });
}

/** 그룹 키별 개수. PERSON/MULTI 는 다중 소속 가능, 빈 값은 key=null */
export function groupCounts(rows: RowLike[], prop: PropLike): { key: string | null; count: number }[] {
  const counts = new Map<string | null, number>();
  const bump = (k: string | null) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const r of rows) {
    const v = r.cells[prop.id];
    if (prop.type === 'CHECKBOX') bump(v === true ? 'true' : 'false');
    else if (effType(prop) === 'PERSON') {
      if (Array.isArray(v) && v.length) (v as string[]).forEach((id) => bump(id));
      else bump(null);
    } else bump(typeof v === 'string' ? v : null);
  }
  const out = [...counts.entries()].map(([key, count]) => ({ key, count }));
  if (prop.type === 'SELECT' || prop.type === 'STATUS') {
    const order = ((prop.config as { options?: { id: string }[] })?.options ?? []).map((o) => o.id);
    for (const id of order) if (!counts.has(id)) out.push({ key: id, count: 0 });
    out.sort((a, b) => (a.key === null ? 1 : b.key === null ? -1 : order.indexOf(a.key) - order.indexOf(b.key)));
  }
  return out;
}
