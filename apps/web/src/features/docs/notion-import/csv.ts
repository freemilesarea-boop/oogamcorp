import { parseNotionDate } from './dates';

/**
 * 노션 CSV → 데이터베이스 속성 타입 추론 + 서버 CSV 가져오기(POST /databases/:id/import)용 값 정리.
 * 노션 CSV 에는 열 이름만 있고 타입 정보가 없으므로 값으로 추론한다.
 */

export type ColumnType = 'TEXT' | 'NUMBER' | 'CHECKBOX' | 'DATE' | 'SELECT' | 'MULTI_SELECT' | 'STATUS' | 'URL' | 'EMAIL' | 'PHONE';
type StatusGroup = 'todo' | 'in_progress' | 'complete';
export interface OptionPlan { name: string; color: string; group?: StatusGroup }

export interface ColumnPlan {
  /** 원본 CSV 열 번호 */
  index: number;
  /** 원본 열 이름 */
  header: string;
  /** 오감 속성 이름 (중복·길이 정리 후) */
  name: string;
  type: ColumnType;
  config?: { options?: OptionPlan[]; format?: string; includeTime?: boolean };
}

export interface TablePlan {
  /** 제목 열 원본 이름 */
  titleHeader: string;
  columns: ColumnPlan[];
}

/** RFC 4180 CSV 파서 (따옴표·줄바꿈·"" 이스케이프). 빈 줄은 건너뜀 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
  };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += c;
      i += 1;
      continue;
    }
    if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      endRow();
      if (c === '\r' && s[i + 1] === '\n') i += 1;
    } else cell += c;
    i += 1;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((v) => (/[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\r\n');
}

/** 노션이 관계·롤업 값 뒤에 붙이는 "(../DB/행%20id.md)" 경로 제거, 앞뒤 공백 정리 */
export function cleanCell(v: string): string {
  return v.replace(/\s*\((?:[^()]*?)\.(?:md|html)\)/gi, '').trim();
}

const OPTION_COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray'];

const STATUS_NAMES: Record<string, StatusGroup> = {
  'not started': 'todo', 'to do': 'todo', todo: 'todo', backlog: 'todo', '시작 전': 'todo', '시작전': 'todo', '할 일': 'todo', '대기': 'todo', '예정': 'todo',
  'in progress': 'in_progress', doing: 'in_progress', 'in review': 'in_progress', '진행 중': 'in_progress', '진행중': 'in_progress', '검토 중': 'in_progress',
  done: 'complete', complete: 'complete', completed: 'complete', archived: 'complete', '완료': 'complete', '보관': 'complete', '취소': 'complete',
};
const STATUS_COLORS: Record<StatusGroup, string> = { todo: 'gray', in_progress: 'blue', complete: 'green' };

const BOOL_TRUE = new Set(['yes', 'true', '예', '✓', '✅', 'checked']);
const BOOL_FALSE = new Set(['no', 'false', '아니오', '아니요', 'unchecked']);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const URL_RE = /^https?:\/\/[^\s]+$/i;
/** 전화: 숫자 7자리 이상 + 구분자(-, 공백, 괄호) 또는 + 로 시작 — 순수 숫자는 숫자 타입으로 */
const PHONE = /^(?:\+\d{1,3}[\s-]?)?0?\d{1,4}[\s.)-]{1,2}\d{3,4}[\s.-]\d{4}$|^\+\d{8,15}$|^0\d{8,10}$/;
const NUMBER = /^[-+]?(?:[$₩€£¥]\s?)?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?\s?(?:%|원)?$/;
const SELECT_HINT = /^(tags?|labels?|category|categories|type|kind|priority|group|team|stage|level|분류|태그|유형|종류|카테고리|우선순위|팀|부서|단계|등급|구분|라벨)$/i;
const STATUS_HINT = /^(status|상태|진행\s?상태|state)$/i;

