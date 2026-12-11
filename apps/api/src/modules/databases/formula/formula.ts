/**
 * 수식(FORMULA) 엔진: 토크나이저 → 파서(AST) → 정적 타입 추론 → 평가.
 * eval/new Function 을 쓰지 않고 화이트리스트 함수만 허용한다.
 *
 * 문법 (노션과 비슷하게)
 *   prop("단가") * prop("수량")
 *   if(prop("완료"), "✅ 완료", "진행 중")
 *   dateBetween(prop("마감일"), now(), "days")
 *   prop("이름") + " 님"            (문자열이 있으면 이어 붙이기)
 *   연산자: + - * / %  == != > >= < <=  and or not (&& || ! 도 허용)
 */

export type FType = 'number' | 'text' | 'boolean' | 'date' | 'any';
export type FValue = number | string | boolean | Date | null;
export type ResultType = 'NUMBER' | 'TEXT' | 'CHECKBOX' | 'DATE';

export const MAX_EXPRESSION = 2000;
const MAX_NODES = 500;
const MAX_STEPS = 5000;

export class FormulaError extends Error {}

export const ROLLUP_AGGREGATES = ['count', 'count_values', 'unique', 'sum', 'avg', 'min', 'max', 'percent_checked', 'show_unique'] as const;
export type RollupAggregate = (typeof ROLLUP_AGGREGATES)[number];

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'prop'; name: string }
  | { k: 'un'; op: '-' | 'not'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

// ───────────── 토크나이저 ─────────────
type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string } | { t: 'eof' };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new FormulaError(`숫자 형식이 올바르지 않습니다 (${i + 1}번째 글자)`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === '“' || c === '”') {
      const close = c === '“' ? '”' : c;
      let s = '';
      i++;
      while (i < src.length && src[i] !== close && !(close === '”' && src[i] === '"')) {
        if (src[i] === '\\' && i + 1 < src.length) { s += src[i + 1] === 'n' ? '\n' : src[i + 1]; i += 2; continue; }
        s += src[i++];
      }
      if (i >= src.length) throw new FormulaError('따옴표가 닫히지 않았습니다.');
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    if (/[A-Za-z_가-힣]/.test(c)) {
      const m = /^[A-Za-z_가-힣][A-Za-z0-9_가-힣]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%()<>,!='.includes(c)) { out.push({ t: 'op', v: c === '=' ? '==' : c }); i++; continue; }
    throw new FormulaError(`알 수 없는 문자 '${c}' (${i + 1}번째 글자)`);
  }
  out.push({ t: 'eof' });
  return out;
}

