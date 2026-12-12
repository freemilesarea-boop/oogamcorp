import type { Answer, Anonymity, QuestionResult, QuestionType, SurveyQuestion } from './types';

/** 응답 3명 미만 익명 설문 결과 비공개 기준 (서버와 같은 값) */
export const ANONYMOUS_MIN_RESPONSES = 3;

export const CHOICE_TYPES: QuestionType[] = ['SINGLE_CHOICE', 'MULTI_CHOICE', 'RANKING'];
export const hasOptions = (t: QuestionType) => CHOICE_TYPES.includes(t);

// ───────────── 빌더 ─────────────

export interface DraftQuestion {
  /** 화면 전용 키 (드래그 정렬용) */
  key: string;
  type: QuestionType;
  title: string;
  description: string;
  required: boolean;
  scale: '1-5' | '0-10';
  scaleMinLabel: string;
  scaleMaxLabel: string;
  allowOther: boolean;
  options: string[];
}

let seq = 0;
export function newKey(): string {
  seq += 1;
  return `q${Date.now().toString(36)}${seq}`;
}

export function emptyQuestion(type: QuestionType = 'SINGLE_CHOICE'): DraftQuestion {
  return { key: newKey(), type, title: '', description: '', required: false, scale: '1-5', scaleMinLabel: '', scaleMaxLabel: '', allowOther: false, options: hasOptions(type) ? ['', ''] : [] };
}

export function fromQuestion(q: SurveyQuestion): DraftQuestion {
  return {
    key: newKey(), type: q.type, title: q.title, description: q.description ?? '', required: q.required,
    scale: q.scaleMin === 0 ? '0-10' : '1-5', scaleMinLabel: q.scaleMinLabel ?? '', scaleMaxLabel: q.scaleMaxLabel ?? '', allowOther: q.allowOther,
    options: q.options.map((o) => o.label),
  };
}

/** 유형을 바꿀 때 보기·기타 설정 정리 */
export function changeType(q: DraftQuestion, type: QuestionType): DraftQuestion {
  const opts = hasOptions(type) ? (q.options.length >= 2 ? q.options : [...q.options, '', ''].slice(0, Math.max(2, q.options.length))) : [];
  return { ...q, type, options: opts, allowOther: type === 'SINGLE_CHOICE' || type === 'MULTI_CHOICE' ? q.allowOther : false };
}

export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  if (to < 0 || to >= arr.length || from === to) return arr;
  const a = [...arr];
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
}

/** 빌더 검증 — 오류 문구 목록 (비어 있으면 저장 가능) */
export function validateDraft(d: { title: string; questions: DraftQuestion[]; anonymity: Anonymity; allowEdit: boolean; opensAt: string; closesAt: string }, forPublish = false): string[] {
  const errs: string[] = [];
  if (!d.title.trim()) errs.push('설문 제목을 입력하세요.');
  if (forPublish && d.questions.length === 0) errs.push('문항을 하나 이상 추가하세요.');
  d.questions.forEach((q, i) => {
    const n = `${i + 1}번 문항`;
    if (!q.title.trim()) errs.push(`${n}: 질문을 입력하세요.`);
    if (hasOptions(q.type)) {
      const opts = q.options.map((o) => o.trim()).filter(Boolean);
      if (opts.length < 2) errs.push(`${n}: 보기를 2개 이상 입력하세요.`);
      else if (new Set(opts).size !== opts.length) errs.push(`${n}: 같은 보기가 있습니다.`);
    }
  });
  if (d.anonymity === 'ANONYMOUS' && d.allowEdit) errs.push('익명 설문은 응답 수정을 허용할 수 없습니다.');
  if (d.opensAt && d.closesAt && new Date(d.closesAt) <= new Date(d.opensAt)) errs.push('마감 시각은 시작 시각보다 뒤여야 합니다.');
  return errs;
}

/** 익명 설문에 자유 서술 문항이 있으면 작성자에게 경고 */
export function freeTextWarning(anonymity: Anonymity, questions: { type: QuestionType; allowOther?: boolean }[]): string | null {
  if (anonymity !== 'ANONYMOUS') return null;
  const n = questions.filter((q) => q.type === 'TEXT' || q.type === 'LONG_TEXT' || q.allowOther).length;
  return n ? `자유 서술 응답(${n}개 문항)은 문체·내용으로 응답자를 짐작할 수 있습니다. 꼭 필요한 문항만 두고, 응답자에게도 개인을 특정할 내용을 쓰지 않도록 안내하세요.` : null;
}

