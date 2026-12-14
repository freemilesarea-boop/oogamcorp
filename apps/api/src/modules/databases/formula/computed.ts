import type { DbPropertyType } from '@prisma/client';
import { cfg, displayText, effType, type PropLike } from '../schema';
import { compile, evaluate, FormulaError, resultTypeOf, ROLLUP_AGGREGATES, toCellValue, type Compiled, type FType, type FValue, type ResultType, type RollupAggregate } from './formula';
export { ROLLUP_AGGREGATES, type RollupAggregate } from './formula';

/**
 * 계산 속성(FORMULA / ROLLUP).
 * 셀에 저장하지 않고 조회할 때마다 계산해 rows[].cells 에 넣는다 → 기존 필터·정렬 엔진을 결과 타입으로 재사용.
 *   FORMULA config: { expression, resultType(서버 계산), format? }
 *   ROLLUP  config: { relationPropertyId, targetPropertyId, aggregate, resultType(서버 계산), format? }
 */

export const COMPUTED_TYPES: DbPropertyType[] = ['FORMULA', 'ROLLUP'];

export interface ComputedInfo {
  resultType: ResultType;
  error?: string;
  compiled?: Compiled;
  rollup?: { relation: PropLike; targetDbId: string; target: PropLike; aggregate: RollupAggregate };
}
export interface Plan {
  /** 계산 순서 (롤업 → 수식, 수식은 의존 순서) */
  order: string[];
  info: Map<string, ComputedInfo>;
}

/** 수식 안에서 속성 값의 타입 */
function baseFType(t: DbPropertyType): FType {
  switch (t) {
    case 'NUMBER': case 'PERSON': case 'RELATION': case 'FILE': case 'UNIQUE_ID': return 'number';
    case 'CHECKBOX': return 'boolean';
    case 'DATE': case 'CREATED_TIME': case 'LAST_EDITED_TIME': return 'date';
    // 생성자·최종 편집자는 이름(텍스트), 상태·이메일·전화는 텍스트
    default: return 'text';
  }
}
const fFromResult = (r: ResultType): FType => (r === 'NUMBER' ? 'number' : r === 'CHECKBOX' ? 'boolean' : r === 'DATE' ? 'date' : 'text');

export function rollupResultType(aggregate: RollupAggregate, targetType: FType): ResultType {
  if (aggregate === 'show_unique') return 'TEXT';
  if ((aggregate === 'min' || aggregate === 'max') && targetType === 'date') return 'DATE';
  return 'NUMBER';
}

/**
 * 계산 계획. targetProps(dbId) 는 롤업 대상 DB 의 속성 (롤업 대상이 수식이면 그 DB 의 계획도 필요해 재귀).
 * depth 로 다른 DB 수식의 재귀 깊이를 제한한다.
 */