// ───────────── 파서 (우선순위 오름차순) ─────────────
const BIN: Record<string, number> = { or: 1, '||': 1, and: 2, '&&': 2, '==': 3, '!=': 3, '>': 4, '>=': 4, '<': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export function parse(src: string): Node {
  if (src.length > MAX_EXPRESSION) throw new FormulaError(`수식은 최대 ${MAX_EXPRESSION.toLocaleString()}자입니다.`);
  const toks = tokenize(src);
  let p = 0;
  let nodes = 0;
  const node = <T extends Node>(n: T): T => {
    if (++nodes > MAX_NODES) throw new FormulaError('수식이 너무 복잡합니다.');
    return n;
  };
  const peek = () => toks[p];
  const isOp = (v: string) => { const t = peek(); return t.t === 'op' && t.v === v; };
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`'${v}' 가 필요합니다.`);
    p++;
  };
  const binOp = (): string | null => {
    const t = peek();
    if (t.t === 'op' && t.v in BIN) return t.v;
    if (t.t === 'id' && (t.v === 'and' || t.v === 'or')) return t.v;
    return null;
  };

  function primary(): Node {
    const t = toks[p++];
    if (t.t === 'num') return node({ k: 'num', v: t.v });
    if (t.t === 'str') return node({ k: 'str', v: t.v });
    if (t.t === 'op' && t.v === '(') {
      const e = expr(0);
      expect(')');
      return e;
    }
    if (t.t === 'op' && t.v === '-') return node({ k: 'un', op: '-', a: primary() });
    if (t.t === 'op' && t.v === '!') return node({ k: 'un', op: 'not', a: primary() });
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return node({ k: 'bool', v: t.v === 'true' });
      if (t.v === 'not') return node({ k: 'un', op: 'not', a: primary() });
      if (!isOp('(')) throw new FormulaError(`'${t.v}' 는 알 수 없는 이름입니다. 속성은 prop("이름") 으로 씁니다.`);
      p++;
      const args: Node[] = [];
      if (!isOp(')')) {
        args.push(expr(0));
        while (isOp(',')) {
          p++;
          args.push(expr(0));
        }
      }
      expect(')');
      const fn = t.v;
      if (fn === 'prop') {
        if (args.length !== 1 || args[0].k !== 'str') throw new FormulaError('prop("속성 이름") 형식으로 써 주세요.');
        return node({ k: 'prop', name: args[0].v });
      }
      if (!Object.prototype.hasOwnProperty.call(FUNCS, fn)) throw new FormulaError(`'${fn}' 함수는 지원하지 않습니다.`);
      const spec = FUNCS[fn];
      if (args.length < spec.min || args.length > spec.max) throw new FormulaError(`${fn}() 인자 개수가 올바르지 않습니다.`);
      return node({ k: 'call', fn, args });
    }
    throw new FormulaError(t.t === 'eof' ? '수식이 끝나지 않았습니다.' : '수식 형식이 올바르지 않습니다.');
  }
  let depth = 0;
  function expr(minPrec: number): Node {
    if (++depth > 64) throw new FormulaError('괄호가 너무 깊게 중첩되었습니다.');
    try {
      return exprInner(minPrec);
    } finally {
      depth--;
    }
  }
  function exprInner(minPrec: number): Node {
    let left = primary();
    for (;;) {
      const op = binOp();
      if (!op || BIN[op] < minPrec) break;
      p++;
      const right = expr(BIN[op] + 1);
      const norm = op === '&&' ? 'and' : op === '||' ? 'or' : op;
      left = node({ k: 'bin', op: norm, a: left, b: right });
    }
    return left;
  }
  const root = expr(0);
  if (peek().t !== 'eof') throw new FormulaError('수식 뒤에 해석할 수 없는 내용이 있습니다.');
  return root;
}

// ───────────── 함수 ─────────────
const toNum = (v: FValue): number | null => {
  if (v === null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  const n = Number(String(v).replace(/,/g, '').trim());
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};
const toDate = (v: FValue): Date | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string' && v) { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
  if (typeof v === 'number') { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
  return null;
};
const pad = (n: number) => String(n).padStart(2, '0');
/** 날짜는 한국 시간 기준으로 표시 */
const kst = (d: Date) => new Date(d.getTime() + 9 * 3600_000);
export const fmtDate = (d: Date, withTime = false) => {
  const l = kst(d);
  const s = `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())}`;
  return withTime ? `${s} ${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}` : s;
};
export const toText = (v: FValue): string => {
  if (v === null) return '';
  if (v instanceof Date) return fmtDate(v, v.getUTCHours() !== 15 || v.getUTCMinutes() !== 0);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
  return v;
};
const truthy = (v: FValue) => !(v === null || v === false || v === 0 || v === '');

const UNIT_MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 7 * 86_400_000 };
const UNITS_KO: Record<string, string> = { 분: 'minutes', 시간: 'hours', 일: 'days', 주: 'weeks', 개월: 'months', 달: 'months', 년: 'years' };
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const unitOf = (u: FValue) => { const s = String(u ?? 'days').trim(); return own(UNITS_KO, s) ? UNITS_KO[s] : s.toLowerCase(); };
function addUnit(d: Date, n: number, unit: string): Date | null {
  if (own(UNIT_MS, unit)) return new Date(d.getTime() + n * UNIT_MS[unit]);
  if (unit === 'months' || unit === 'years') {
    const l = kst(d);
    l.setUTCMonth(l.getUTCMonth() + (unit === 'years' ? n * 12 : n));
    return new Date(l.getTime() - 9 * 3600_000);
  }
  return null;
}
function between(a: Date, b: Date, unit: string): number | null {
  if (own(UNIT_MS, unit)) return Math.trunc((a.getTime() - b.getTime()) / UNIT_MS[unit]);
  if (unit === 'months' || unit === 'years') {
    const x = kst(a); const y = kst(b);
    let m = (x.getUTCFullYear() - y.getUTCFullYear()) * 12 + (x.getUTCMonth() - y.getUTCMonth());
    if (m > 0 && x.getUTCDate() < y.getUTCDate()) m--;
    if (m < 0 && x.getUTCDate() > y.getUTCDate()) m++;
    return unit === 'years' ? Math.trunc(m / 12) : m;
  }
  return null;
}
const startOfKstDay = (d: Date) => { const l = kst(d); return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - 9 * 3600_000); };

