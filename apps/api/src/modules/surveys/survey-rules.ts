import { randomInt } from 'node:crypto';
import type { SurveyAnonymity, SurveyQuestionType, SurveyResultsVisibility, SurveyStatus } from '@prisma/client';

/**
 * 설문·투표 순수 규칙 (DB 없이 단위 테스트 가능)
 *  - 응답 검증·정규화(문항 유형별)
 *  - 결과 집계
 *  - 결과 공개 판단 · 익명 소집단 보호(3명 미만 비공개)
 */

/** 익명 설문 결과는 응답이 이 수 이상일 때만 공개 (작성자 포함) */
export const ANONYMOUS_MIN_RESPONSES = 3;
export const ANONYMOUS_THRESHOLD_MESSAGE = `응답이 ${ANONYMOUS_MIN_RESPONSES}명 이상일 때 공개됩니다`;

export const TEXT_MAX = 500;
export const LONG_TEXT_MAX = 5000;
export const OTHER_MAX = 500;

export interface RuleOption { id: string; label: string; order: number }
export interface RuleQuestion {
  id: string;
  order: number;
  type: SurveyQuestionType;
  title: string;
  required: boolean;
  scaleMin: number | null;
  scaleMax: number | null;
  allowOther: boolean;
  options: RuleOption[];
}

export interface AnswerInput {
  questionId: string;
  optionIds?: string[];
  otherText?: string | null;
  text?: string | null;
  number?: number | null;
  /** YYYY-MM-DD */
  date?: string | null;
}

export interface NormalizedAnswer {
  questionId: string;
  optionIds: string[];
  otherText: string | null;
  text: string | null;
  number: number | null;
  date: string | null;
}