export async function makePlan(props: PropLike[], targetProps: (dbId: string) => Promise<PropLike[]>, depth = 0): Promise<Plan> {
  const info = new Map<string, ComputedInfo>();
  const byId = new Map(props.map((p) => [p.id, p]));
  const byName = new Map(props.map((p) => [p.name, p]));
  const rollups = props.filter((p) => p.type === 'ROLLUP');
  const formulas = props.filter((p) => p.type === 'FORMULA');

  for (const p of rollups) {
    const c = cfg(p) as { relationPropertyId?: string; targetPropertyId?: string; aggregate?: RollupAggregate };
    const relation = c.relationPropertyId ? byId.get(c.relationPropertyId) : undefined;
    const fail = (error: string) => info.set(p.id, { resultType: 'NUMBER', error });
    if (!relation || relation.type !== 'RELATION' || !cfg(relation).targetDatabaseId) { fail('관계 속성을 찾을 수 없습니다.'); continue; }
    const targetDbId = cfg(relation).targetDatabaseId!;
    const tprops = await targetProps(targetDbId);
    const target = tprops.find((x) => x.id === c.targetPropertyId);
    if (!target) { fail('롤업할 속성을 찾을 수 없습니다.'); continue; }
    if (target.type === 'ROLLUP') { fail('롤업 속성을 다시 롤업할 수 없습니다.'); continue; }
    let tType = baseFType(target.type);
    if (target.type === 'FORMULA') {
      if (depth > 0) { fail('다른 데이터베이스 수식은 한 단계까지만 롤업할 수 있습니다.'); continue; }
      const tplan = await makePlan(tprops.filter((x) => x.type !== 'ROLLUP'), targetProps, depth + 1);
      const ti = tplan.info.get(target.id);
      if (!ti || ti.error) { fail('대상 수식에 오류가 있습니다.'); continue; }
      tType = fFromResult(ti.resultType);
    }
    const aggregate = (ROLLUP_AGGREGATES as readonly string[]).includes(c.aggregate ?? '') ? c.aggregate! : 'count';
    info.set(p.id, { resultType: rollupResultType(aggregate, tType), rollup: { relation, targetDbId, target, aggregate } });
  }

  // 수식: 의존 그래프 DFS (순환 참조 거부)
  const order: string[] = rollups.map((p) => p.id);
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (p: PropLike, stack: string[]): FType => {
    if (state.get(p.id) === 'done') {
      const i = info.get(p.id)!;
      return i.error ? 'any' : fFromResult(i.resultType);
    }
    if (state.get(p.id) === 'visiting') throw new FormulaError(`순환 참조: ${[...stack, p.name].join(' → ')}`);
    state.set(p.id, 'visiting');
    try {
      const expression = String((cfg(p) as { expression?: string }).expression ?? '');
      const compiled = compile(expression, (name) => {
        const q = byName.get(name);
        if (!q) return undefined;
        if (q.type === 'FORMULA') return { id: q.id, type: visit(q, [...stack, p.name]) };
        if (q.type === 'ROLLUP') { const ri = info.get(q.id); return { id: q.id, type: ri && !ri.error ? fFromResult(ri.resultType) : 'any' }; }
        return { id: q.id, type: baseFType(q.type) };
      });
      info.set(p.id, { resultType: resultTypeOf(compiled.type), compiled });
      order.push(p.id);
      return compiled.type;
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      // 순환이면 사슬 위의 수식 모두 오류
      info.set(p.id, { resultType: 'TEXT', error: e.message });
      if (stack.length) throw e;
      return 'any';
    } finally {
      state.set(p.id, 'done');
    }
  };
  for (const p of formulas) {
    if (state.get(p.id) === 'done') continue;
    try { visit(p, []); } catch { /* 위에서 기록 */ }
  }
  return { order, info };
}

/** 속성 목록에 최신 resultType / error 를 반영 (클라이언트 표시, 필터·정렬 타입 판단) */
export function annotate<P extends PropLike>(props: P[], plan: Plan): P[] {
  return props.map((p) => {
    const i = plan.info.get(p.id);
    if (!i) return p;
    const base = { ...cfg(p) } as Record<string, unknown>;
    delete base.error;
    return { ...p, config: { ...base, resultType: i.resultType, ...(i.error ? { error: i.error } : {}) } };
  });
}

/** 수식이 읽는 속성 값 */
export function formulaValue(p: PropLike, v: unknown, computed: ResultType | undefined, names?: Map<string, string>): FValue {
  if (v === null || v === undefined) return null;
  const t = computed ?? p.type;
  switch (t) {
    case 'NUMBER': case 'UNIQUE_ID': return typeof v === 'number' ? v : null;
    case 'CHECKBOX': return v === true;
    case 'DATE': case 'CREATED_TIME': case 'LAST_EDITED_TIME': { const s = (v as { start?: string }).start; return s ? new Date(s) : null; }
    case 'PERSON': case 'RELATION': case 'FILE': return Array.isArray(v) ? v.length : 0;
    case 'CREATED_BY': case 'LAST_EDITED_BY': return Array.isArray(v) ? v.map((id) => names?.get(id as string) ?? '').join(', ') : '';
    case 'SELECT': case 'MULTI_SELECT': case 'STATUS': return displayText(p, v, undefined);
    default: return typeof v === 'string' ? v : String(v);
  }
}

export interface Row { id: string; cells: Record<string, unknown> }
export interface RelatedLoader {
  /** 대상 DB 열람 가능 여부 */
  canView(dbId: string): Promise<boolean>;
  /** 대상 DB 행들의 target 값 (삭제되지 않은 행은 값이 없어도 키가 있다. 대상이 수식이면 계산 값) */
  rows(dbId: string, rowIds: string[], target: PropLike): Promise<Map<string, unknown>>;
  /** 사람 이름 (롤업 표시) */
  userNames(ids: string[]): Promise<Map<string, string>>;
}

