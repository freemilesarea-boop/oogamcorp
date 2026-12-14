import { randomUUID } from 'node:crypto';
import type { ReviewCycleStatus, ReviewKind } from '@prisma/client';

/**
 * 인사평가 순수 규칙 (DB 없이 단위 테스트 가능)
 *  - 양식(섹션·질문) 검증·정규화
 *  - 평가서 답변 검증
 *  - 단계 진행 순서 (동료 평가·보정 건너뛰기)
 *  - 보정 화면 등급 분포
 *  - 동료 평가 익명 요약 (응답 3명 미만이면 집계 비공개)
 */

export class ReviewRuleError extends Error {}

/** 동료 평가 집계는 응답이 이 수 이상일 때만 피평가자에게 공개 */
export const PEER_MIN_RESPONSES = 3;
export const MAX_PEERS = 5;
export const RATING_MIN = 1;
export const RATING_MAX = 5;
export const TEXT_ANSWER_MAX = 5000;

export const QUESTION_TYPES = ['RATING', 'COMPETENCY', 'TEXT', 'OKR'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const REVIEW_KINDS: ReviewKind[] = ['SELF', 'PEER', 'MANAGER'];

export const DEFAULT_RATING_LABELS = ['기대 이하', '개선 필요', '기대 충족', '기대 초과', '탁월'];

export interface TemplateQuestion {
  id: string;
  type: QuestionType;
  title: string;
  description?: string | null;
  required?: boolean;
  /** 이 질문을 보는 평가 종류 (비우면 전부) */
  kinds?: ReviewKind[];
  /** RATING: 1~5 각 라벨 */
  scaleLabels?: string[];
  /** COMPETENCY: 평가할 역량 이름 */
  competencies?: string[];
}
export interface TemplateSection {
  id: string;
  title: string;
  description?: string | null;
  questions: TemplateQuestion[];
}
export interface TemplateSnapshot {
  name: string;
  ratingLabels: string[];
  sections: TemplateSection[];
}

export type AnswerValue = number | string | Record<string, number>;
export type Answers = Record<string, AnswerValue>;

/** 양식을 고르지 않고 주기를 만들 때 쓰는 기본 양식 */
export const DEFAULT_TEMPLATE: TemplateSnapshot = {
  name: '기본 평가 양식',
  ratingLabels: DEFAULT_RATING_LABELS,
  sections: [
    {
      id: 'results',
      title: '성과',
      questions: [
        { id: 'okr', type: 'OKR', title: '이번 기간 목표(OKR) 결과' },
        { id: 'achievement', type: 'RATING', title: '목표 달성도', required: true, scaleLabels: DEFAULT_RATING_LABELS },
        { id: 'highlights', type: 'TEXT', title: '주요 성과와 기여', required: true },
      ],
    },
    {
      id: 'competency',
      title: '역량',
      questions: [
        { id: 'competencies', type: 'COMPETENCY', title: '핵심 역량', competencies: ['협업', '문제 해결', '책임감', '커뮤니케이션'], required: true },
        { id: 'strengths', type: 'TEXT', title: '강점', kinds: ['PEER', 'MANAGER'] },
        { id: 'growth', type: 'TEXT', title: '성장할 점·다음 기간 목표', required: false },
      ],
    },
  ],
};

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

function normalizeLabels(v: unknown, fallback: string[]): string[] {
  if (v === undefined || v === null) return [...fallback];
  if (!Array.isArray(v) || v.length !== RATING_MAX) throw new ReviewRuleError(`등급 라벨은 ${RATING_MAX}개여야 합니다.`);
  return v.map((x, i) => str(x, 40) ?? fallback[i]);
}

/** 양식 입력 검증·정규화. 질문 id 가 없거나 중복이면 새로 붙인다 */
export function normalizeTemplate(input: { name?: unknown; ratingLabels?: unknown; sections?: unknown }): TemplateSnapshot {
  const name = str(input.name, 200);
  if (!name) throw new ReviewRuleError('양식 이름을 입력하세요.');
  const ratingLabels = normalizeLabels(input.ratingLabels, DEFAULT_RATING_LABELS);
  if (!Array.isArray(input.sections) || input.sections.length === 0) throw new ReviewRuleError('섹션을 하나 이상 추가하세요.');
  if (input.sections.length > 20) throw new ReviewRuleError('섹션은 20개까지입니다.');
  const used = new Set<string>();
  const newId = (raw: unknown): string => {
    const id = typeof raw === 'string' && ID_RE.test(raw) && !used.has(raw) ? raw : randomUUID().slice(0, 8);
    used.add(id);
    return id;
  };
  let questionCount = 0;
  let answerable = 0;
  const sections = input.sections.map((s: unknown, si: number): TemplateSection => {
    const sec = (s ?? {}) as Record<string, unknown>;
    const title = str(sec.title, 200);
    if (!title) throw new ReviewRuleError(`${si + 1}번째 섹션 제목을 입력하세요.`);
    const qs = Array.isArray(sec.questions) ? sec.questions : [];
    const questions = qs.map((q: unknown, qi: number): TemplateQuestion => {
      const raw = (q ?? {}) as Record<string, unknown>;
      const type = raw.type as QuestionType;
      if (!QUESTION_TYPES.includes(type)) throw new ReviewRuleError(`'${title}' 섹션 ${qi + 1}번째 질문의 유형이 올바르지 않습니다.`);
      const qTitle = str(raw.title, 500);
      if (!qTitle) throw new ReviewRuleError(`'${title}' 섹션 ${qi + 1}번째 질문 제목을 입력하세요.`);
      const out: TemplateQuestion = { id: newId(raw.id), type, title: qTitle };
      const desc = str(raw.description, 2000);
      if (desc) out.description = desc;
      if (type !== 'OKR') {
        out.required = raw.required === true;
        answerable += 1;
      }
      if (Array.isArray(raw.kinds) && raw.kinds.length) {
        const kinds = [...new Set(raw.kinds.filter((k): k is ReviewKind => REVIEW_KINDS.includes(k as ReviewKind)))];
        if (!kinds.length) throw new ReviewRuleError(`'${qTitle}' 질문의 대상 평가 종류가 올바르지 않습니다.`);
        if (kinds.length < REVIEW_KINDS.length) out.kinds = kinds;
      }
      if (type === 'RATING') out.scaleLabels = normalizeLabels(raw.scaleLabels, ratingLabels);
      if (type === 'COMPETENCY') {
        const list = Array.isArray(raw.competencies) ? [...new Set(raw.competencies.map((c) => str(c, 100)).filter((c): c is string => !!c))] : [];
        if (!list.length) throw new ReviewRuleError(`'${qTitle}' 질문에 평가할 역량을 하나 이상 입력하세요.`);
        if (list.length > 15) throw new ReviewRuleError('역량은 질문당 15개까지입니다.');
        out.competencies = list;
      }
      return out;
    });
    questionCount += questions.length;
    const out: TemplateSection = { id: newId(sec.id), title, questions };
    const desc = str(sec.description, 2000);
    if (desc) out.description = desc;
    return out;
  });
  if (questionCount > 100) throw new ReviewRuleError('질문은 100개까지입니다.');
  if (!answerable) throw new ReviewRuleError('답변할 질문(등급·역량·서술)을 하나 이상 추가하세요.');
  return { name, ratingLabels, sections };
}

/** DB JSON → 스냅샷 (손상된 값은 기본 양식) */
export function asSnapshot(v: unknown): TemplateSnapshot {
  const o = v as Partial<TemplateSnapshot> | null;
  if (!o || !Array.isArray(o.sections) || !Array.isArray(o.ratingLabels)) return DEFAULT_TEMPLATE;
  return o as TemplateSnapshot;
}

export const appliesTo = (q: TemplateQuestion, kind: ReviewKind): boolean => !q.kinds?.length || q.kinds.includes(kind);

/** 이 평가 종류가 답해야 하는 질문 (OKR 블록 제외) */
export function questionsFor(t: TemplateSnapshot, kind: ReviewKind): TemplateQuestion[] {
  return t.sections.flatMap((s) => s.questions).filter((q) => q.type !== 'OKR' && appliesTo(q, kind));
}

const isRating = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= RATING_MIN && v <= RATING_MAX;

/**
 * 답변 검증·정규화. 양식에 없는 질문·형식이 틀린 값은 버리지 않고 오류로 알린다.
 * submit=true 면 필수 질문(역량형은 모든 역량)에 답이 있어야 한다.
 */
export function validateAnswers(t: TemplateSnapshot, kind: ReviewKind, input: unknown, submit: boolean): Answers {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new ReviewRuleError('답변 형식이 올바르지 않습니다.');
  const raw = input as Record<string, unknown>;
  const qs = questionsFor(t, kind);
  const byId = new Map(qs.map((q) => [q.id, q]));
  const out: Answers = {};
  for (const [id, v] of Object.entries(raw)) {
    const q = byId.get(id);
    if (!q) throw new ReviewRuleError('양식에 없는 질문에 대한 답변이 있습니다.');
    if (v === null || v === undefined || v === '') continue;
    if (q.type === 'RATING') {
      if (!isRating(v)) throw new ReviewRuleError(`'${q.title}' 등급은 ${RATING_MIN}~${RATING_MAX} 사이 정수여야 합니다.`);
      out[id] = v;
    } else if (q.type === 'TEXT') {
      if (typeof v !== 'string') throw new ReviewRuleError(`'${q.title}' 답변은 글이어야 합니다.`);
      if (v.length > TEXT_ANSWER_MAX) throw new ReviewRuleError(`'${q.title}' 답변은 ${TEXT_ANSWER_MAX}자까지입니다.`);
      if (v.trim()) out[id] = v;
    } else if (q.type === 'COMPETENCY') {
      if (typeof v !== 'object' || Array.isArray(v)) throw new ReviewRuleError(`'${q.title}' 답변 형식이 올바르지 않습니다.`);
      const m: Record<string, number> = {};
      for (const [c, r] of Object.entries(v as Record<string, unknown>)) {
        if (!q.competencies?.includes(c)) throw new ReviewRuleError(`'${q.title}' 에 없는 역량입니다.`);
        if (r === null || r === undefined) continue;
        if (!isRating(r)) throw new ReviewRuleError(`'${q.title}' 등급은 ${RATING_MIN}~${RATING_MAX} 사이 정수여야 합니다.`);
        m[c] = r;
      }
      if (Object.keys(m).length) out[id] = m;
    }
  }
  if (submit) {
    for (const q of qs) {
      if (!q.required) continue;
      const v = out[q.id];
      const missing = v === undefined || (q.type === 'COMPETENCY' && (q.competencies ?? []).some((c) => (v as Record<string, number>)[c] === undefined));
      if (missing) throw new ReviewRuleError(`필수 질문 '${q.title}' 에 답하세요.`);
    }
  }
  return out;
}

// ───────────── 단계 ─────────────

export interface StageConfig {
  status: ReviewCycleStatus;
  peerEnabled: boolean;
  calibrationEnabled: boolean;
}

export const STAGE_ORDER: ReviewCycleStatus[] = ['DRAFT', 'SELF', 'PEER', 'MANAGER', 'CALIBRATION', 'RELEASED', 'CLOSED'];

export function enabledStages(c: Omit<StageConfig, 'status'>): ReviewCycleStatus[] {
  return STAGE_ORDER.filter((s) => (s !== 'PEER' || c.peerEnabled) && (s !== 'CALIBRATION' || c.calibrationEnabled));
}

/** 다음 단계 (마지막이면 null) */
export function nextStage(c: StageConfig): ReviewCycleStatus | null {
  const list = enabledStages(c);
  const i = list.indexOf(c.status);
  if (i < 0) {
    // 진행 중에 단계를 끈 경우: 원래 순서상 다음으로 켜진 단계
    const j = STAGE_ORDER.indexOf(c.status);
    return list.find((s) => STAGE_ORDER.indexOf(s) > j) ?? null;
  }
  return list[i + 1] ?? null;
}

/** 이 단계에서 작성할 수 있는지. 자기 평가는 동료 평가 단계까지 늦게 제출 가능 */
export function canWriteKind(kind: ReviewKind, c: StageConfig): boolean {
  if (kind === 'SELF') return c.status === 'SELF' || (c.status === 'PEER' && c.peerEnabled);
  if (kind === 'PEER') return c.peerEnabled && c.status === 'PEER';
  return c.status === 'MANAGER';
}

/** 동료 지명은 시작 전·자기 평가·동료 평가 단계에서 */
export const canNominate = (c: StageConfig): boolean => c.peerEnabled && ['DRAFT', 'SELF', 'PEER'].includes(c.status);

export const isReleased = (s: ReviewCycleStatus): boolean => s === 'RELEASED' || s === 'CLOSED';

/** 단계별 마감일 필드 (없으면 null) */
export function dueFieldOf(stage: ReviewCycleStatus): 'selfDueDate' | 'peerDueDate' | 'managerDueDate' | 'calibrationDueDate' | null {
  return ({ SELF: 'selfDueDate', PEER: 'peerDueDate', MANAGER: 'managerDueDate', CALIBRATION: 'calibrationDueDate' } as const)[stage as 'SELF'] ?? null;
}

/** 마감 임박 알림 대상일: 마감 2일 전부터 마감일까지 (YYYY-MM-DD 비교) */
export function inReminderWindow(due: string, today: string, daysBefore = 2): boolean {
  const d = new Date(`${due}T00:00:00Z`).getTime();
  const t = new Date(`${today}T00:00:00Z`).getTime();
  return t <= d && t >= d - daysBefore * 86_400_000;
}

/** 마감일 순서 검증: 자기 ≤ 동료 ≤ 매니저 ≤ 보정 (지정된 것끼리) */
export function dueOrderError(d: { selfDueDate?: string | null; peerDueDate?: string | null; managerDueDate?: string | null; calibrationDueDate?: string | null }): string | null {
  const seq = [d.selfDueDate, d.peerDueDate, d.managerDueDate, d.calibrationDueDate].filter((x): x is string => !!x);
  for (let i = 1; i < seq.length; i++) if (seq[i] < seq[i - 1]) return '단계 마감일은 자기 평가 → 동료 평가 → 매니저 평가 → 보정 순서여야 합니다.';
  return null;
}

// ───────────── 보정 분포 ─────────────

export interface DistributionRow {
  department: string;
  counts: number[];
  total: number;
  average: number | null;
}

/** 부서별 등급 분포 (counts[0] = 1등급 인원). 등급 없는 사람은 total 에서 제외 */
export function ratingDistribution(rows: { department: string | null; rating: number | null }[]): { departments: DistributionRow[]; overall: DistributionRow } {
  const make = (department: string): DistributionRow => ({ department, counts: [0, 0, 0, 0, 0], total: 0, average: null });
  const map = new Map<string, DistributionRow>();
  const overall = make('전체');
  const sums = new Map<DistributionRow, number>();
  for (const r of rows) {
    if (!isRating(r.rating)) continue;
    const key = r.department ?? '부서 없음';
    const d = map.get(key) ?? make(key);
    map.set(key, d);
    for (const t of [d, overall]) {
      t.counts[r.rating - 1] += 1;
      t.total += 1;
      sums.set(t, (sums.get(t) ?? 0) + r.rating);
    }
  }
  for (const t of [...map.values(), overall]) t.average = t.total ? Math.round(((sums.get(t) ?? 0) / t.total) * 100) / 100 : null;
  return { departments: [...map.values()].sort((a, b) => a.department.localeCompare(b.department, 'ko')), overall };
}

// ───────────── 동료 평가 익명 요약 ─────────────

export interface PeerSummary {
  responded: number;
  /** AGGREGATED: 3명 이상 — 등급 평균 + 서술(작성자 없음) / TEXT_ONLY: 3명 미만이지만 주기 설정으로 서술만 / HIDDEN: 비공개 */
  mode: 'AGGREGATED' | 'TEXT_ONLY' | 'HIDDEN' | 'NONE';
  ratings: { questionId: string; title: string; average: number; count: number }[];
  competencies: { questionId: string; title: string; items: { name: string; average: number; count: number }[] }[];
  texts: { questionId: string; title: string; answers: string[] }[];
}

const avg = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100;

/**
 * 피평가자에게 보여줄 동료 평가 요약. 작성자 정보는 입력부터 받지 않는다(답변만).
 * 서술 답변은 가나다순으로 섞어 제출 순서로 작성자를 추정할 수 없게 한다.
 */
export function peerSummary(t: TemplateSnapshot, answers: Answers[], showTextWhenFew: boolean): PeerSummary {
  const responded = answers.length;
  const empty: PeerSummary = { responded, mode: responded ? 'HIDDEN' : 'NONE', ratings: [], competencies: [], texts: [] };
  if (!responded) return empty;
  const aggregated = responded >= PEER_MIN_RESPONSES;
  if (!aggregated && !showTextWhenFew) return empty;
  const qs = questionsFor(t, 'PEER');
  const out: PeerSummary = { responded, mode: aggregated ? 'AGGREGATED' : 'TEXT_ONLY', ratings: [], competencies: [], texts: [] };
  for (const q of qs) {
    if (q.type === 'TEXT') {
      const list = answers.map((a) => a[q.id]).filter((v): v is string => typeof v === 'string' && !!v.trim()).sort((a, b) => a.localeCompare(b, 'ko'));
      if (list.length) out.texts.push({ questionId: q.id, title: q.title, answers: list });
    } else if (aggregated && q.type === 'RATING') {
      const xs = answers.map((a) => a[q.id]).filter(isRating);
      if (xs.length) out.ratings.push({ questionId: q.id, title: q.title, average: avg(xs), count: xs.length });
    } else if (aggregated && q.type === 'COMPETENCY') {
      const items = (q.competencies ?? []).map((name) => {
        const xs = answers.map((a) => (a[q.id] as Record<string, number> | undefined)?.[name]).filter(isRating);
        return { name, average: xs.length ? avg(xs) : 0, count: xs.length };
      }).filter((i) => i.count > 0);
      if (items.length) out.competencies.push({ questionId: q.id, title: q.title, items });
    }
  }
  return out;
}