export class AnswerValidationError extends Error {
  constructor(public readonly errors: { questionId: string | null; message: string }[]) {
    super(errors.map((e) => e.message).join(' / '));
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isValidYmd(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const clean = (s: string | null | undefined) => (typeof s === 'string' ? s.trim() : '');

/** 척도 범위 (기본 1–5) */
export function scaleRange(q: Pick<RuleQuestion, 'scaleMin' | 'scaleMax'>): [number, number] {
  return [q.scaleMin ?? 1, q.scaleMax ?? 5];
}

/** 응답이 비어 있는지 (선택 안 함·빈 문자열) */
function isEmpty(a: AnswerInput | undefined): boolean {
  if (!a) return true;
  return !(a.optionIds?.length) && !clean(a.otherText) && !clean(a.text) && (a.number === null || a.number === undefined) && !clean(a.date);
}

/**
 * 응답 검증 + 정규화. 오류가 하나라도 있으면 AnswerValidationError.
 * 비어 있는 선택 문항은 저장하지 않는다(결과에서 '응답 없음').
 */
export function validateAnswers(questions: RuleQuestion[], answers: AnswerInput[]): NormalizedAnswer[] {
  const errors: { questionId: string | null; message: string }[] = [];
  const byId = new Map(questions.map((q) => [q.id, q]));
  const given = new Map<string, AnswerInput>();
  for (const a of answers) {
    if (!byId.has(a.questionId)) { errors.push({ questionId: a.questionId, message: '설문에 없는 문항입니다.' }); continue; }
    if (given.has(a.questionId)) { errors.push({ questionId: a.questionId, message: '같은 문항에 두 번 응답했습니다.' }); continue; }
    given.set(a.questionId, a);
  }
  const out: NormalizedAnswer[] = [];
  for (const q of [...questions].sort((x, y) => x.order - y.order)) {
    const a = given.get(q.id);
    const label = `“${q.title}”`;
    if (isEmpty(a)) {
      if (q.required) errors.push({ questionId: q.id, message: `${label}: 필수 문항입니다.` });
      continue;
    }
    const n: NormalizedAnswer = { questionId: q.id, optionIds: [], otherText: null, text: null, number: null, date: null };
    const optIds = new Set(q.options.map((o) => o.id));
    const picked = a!.optionIds ?? [];
    const other = clean(a!.otherText);
    const err = (message: string) => errors.push({ questionId: q.id, message: `${label}: ${message}` });
    switch (q.type) {
      case 'SINGLE_CHOICE':
      case 'MULTI_CHOICE': {
        if (new Set(picked).size !== picked.length) { err('같은 보기를 두 번 골랐습니다.'); break; }
        if (picked.some((id) => !optIds.has(id))) { err('없는 보기입니다.'); break; }
        if (other && !q.allowOther) { err('‘기타’ 입력을 받지 않는 문항입니다.'); break; }
        if (other.length > OTHER_MAX) { err(`‘기타’ 입력은 ${OTHER_MAX}자 이하여야 합니다.`); break; }
        if (q.type === 'SINGLE_CHOICE' && picked.length + (other ? 1 : 0) > 1) { err('하나만 고를 수 있습니다.'); break; }
        n.optionIds = picked;
        n.otherText = other || null;
        break;
      }
      case 'TEXT':
      case 'LONG_TEXT': {
        const t = clean(a!.text);
        const max = q.type === 'TEXT' ? TEXT_MAX : LONG_TEXT_MAX;
        if (t.length > max) { err(`${max}자 이하로 입력하세요.`); break; }
        if (q.type === 'TEXT' && /[\r\n]/.test(t)) { err('한 줄로 입력하세요.'); break; }
        n.text = t;
        break;
      }
      case 'SCALE': {
        const [min, max] = scaleRange(q);
        const v = a!.number;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) { err(`${min}–${max} 사이 정수를 고르세요.`); break; }
        n.number = v;
        break;
      }
      case 'DATE': {
        const d = clean(a!.date);
        if (!isValidYmd(d)) { err('날짜 형식(YYYY-MM-DD)이 올바르지 않습니다.'); break; }
        n.date = d;
        break;
      }
      case 'RANKING': {
        if (picked.length !== optIds.size || new Set(picked).size !== picked.length || picked.some((id) => !optIds.has(id))) {
          err('모든 보기의 순위를 한 번씩 정하세요.');
          break;
        }
        n.optionIds = picked;
        break;
      }
    }
    out.push(n);
  }
  if (errors.length) throw new AnswerValidationError(errors);
  return out;
}

// ───────────── 결과 공개 ─────────────

export interface ResultsAccessInput {
  /** 작성자 또는 OWNER/EXECUTIVE */
  canManage: boolean;
  inAudience: boolean;
  responded: boolean;
  closed: boolean;
  visibility: SurveyResultsVisibility;
}

/**
 * 결과 열람 가능 여부.
 * - 관리자(작성자·OWNER·EXECUTIVE)는 언제나 (AUTHOR_ONLY 도 관리자 범위)
 * - 그 외에는 대상자만: AFTER_RESPONSE=응답한 뒤, AFTER_CLOSE=마감 후, ALWAYS=항상
 */
export function canViewResults(i: ResultsAccessInput): boolean {
  if (i.canManage) return true;
  if (!i.inAudience) return false;
  switch (i.visibility) {
    case 'AUTHOR_ONLY': return false;
    case 'AFTER_RESPONSE': return i.responded;
    case 'AFTER_CLOSE': return i.closed;
    case 'ALWAYS': return true;
  }
}

/** 익명 설문 소집단 보호: 응답 3명 미만이면 결과(집계 포함)를 누구에게도 보이지 않는다 */
export function resultsLocked(anonymity: SurveyAnonymity, responseCount: number): boolean {
  return anonymity === 'ANONYMOUS' && responseCount < ANONYMOUS_MIN_RESPONSES;
}

export type EffectiveStatus = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'CLOSED';
/** 화면에 보이는 상태: 시작 전 OPEN 은 '예정', 마감 시각이 지난 OPEN 은 '마감' */
export function effectiveStatus(s: { status: SurveyStatus; opensAt: Date | null; closesAt: Date | null }, now = new Date()): EffectiveStatus {
  if (s.status === 'DRAFT') return 'DRAFT';
  if (s.status === 'CLOSED') return 'CLOSED';
  if (s.closesAt && s.closesAt <= now) return 'CLOSED';
  if (s.opensAt && s.opensAt > now) return 'SCHEDULED';
  return 'OPEN';
}

// ───────────── 집계 ─────────────

export interface StoredAnswer {
  questionId: string;
  optionIds: string[];
  otherText: string | null;
  text: string | null;
  number: number | null;
  /** YYYY-MM-DD */
  date: string | null;
}

export type QuestionResult =
  | { questionId: string; type: 'SINGLE_CHOICE' | 'MULTI_CHOICE'; answered: number; options: { optionId: string; label: string; count: number }[]; otherCount: number; otherTexts: string[] }
  | { questionId: string; type: 'SCALE'; answered: number; min: number; max: number; distribution: { value: number; count: number }[]; average: number | null }
  | { questionId: string; type: 'DATE'; answered: number; dates: { date: string; count: number }[] }
  | { questionId: string; type: 'RANKING'; answered: number; options: { optionId: string; label: string; averageRank: number | null; firstCount: number; score: number }[] }
  | { questionId: string; type: 'TEXT' | 'LONG_TEXT'; answered: number; texts: string[] };

/** Fisher–Yates (암호학적 난수) — 익명 응답 순서 노출 방지 */
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 문항별 집계. 자유 서술·'기타' 입력은 순서를 섞어 돌려준다(응답 순서로 사람을 추정하지 못하게).
 */
export function aggregate(questions: RuleQuestion[], answers: StoredAnswer[]): QuestionResult[] {
  const byQ = new Map<string, StoredAnswer[]>();
  for (const a of answers) byQ.set(a.questionId, [...(byQ.get(a.questionId) ?? []), a]);
  return [...questions].sort((x, y) => x.order - y.order).map((q): QuestionResult => {
    const list = byQ.get(q.id) ?? [];
    const opts = [...q.options].sort((x, y) => x.order - y.order);
    switch (q.type) {
      case 'SINGLE_CHOICE':
      case 'MULTI_CHOICE': {
        const counts = new Map(opts.map((o) => [o.id, 0]));
        const otherTexts: string[] = [];
        for (const a of list) {
          for (const id of a.optionIds) if (counts.has(id)) counts.set(id, counts.get(id)! + 1);
          if (a.otherText) otherTexts.push(a.otherText);
        }
        return {
          questionId: q.id, type: q.type, answered: list.length,
          options: opts.map((o) => ({ optionId: o.id, label: o.label, count: counts.get(o.id)! })),
          otherCount: otherTexts.length, otherTexts: shuffle(otherTexts),
        };
      }
      case 'SCALE': {
        const [min, max] = scaleRange(q);
        const dist = new Map<number, number>();
        for (let v = min; v <= max; v++) dist.set(v, 0);
        let sum = 0;
        let n = 0;
        for (const a of list) if (a.number !== null && dist.has(a.number)) { dist.set(a.number, dist.get(a.number)! + 1); sum += a.number; n += 1; }
        return { questionId: q.id, type: 'SCALE', answered: n, min, max, distribution: [...dist].map(([value, count]) => ({ value, count })), average: n ? round2(sum / n) : null };
      }
      case 'DATE': {
        const m = new Map<string, number>();
        for (const a of list) if (a.date) m.set(a.date, (m.get(a.date) ?? 0) + 1);
        return { questionId: q.id, type: 'DATE', answered: list.length, dates: [...m].sort(([x], [y]) => x.localeCompare(y)).map(([date, count]) => ({ date, count })) };
      }
      case 'RANKING': {
        const n = opts.length;
        const stat = new Map(opts.map((o) => [o.id, { sum: 0, cnt: 0, first: 0, score: 0 }]));
        for (const a of list) {
          a.optionIds.forEach((id, idx) => {
            const s = stat.get(id);
            if (!s) return;
            s.sum += idx + 1;
            s.cnt += 1;
            s.score += n - idx; // 보르다 점수: 1위 n점 … 꼴찌 1점
            if (idx === 0) s.first += 1;
          });
        }
        return {
          questionId: q.id, type: 'RANKING', answered: list.length,
          options: opts
            .map((o) => {
              const s = stat.get(o.id)!;
              return { optionId: o.id, label: o.label, averageRank: s.cnt ? round2(s.sum / s.cnt) : null, firstCount: s.first, score: s.score };
            })
            .sort((x, y) => y.score - x.score),
        };
      }
      case 'TEXT':
      case 'LONG_TEXT':
        return { questionId: q.id, type: q.type, answered: list.length, texts: shuffle(list.map((a) => a.text ?? '').filter(Boolean)) };
    }
  });
}

/** 내보내기·결과 표시용 응답 한 칸 문자열 */
export function answerCell(q: RuleQuestion, a: StoredAnswer | undefined): string {
  if (!a) return '';
  const label = new Map(q.options.map((o) => [o.id, o.label]));
  switch (q.type) {
    case 'SINGLE_CHOICE':
    case 'MULTI_CHOICE':
      return [...a.optionIds.map((id) => label.get(id) ?? ''), ...(a.otherText ? [`기타: ${a.otherText}`] : [])].filter(Boolean).join(', ');
    case 'RANKING':
      return a.optionIds.map((id, i) => `${i + 1}. ${label.get(id) ?? ''}`).join(' > ');
    case 'SCALE':
      return a.number === null ? '' : String(a.number);
    case 'DATE':
      return a.date ?? '';
    case 'TEXT':
    case 'LONG_TEXT':
      return a.text ?? '';
  }
}