/** rows[].cells 에 계산 값을 채운다 (제자리 변경) */
export async function computeRows(plan: Plan, props: PropLike[], rows: Row[], loader: RelatedLoader, now = new Date()) {
  if (!plan.order.length || !rows.length) return;
  const byName = new Map(props.map((p) => [p.name, p]));
  // 수식이 생성자·최종 편집자를 읽으면 이름이 필요하다
  const personProps = props.filter((p) => p.type === 'CREATED_BY' || p.type === 'LAST_EDITED_BY');
  const personIds = new Set<string>();
  for (const p of personProps) for (const r of rows) for (const id of (r.cells[p.id] as string[] | undefined) ?? []) personIds.add(id);
  const personNames = personIds.size && plan.order.some((id) => plan.info.get(id)?.compiled) ? await loader.userNames([...personIds]) : undefined;
  for (const pid of plan.order) {
    const i = plan.info.get(pid)!;
    if (i.error) { rows.forEach((r) => delete r.cells[pid]); continue; }
    if (i.rollup) {
      const { relation, targetDbId, target, aggregate } = i.rollup;
      if (!(await loader.canView(targetDbId))) { rows.forEach((r) => delete r.cells[pid]); continue; }
      const ids = new Set<string>();
      for (const r of rows) for (const id of (r.cells[relation.id] as string[] | undefined) ?? []) ids.add(id);
      const values = ids.size ? await loader.rows(targetDbId, [...ids], target) : new Map<string, unknown>();
      const tComputed = target.type === 'FORMULA' ? ((cfg(target) as { resultType?: ResultType }).resultType ?? 'TEXT') : undefined;
      const names = effType(target) === 'PERSON' && !tComputed ? await loader.userNames([...new Set([...values.values()].flatMap((v) => (Array.isArray(v) ? (v as string[]) : [])))]) : undefined;
      for (const r of rows) {
        const rel = ((r.cells[relation.id] as string[] | undefined) ?? []).filter((id) => values.has(id));
        const out = aggregateValues(aggregate, rel.map((id) => values.get(id)), target, tComputed, names);
        if (out === null) delete r.cells[pid];
        else r.cells[pid] = out;
      }
      continue;
    }
    const compiled = i.compiled!;
    for (const r of rows) {
      let v: FValue = null;
      try {
        v = evaluate(compiled, (name) => {
          const p = byName.get(name)!;
          const ci = plan.info.get(p.id);
          return formulaValue(p, r.cells[p.id], ci?.resultType, personNames);
        }, now);
      } catch {
        v = null;
      }
      const cell = toCellValue(v, i.resultType);
      if (cell === null) delete r.cells[pid];
      else r.cells[pid] = cell;
    }
  }
}

function aggregateValues(agg: RollupAggregate, vals: unknown[], target: PropLike, tComputed: ResultType | undefined, names?: Map<string, string>): unknown {
  const present = vals.filter((v) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)));
  // 시스템 속성은 같은 모양의 기본 타입으로 (생성 시각 → DATE, 생성자 → PERSON, 고유 ID → NUMBER)
  const t = tComputed ?? effType(target);
  const nums = (): number[] => present.flatMap((v) => {
    if (typeof v === 'number') return [v];
    if (t === 'DATE') { const s = (v as { start?: string }).start; return s ? [Date.parse(s)] : []; }
    if (typeof v === 'boolean') return [v ? 1 : 0];
    if (Array.isArray(v)) return [v.length];
    return [];
  });
  switch (agg) {
    case 'count': return vals.length;
    case 'count_values': return present.length;
    case 'unique': return new Set(present.map((v) => JSON.stringify(v))).size;
    case 'sum': return nums().reduce((a, b) => a + b, 0);
    case 'avg': { const n = nums(); return n.length ? Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 1e6) / 1e6 : null; }
    case 'min': case 'max': {
      const n = nums();
      if (!n.length) return null;
      const x = agg === 'min' ? Math.min(...n) : Math.max(...n);
      return t === 'DATE' ? { start: new Date(x).toISOString() } : x;
    }
    case 'percent_checked': return vals.length ? Math.round((vals.filter((v) => v === true).length / vals.length) * 1000) / 10 : null;
    case 'show_unique': {
      const texts = present.flatMap((v) => {
        if (t === 'PERSON' && Array.isArray(v)) return (v as string[]).map((id) => names?.get(id) ?? '');
        if (tComputed || t === 'DATE') return [typeof v === 'object' ? (v as { start?: string }).start?.slice(0, 10) ?? '' : String(v)];
        return displayText(target, v, undefined).split(', ');
      });
      const s = [...new Set(texts.filter(Boolean))].join(', ');
      return s || null;
    }
  }
}