function numberValue(v: string): number | null {
  // 앞자리 0 이 붙은 숫자(우편번호·코드)는 숫자가 아님
  if (!NUMBER.test(v) || !/\d/.test(v) || /^0\d/.test(v)) return null;
  const n = Number(v.replace(/[$₩€£¥,\s%원+]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function isUrl(v: string) {
  if (!URL_RE.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 쉼표 목록 나누기 (노션 다중 선택은 ", " 로 내보냄) */
export const splitList = (v: string) => v.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);

function uniqueName(name: string, used: Set<string>): string {
  const base = (name.trim() || '속성').slice(0, 90);
  let n = base;
  for (let k = 2; used.has(n.toLowerCase()); k++) n = `${base} ${k}`;
  used.add(n.toLowerCase());
  return n;
}

/** 열 하나의 타입 추론 */
export function inferColumn(header: string, rawValues: string[]): Pick<ColumnPlan, 'type' | 'config'> {
  const values = rawValues.map(cleanCell).filter((v) => v !== '');
  const n = values.length;
  if (!n) return { type: STATUS_HINT.test(header.trim()) ? 'STATUS' : 'TEXT', ...(STATUS_HINT.test(header.trim()) ? { config: { options: statusOptions([]) } } : {}) };
  const lower = values.map((v) => v.toLowerCase());
  const all = (f: (v: string, i: number) => boolean) => values.every(f);

  if (lower.every((v) => BOOL_TRUE.has(v) || BOOL_FALSE.has(v))) return { type: 'CHECKBOX' };
  if (all((v) => EMAIL.test(v))) return { type: 'EMAIL' };
  if (all((v) => isUrl(v))) return { type: 'URL' };
  if (all((v) => PHONE.test(v))) return { type: 'PHONE' };
  if (all((v) => numberValue(v) !== null)) {
    const format = all((v) => /%$/.test(v)) ? 'percent' : all((v) => /^[-+]?₩|원$/.test(v)) ? 'currency_krw' : all((v) => /^[-+]?\$/.test(v)) ? 'currency_usd' : 'number';
    return { type: 'NUMBER', config: { format } };
  }
  const dates = values.map(parseNotionDate);
  if (dates.every(Boolean)) return { type: 'DATE', config: { includeTime: dates.some((d) => d!.hasTime) } };

  const distinct = [...new Set(values)];
  // 상태: 값이 모두 알려진 상태 이름이거나, 열 이름이 '상태' 이고 값 종류가 적을 때
  if (distinct.every((v) => STATUS_NAMES[v.toLowerCase()]) || (STATUS_HINT.test(header.trim()) && distinct.length <= 10 && distinct.every((v) => v.length <= 40))) {
    return { type: 'STATUS', config: { options: statusOptions(distinct) } };
  }
  // 선택 / 다중 선택: 짧은 값, 종류가 적고 반복되거나 열 이름이 분류 계열
  const lists = values.map(splitList);
  const tokens = [...new Set(lists.flat())];
  const short = tokens.every((t) => t.length <= 40 && !/[\n\r]/.test(t));
  const multi = lists.some((l) => l.length > 1);
  const hinted = SELECT_HINT.test(header.trim());
  const repeats = lists.flat().length > tokens.length;
  const lowCardinality = tokens.length <= 50 && (hinted || (repeats && tokens.length <= Math.max(3, Math.ceil(lists.flat().length * 0.6))));
  if (short && lowCardinality && tokens.length <= 200) {
    if (multi) {
      // 문장 속 쉼표(긴 값)와 구분: 쪼갠 조각이 대부분 짧은 단어
      const wordy = tokens.filter((t) => t.split(/\s+/).length > 4).length;
      if (wordy === 0) return { type: 'MULTI_SELECT', config: { options: options(tokens) } };
    } else {
      return { type: 'SELECT', config: { options: options(tokens) } };
    }
  }
  return { type: 'TEXT' };
}

function options(names: string[]): OptionPlan[] {
  return names.slice(0, 200).map((name, i) => ({ name: name.slice(0, 100), color: OPTION_COLORS[i % OPTION_COLORS.length] }));
}

function statusOptions(names: string[]): OptionPlan[] {
  const out: OptionPlan[] = [];
  const seen = new Set<string>();
  const add = (name: string, group: StatusGroup) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ name: name.slice(0, 100), color: STATUS_COLORS[group], group });
  };
  for (const name of names) add(name, STATUS_NAMES[name.toLowerCase()] ?? 'todo');
  // 값이 없어도 세 그룹이 보이도록 (상태 속성은 옵션이 하나 이상 필요)
  if (!out.length) {
    add('시작 전', 'todo');
    add('진행 중', 'in_progress');
    add('완료', 'complete');
  }
  return out;
}

/** CSV 전체 → 열 계획 (첫 열 = 제목) */
export function planTable(records: string[][]): TablePlan {
  const header = records[0] ?? [];
  const body = records.slice(1);
  const used = new Set<string>(['이름']);
  const columns: ColumnPlan[] = [];
  for (let c = 1; c < header.length; c++) {
    const h = header[c].trim();
    if (!h && body.every((r) => !(r[c] ?? '').trim())) continue;
    const name = uniqueName(h || `열 ${c + 1}`, used);
    columns.push({ index: c, header: h, name, ...inferColumn(h, body.map((r) => r[c] ?? '')) });
  }
  return { titleHeader: (header[0] ?? '').trim() || '이름', columns };
}

/** 셀 값 → 서버 CSV 가져오기가 이해하는 문자열 */
export function serverValue(col: Pick<ColumnPlan, 'type' | 'config'>, raw: string): string {
  const v = cleanCell(raw);
  if (!v) return '';
  switch (col.type) {
    case 'CHECKBOX':
      return BOOL_TRUE.has(v.toLowerCase()) ? 'true' : 'false';
    case 'NUMBER': {
      const n = numberValue(v);
      if (n === null) return '';
      return String(col.config?.format === 'percent' ? Math.round(n * 1e8) / 1e10 : n);
    }
    case 'DATE': {
      const d = parseNotionDate(v);
      if (!d) return '';
      return d.end ? `${d.start} ~ ${d.end}` : d.start;
    }
    case 'MULTI_SELECT':
      // 서버는 ", " 로 다시 나눈다. 옵션 이름 안의 쉼표는 없도록 추론됨
      return splitList(v).join(', ');
    default:
      return v;
  }
}

/** 업로드용 CSV 행들 (헤더: 이름 + 속성 이름) */
export function serverRows(plan: TablePlan, records: string[][]): string[][] {
  const header = ['이름', ...plan.columns.map((c) => c.name)];
  const rows = records.slice(1).map((r) => [cleanCell(r[0] ?? '').slice(0, 2000), ...plan.columns.map((c) => serverValue(c, r[c.index] ?? ''))]);
  return [header, ...rows];
}