interface FnSpec { min: number; max: number; type: (args: FType[]) => FType; run?: (a: FValue[], now: Date) => FValue }
const num = (f: (...n: number[]) => number) => (a: FValue[]) => { const ns = a.map(toNum); return ns.some((n) => n === null) ? null : f(...(ns as number[])); };

export const FUNCS: Record<string, FnSpec> = {
  if: { min: 3, max: 3, type: ([, a, b]) => (a === b ? a : a === 'any' ? b : b === 'any' ? a : 'text') },
  ifs: { min: 3, max: 21, type: (t) => t.filter((_, i) => i % 2 === 1 || i === t.length - 1).reduce((x, y) => (x === y ? x : 'text')) },
  empty: { min: 1, max: 1, type: () => 'boolean', run: ([v]) => v === null || v === '' },
  concat: { min: 1, max: 20, type: () => 'text', run: (a) => a.map(toText).join('') },
  join: { min: 2, max: 20, type: () => 'text', run: ([sep, ...rest]) => rest.map(toText).filter(Boolean).join(toText(sep)) },
  length: { min: 1, max: 1, type: () => 'number', run: ([v]) => [...toText(v)].length },
  contains: { min: 2, max: 2, type: () => 'boolean', run: ([s, q]) => toText(s).toLowerCase().includes(toText(q).toLowerCase()) },
  replace: { min: 3, max: 3, type: () => 'text', run: ([s, a, b]) => toText(s).split(toText(a)).join(toText(b)) },
  slice: { min: 2, max: 3, type: () => 'text', run: ([s, a, b]) => [...toText(s)].slice(toNum(a) ?? 0, b === undefined || b === null ? undefined : toNum(b) ?? undefined).join('') },
  upper: { min: 1, max: 1, type: () => 'text', run: ([s]) => toText(s).toUpperCase() },
  lower: { min: 1, max: 1, type: () => 'text', run: ([s]) => toText(s).toLowerCase() },
  trim: { min: 1, max: 1, type: () => 'text', run: ([s]) => toText(s).trim() },
  format: { min: 1, max: 1, type: () => 'text', run: ([v]) => toText(v) },
  toNumber: { min: 1, max: 1, type: () => 'number', run: ([v]) => toNum(v) },
  round: { min: 1, max: 2, type: () => 'number', run: ([v, d]) => { const n = toNum(v); const k = Math.min(10, Math.max(0, toNum(d ?? 0) ?? 0)); return n === null ? null : Math.round(n * 10 ** k) / 10 ** k; } },
  floor: { min: 1, max: 1, type: () => 'number', run: num(Math.floor) },
  ceil: { min: 1, max: 1, type: () => 'number', run: num(Math.ceil) },
  abs: { min: 1, max: 1, type: () => 'number', run: num(Math.abs) },
  sqrt: { min: 1, max: 1, type: () => 'number', run: num(Math.sqrt) },
  pow: { min: 2, max: 2, type: () => 'number', run: num(Math.pow) },
  min: { min: 1, max: 20, type: () => 'number', run: (a) => { const ns = a.map(toNum).filter((n): n is number => n !== null); return ns.length ? Math.min(...ns) : null; } },
  max: { min: 1, max: 20, type: () => 'number', run: (a) => { const ns = a.map(toNum).filter((n): n is number => n !== null); return ns.length ? Math.max(...ns) : null; } },
  sum: { min: 1, max: 20, type: () => 'number', run: (a) => a.map(toNum).reduce<number>((s, n) => s + (n ?? 0), 0) },
  now: { min: 0, max: 0, type: () => 'date', run: (_a, now) => now },
  today: { min: 0, max: 0, type: () => 'date', run: (_a, now) => startOfKstDay(now) },
  dateAdd: { min: 3, max: 3, type: () => 'date', run: ([d, n, u]) => { const x = toDate(d); const k = toNum(n); return x && k !== null ? addUnit(x, k, unitOf(u)) : null; } },
  dateSubtract: { min: 3, max: 3, type: () => 'date', run: ([d, n, u]) => { const x = toDate(d); const k = toNum(n); return x && k !== null ? addUnit(x, -k, unitOf(u)) : null; } },
  dateBetween: { min: 3, max: 3, type: () => 'number', run: ([a, b, u]) => { const x = toDate(a); const y = toDate(b); return x && y ? between(x, y, unitOf(u)) : null; } },
  formatDate: { min: 1, max: 2, type: () => 'text', run: ([d, f]) => { const x = toDate(d); if (!x) return null; const l = kst(x); return (toText(f) || 'YYYY-MM-DD').replace('YYYY', String(l.getUTCFullYear())).replace('MM', pad(l.getUTCMonth() + 1)).replace('DD', pad(l.getUTCDate())).replace('HH', pad(l.getUTCHours())).replace('mm', pad(l.getUTCMinutes())); } },
  year: { min: 1, max: 1, type: () => 'number', run: ([d]) => { const x = toDate(d); return x ? kst(x).getUTCFullYear() : null; } },
  month: { min: 1, max: 1, type: () => 'number', run: ([d]) => { const x = toDate(d); return x ? kst(x).getUTCMonth() + 1 : null; } },
  day: { min: 1, max: 1, type: () => 'number', run: ([d]) => { const x = toDate(d); return x ? kst(x).getUTCDate() : null; } },
  weekday: { min: 1, max: 1, type: () => 'number', run: ([d]) => { const x = toDate(d); return x ? kst(x).getUTCDay() : null; } },
};

