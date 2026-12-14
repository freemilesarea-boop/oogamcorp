import type { Answers, CycleStatus, CycleType, QuestionType, ReviewKind, TemplateQuestion, TemplateSection, TemplateSnapshot, WriteStatus } from './types';

export const STAGE_LABELS: Record<CycleStatus, string> = {
  DRAFT: '준비 중', SELF: '자기 평가', PEER: '동료 평가', MANAGER: '매니저 평가', CALIBRATION: '보정', RELEASED: '결과 공개', CLOSED: '종료',
};
export const STAGE_TONE: Record<CycleStatus, 'muted' | 'info' | 'warning' | 'success' | 'outline'> = {
  DRAFT: 'muted', SELF: 'info', PEER: 'info', MANAGER: 'info', CALIBRATION: 'warning', RELEASED: 'success', CLOSED: 'outline',
};
export const CYCLE_TYPE_LABELS: Record<CycleType, string> = { QUARTERLY: '분기', HALF_YEARLY: '반기', ANNUAL: '연간', ADHOC: '수시' };
export const KIND_LABELS: Record<ReviewKind, string> = { SELF: '자기 평가', PEER: '동료 평가', MANAGER: '매니저 평가' };
export const WRITE_STATUS_LABELS: Record<WriteStatus, string> = { NOT_STARTED: '미작성', DRAFT: '작성 중', SUBMITTED: '제출 완료' };
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = { RATING: '등급(1~5)', COMPETENCY: '역량 평가', TEXT: '서술형', OKR: 'OKR 결과(읽기 전용)' };
export const DEFAULT_RATING_LABELS = ['기대 이하', '개선 필요', '기대 충족', '기대 초과', '탁월'];

const STAGE_ORDER: CycleStatus[] = ['DRAFT', 'SELF', 'PEER', 'MANAGER', 'CALIBRATION', 'RELEASED', 'CLOSED'];

/** 주기 설정에 따라 켜진 단계 (서버 review-rules.enabledStages 와 같은 규칙) */
export function enabledStages(c: { peerEnabled: boolean; calibrationEnabled: boolean }): CycleStatus[] {
  return STAGE_ORDER.filter((s) => (s !== 'PEER' || c.peerEnabled) && (s !== 'CALIBRATION' || c.calibrationEnabled));
}

/** 진행 표시: 각 단계가 지났는지·현재인지 */
export function stageSteps(c: { status: CycleStatus; peerEnabled: boolean; calibrationEnabled: boolean }) {
  const list = enabledStages(c);
  const cur = STAGE_ORDER.indexOf(c.status);
  return list.map((s) => {
    const i = STAGE_ORDER.indexOf(s);
    return { stage: s, label: STAGE_LABELS[s], state: i < cur ? 'done' : i === cur ? 'current' : 'todo' } as const;
  });
}

export const appliesTo = (q: TemplateQuestion, kind: ReviewKind) => !q.kinds?.length || q.kinds.includes(kind);

/** 이 평가 종류에서 보이는 섹션 (OKR 블록 포함, 해당 질문이 하나도 없는 섹션 제외) */
export function sectionsFor(t: TemplateSnapshot, kind: ReviewKind): TemplateSection[] {
  return t.sections.map((s) => ({ ...s, questions: s.questions.filter((q) => appliesTo(q, kind)) })).filter((s) => s.questions.length > 0);
}

function answered(q: TemplateQuestion, v: Answers[string] | undefined): boolean {
  if (v === undefined || v === null) return false;
  if (q.type === 'TEXT') return typeof v === 'string' && v.trim().length > 0;
  if (q.type === 'RATING') return typeof v === 'number';
  if (q.type === 'COMPETENCY') return typeof v === 'object' && (q.competencies ?? []).every((c) => typeof (v as Record<string, number>)[c] === 'number');
  return false;
}

/** 작성 진행률과 아직 답하지 않은 필수 질문 (OKR 블록 제외) */
export function answerProgress(t: TemplateSnapshot, kind: ReviewKind, answers: Answers) {
  const qs = t.sections.flatMap((s) => s.questions).filter((q) => q.type !== 'OKR' && appliesTo(q, kind));
  const done = qs.filter((q) => answered(q, answers[q.id])).length;
  const missing = qs.filter((q) => q.required && !answered(q, answers[q.id])).map((q) => q.title);
  return { total: qs.length, done, missing };
}

/** 빈 값 제거 (임시 저장 전) */
export function cleanAnswers(a: Answers): Answers {
  const out: Answers = {};
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'object') {
      const m = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number'));
      if (Object.keys(m).length) out[k] = m;
    } else out[k] = v;
  }
  return out;
}

export function ratingText(r: number | null | undefined, labels: string[]): string {
  if (!r) return '—';
  return `${r} · ${labels[r - 1] ?? ''}`;
}

/** 마감까지 남은 일수 표시 (KST 날짜 기준) */
export function dueLabel(due: string | null, today: string): string | null {
  if (!due) return null;
  const d = Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
  if (d < 0) return `마감 ${-d}일 지남`;
  if (d === 0) return '오늘 마감';
  return `D-${d}`;
}

export function kstToday(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}`;

export function newQuestion(type: QuestionType): TemplateQuestion {
  const base: TemplateQuestion = { id: newId('q'), type, title: '' };
  if (type === 'RATING') return { ...base, required: true, scaleLabels: [...DEFAULT_RATING_LABELS] };
  if (type === 'COMPETENCY') return { ...base, required: true, competencies: ['협업', '문제 해결'] };
  if (type === 'OKR') return { ...base, title: '이번 기간 목표(OKR) 결과' };
  return { ...base, required: false };
}

export function newSection(): TemplateSection {
  return { id: newId('s'), title: '', questions: [newQuestion('RATING')] };
}

/** 양식 편집기 사전 검증 (서버도 같은 규칙으로 다시 검사) */
export function templateProblems(t: { name: string; sections: TemplateSection[] }): string[] {
  const out: string[] = [];
  if (!t.name.trim()) out.push('양식 이름을 입력하세요.');
  if (!t.sections.length) out.push('섹션을 하나 이상 추가하세요.');
  let answerable = 0;
  t.sections.forEach((s, i) => {
    if (!s.title.trim()) out.push(`${i + 1}번째 섹션 제목을 입력하세요.`);
    s.questions.forEach((q, j) => {
      if (!q.title.trim()) out.push(`${i + 1}-${j + 1} 질문 제목을 입력하세요.`);
      if (q.type === 'COMPETENCY' && !(q.competencies ?? []).some((c) => c.trim())) out.push(`${i + 1}-${j + 1} 질문에 역량을 입력하세요.`);
      if (q.type !== 'OKR') answerable += 1;
    });
  });
  if (t.sections.length && !answerable) out.push('답변할 질문(등급·역량·서술)을 하나 이상 추가하세요.');
  return out;
}

/** 분포 막대 너비(%) */
export function shares(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  return counts.map((c) => (total ? Math.round((c / total) * 100) : 0));
}