export function toPayloadQuestion(q: DraftQuestion) {
  const [min, max] = q.scale === '0-10' ? [0, 10] : [1, 5];
  return {
    type: q.type,
    title: q.title.trim(),
    description: q.description.trim() || null,
    required: q.required,
    ...(q.type === 'SCALE' ? { scaleMin: min, scaleMax: max, scaleMinLabel: q.scaleMinLabel.trim() || null, scaleMaxLabel: q.scaleMaxLabel.trim() || null } : {}),
    allowOther: q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE' ? q.allowOther : false,
    options: hasOptions(q.type) ? q.options.map((o) => o.trim()).filter(Boolean).map((label) => ({ label })) : [],
  };
}

// ───────────── 응답 ─────────────

export function emptyAnswer(q: SurveyQuestion): Answer {
  return { questionId: q.id, optionIds: q.type === 'RANKING' ? q.options.map((o) => o.id) : [], otherText: null, text: null, number: null, date: null };
}

export function isAnswered(q: SurveyQuestion, a: Answer | undefined): boolean {
  if (!a) return false;
  switch (q.type) {
    case 'SINGLE_CHOICE':
    case 'MULTI_CHOICE': return a.optionIds.length > 0 || !!a.otherText?.trim();
    case 'TEXT':
    case 'LONG_TEXT': return !!a.text?.trim();
    case 'SCALE': return a.number !== null;
    case 'DATE': return !!a.date;
    case 'RANKING': return a.optionIds.length === q.options.length;
  }
}

/** 필수인데 답하지 않은 문항 id */
export function missingRequired(questions: SurveyQuestion[], answers: Record<string, Answer>): string[] {
  return questions.filter((q) => q.required && !isAnswered(q, answers[q.id])).map((q) => q.id);
}

/** 제출 본문: 답한 문항만 */
export function toSubmitPayload(questions: SurveyQuestion[], answers: Record<string, Answer>) {
  return {
    answers: questions
      .filter((q) => isAnswered(q, answers[q.id]))
      .map((q) => {
        const a = answers[q.id];
        return {
          questionId: q.id,
          ...(hasOptions(q.type) ? { optionIds: a.optionIds } : {}),
          ...(a.otherText?.trim() ? { otherText: a.otherText.trim() } : {}),
          ...(q.type === 'TEXT' || q.type === 'LONG_TEXT' ? { text: a.text?.trim() ?? '' } : {}),
          ...(q.type === 'SCALE' ? { number: a.number } : {}),
          ...(q.type === 'DATE' ? { date: a.date } : {}),
        };
      }),
  };
}

// ───────────── 결과 ─────────────

export const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);

/** 선택형 막대그래프 데이터 (기타 포함, 비율은 문항 응답자 기준) */
export function choiceChartData(r: Extract<QuestionResult, { type: 'SINGLE_CHOICE' | 'MULTI_CHOICE' }>) {
  const rows = r.options.map((o) => ({ label: o.label, count: o.count, percent: pct(o.count, r.answered) }));
  if (r.otherCount > 0) rows.push({ label: '기타', count: r.otherCount, percent: pct(r.otherCount, r.answered) });
  return rows;
}

export function scaleChartData(r: Extract<QuestionResult, { type: 'SCALE' }>) {
  return r.distribution.map((d) => ({ label: String(d.value), count: d.count, percent: pct(d.count, r.answered) }));
}

export function rankingRows(r: Extract<QuestionResult, { type: 'RANKING' }>) {
  return [...r.options].sort((a, b) => b.score - a.score || (a.averageRank ?? 99) - (b.averageRank ?? 99)).map((o, i) => ({ ...o, place: i + 1 }));
}

/** 가장 많이 고른 보기 (동률이면 모두) */
export function topChoices(r: Extract<QuestionResult, { type: 'SINGLE_CHOICE' | 'MULTI_CHOICE' }>): string[] {
  const max = Math.max(0, ...r.options.map((o) => o.count));
  return max === 0 ? [] : r.options.filter((o) => o.count === max).map((o) => o.label);
}

export function formatRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined ? '-' : `${rate.toFixed(rate % 1 === 0 ? 0 : 1)}%`;
}

/** datetime-local 입력값 ↔ ISO */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v: string): string | null {
  return v ? new Date(v).toISOString() : null;
}