// ───────────── 컴파일 (참조 해석 + 타입 추론) ─────────────
export interface Compiled { ast: Node; type: FType; deps: string[] }

/** typeOfProp: 속성 이름 → [id, 타입] (없으면 undefined) */
export function compile(expression: string, typeOfProp: (name: string) => { id: string; type: FType } | undefined): Compiled {
  const ast = parse(expression.trim() || '""');
  const deps = new Set<string>();
  const infer = (n: Node): FType => {
    switch (n.k) {
      case 'num': return 'number';
      case 'str': return 'text';
      case 'bool': return 'boolean';
      case 'prop': {
        const p = typeOfProp(n.name);
        if (!p) throw new FormulaError(`'${n.name}' 속성을 찾을 수 없습니다.`);
        deps.add(p.id);
        return p.type;
      }
      case 'un': infer(n.a); return n.op === '-' ? 'number' : 'boolean';
      case 'bin': {
        const a = infer(n.a);
        const b = infer(n.b);
        if (n.op === '+') return a === 'text' || b === 'text' ? 'text' : a === 'date' || b === 'date' ? 'date' : 'number';
        if (n.op === '-' && a === 'date' && b === 'date') return 'number';
        if (['-', '*', '/', '%'].includes(n.op)) return 'number';
        return 'boolean';
      }
      case 'call': return FUNCS[n.fn].type(n.args.map(infer));
    }
  };
  const type = infer(ast);
  return { ast, type, deps: [...deps] };
}

export const resultTypeOf = (t: FType): ResultType => (t === 'number' ? 'NUMBER' : t === 'boolean' ? 'CHECKBOX' : t === 'date' ? 'DATE' : 'TEXT');

// ───────────── 평가 ─────────────
export function evaluate(c: Compiled, getProp: (name: string) => FValue, now: Date): FValue {
  let steps = 0;
  const ev = (n: Node): FValue => {
    if (++steps > MAX_STEPS) throw new FormulaError('계산 단계가 너무 많습니다.');
    switch (n.k) {
      case 'num': return n.v;
      case 'str': return n.v;
      case 'bool': return n.v;
      case 'prop': return getProp(n.name);
      case 'un': {
        const v = ev(n.a);
        if (n.op === 'not') return !truthy(v);
        const x = toNum(v);
        return x === null ? null : -x;
      }
      case 'bin': {
        if (n.op === 'and') return truthy(ev(n.a)) && truthy(ev(n.b));
        if (n.op === 'or') return truthy(ev(n.a)) || truthy(ev(n.b));
        const a = ev(n.a);
        const b = ev(n.b);
        switch (n.op) {
          case '+': {
            if (typeof a === 'string' || typeof b === 'string') return toText(a) + toText(b);
            if (a instanceof Date && typeof b === 'number') return new Date(a.getTime() + b * 86_400_000);
            if (b instanceof Date && typeof a === 'number') return new Date(b.getTime() + a * 86_400_000);
            const x = toNum(a); const y = toNum(b);
            return x === null || y === null ? null : x + y;
          }
          case '-': {
            if (a instanceof Date && b instanceof Date) return Math.trunc((a.getTime() - b.getTime()) / 86_400_000);
            if (a instanceof Date && typeof b === 'number') return new Date(a.getTime() - b * 86_400_000);
            const x = toNum(a); const y = toNum(b);
            return x === null || y === null ? null : x - y;
          }
          case '*': case '/': case '%': {
            const x = toNum(a); const y = toNum(b);
            if (x === null || y === null) return null;
            if (n.op === '*') return x * y;
            if (y === 0) return null;
            return n.op === '/' ? x / y : x % y;
          }
          case '==': case '!=': {
            const eq = a instanceof Date || b instanceof Date ? toDate(a)?.getTime() === toDate(b)?.getTime()
              : typeof a === 'number' || typeof b === 'number' ? toNum(a) === toNum(b)
                : toText(a) === toText(b);
            return n.op === '==' ? eq : !eq;
          }
          default: {
            const both = (typeof a === 'string' && typeof b === 'string') ? [a, b] as const : null;
            const x = both ? null : a instanceof Date || b instanceof Date ? toDate(a)?.getTime() ?? null : toNum(a);
            const y = both ? null : a instanceof Date || b instanceof Date ? toDate(b)?.getTime() ?? null : toNum(b);
            if (!both && (x === null || y === null)) return null;
            const cmp = both ? both[0].localeCompare(both[1], 'ko') : (x as number) - (y as number);
            return n.op === '>' ? cmp > 0 : n.op === '>=' ? cmp >= 0 : n.op === '<' ? cmp < 0 : cmp <= 0;
          }
        }
      }
      case 'call': {
        if (n.fn === 'if') return truthy(ev(n.args[0])) ? ev(n.args[1]) : ev(n.args[2]);
        if (n.fn === 'ifs') {
          for (let i = 0; i + 1 < n.args.length; i += 2) if (truthy(ev(n.args[i]))) return ev(n.args[i + 1]);
          return n.args.length % 2 === 1 ? ev(n.args[n.args.length - 1]) : null;
        }
        const r = FUNCS[n.fn].run!(n.args.map(ev), now);
        return typeof r === 'number' && !Number.isFinite(r) ? null : r;
      }
    }
  };
  return ev(c.ast);
}

/** 계산 결과를 셀 저장 형태로 (필터·정렬·표시 공통) */
export function toCellValue(v: FValue, rt: ResultType): unknown {
  if (v === null) return null;
  switch (rt) {
    case 'NUMBER': { const n = toNum(v); return n === null || !Number.isFinite(n) ? null : n; }
    case 'CHECKBOX': return truthy(v);
    case 'DATE': { const d = toDate(v); return d ? { start: d.toISOString() } : null; }
    default: { const s = toText(v); return s === '' ? null : s; }
  }
}
