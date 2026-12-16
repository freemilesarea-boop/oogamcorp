/**
 * 업무 보고(주간·월간) 공용 계산 — 웹 편집 화면과 API 가 같은 규칙을 쓴다.
 * 날짜는 한국 날짜 기준 'YYYY-MM-DD' 문자열.
 */

export const WORK_REPORT_PERIODS = ['WEEKLY', 'MONTHLY'] as const;
export type WorkReportPeriodKey = (typeof WORK_REPORT_PERIODS)[number];
export const WORK_REPORT_PERIOD_LABELS: Record<WorkReportPeriodKey, string> = { WEEKLY: '주간', MONTHLY: '월간' };

export type MetricDirection = 'HIGHER' | 'LOWER';
export const METRIC_DIRECTION_LABELS: Record<MetricDirection, string> = {
  HIGHER: '높을수록 좋음',
  LOWER: '낮을수록 좋음',
};

export type ChangeOutcome = 'improved' | 'worse' | 'same' | 'none';
export const CHANGE_OUTCOME_LABELS: Record<ChangeOutcome, string> = {
  improved: '좋아짐',
  worse: '나빠짐',
  same: '변화 없음',
  none: '비교 없음',
};

const pad = (n: number) => String(n).padStart(2, '0');
const toYmd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const fromYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export function isYmd(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return toYmd(fromYmd(s)) === s;
}

/** 오늘(한국 시간) 'YYYY-MM-DD' */
export function todayKst(now: Date = new Date()): string {
  return toYmd(new Date(now.getTime() + 9 * 3_600_000));
}

/** 그 날짜가 속한 보고 기간의 시작일 (주간=월요일, 월간=1일) */
export function periodStartOf(period: WorkReportPeriodKey, ymd: string): string {
  const d = fromYmd(ymd);
  if (period === 'MONTHLY') return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
  const dow = (d.getUTCDay() + 6) % 7; // 월=0 … 일=6
  return toYmd(new Date(d.getTime() - dow * 86_400_000));
}

/** 직전 기간의 시작일 */
export function previousPeriodStart(period: WorkReportPeriodKey, start: string): string {
  const d = fromYmd(start);
  if (period === 'WEEKLY') return toYmd(new Date(d.getTime() - 7 * 86_400_000));
  return toYmd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)));
}

/** 기간의 마지막 날 */
export function periodEnd(period: WorkReportPeriodKey, start: string): string {
  const d = fromYmd(start);
  if (period === 'WEEKLY') return toYmd(new Date(d.getTime() + 6 * 86_400_000));
  return toYmd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

/** "2026년 12월 3주차 (12/14~12/20)" · "2026년 12월" */
export function periodLabel(period: WorkReportPeriodKey, start: string): string {
  const d = fromYmd(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  if (period === 'MONTHLY') return `${y}년 ${m}월`;
  const end = fromYmd(periodEnd(period, start));
  // 주차: 그 주의 목요일이 속한 달 기준
  const thu = new Date(d.getTime() + 3 * 86_400_000);
  const firstDay = new Date(Date.UTC(thu.getUTCFullYear(), thu.getUTCMonth(), 1));
  const firstThuOffset = (4 - firstDay.getUTCDay() + 7) % 7;
  const week = Math.floor((thu.getUTCDate() - 1 - firstThuOffset) / 7) + 1;
  return `${thu.getUTCFullYear()}년 ${thu.getUTCMonth() + 1}월 ${week}주차 (${m}/${d.getUTCDate()}~${end.getUTCMonth() + 1}/${end.getUTCDate()})`;
}

export interface MetricInput {
  value?: number | null;
  prevValue?: number | null;
  /** 직접 입력한 변화율(%) */
  changePct?: number | null;
  direction?: MetricDirection | null;
}

export interface MetricChange {
  /** 변화율(%) 소수 1자리, 계산 불가면 null */
  pct: number | null;
  /** 값 둘 다 있으면 자동 계산, 아니면 직접 입력 */
  source: 'auto' | 'manual' | null;
  outcome: ChangeOutcome;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 지난 기간 대비 변화율과 좋아짐/나빠짐 판정 */
export function computeChange(m: MetricInput): MetricChange {
  const value = num(m.value);
  const prev = num(m.prevValue);
  let pct: number | null = null;
  let source: MetricChange['source'] = null;
  if (value !== null && prev !== null && prev !== 0) {
    pct = Math.round(((value - prev) / Math.abs(prev)) * 1000) / 10;
    source = 'auto';
  } else if (value !== null && prev !== null && prev === 0 && value === 0) {
    pct = 0;
    source = 'auto';
  } else {
    const manual = num(m.changePct);
    if (manual !== null) {
      pct = Math.round(manual * 10) / 10;
      source = 'manual';
    }
  }
  if (pct === null) return { pct: null, source: null, outcome: 'none' };
  if (pct === 0) return { pct: 0, source, outcome: 'same' };
  const up = pct > 0;
  const good = (m.direction ?? 'HIGHER') === 'LOWER' ? !up : up;
  return { pct, source, outcome: good ? 'improved' : 'worse' };
}

/** "+12.5%" · "-3%" */
export function formatPct(pct: number | null): string {
  if (pct === null) return '—';
  const s = Number.isInteger(pct) ? String(Math.abs(pct)) : Math.abs(pct).toFixed(1);
  return `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${s}%`;
}

/** 같은 업무 판정용 이름 정규화 (공백·대소문자 무시) */
export function normalizeTaskTitle(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

export interface ReportLink {
  label: string;
  url: string;
}

export function isSafeLinkUrl(url: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(url.trim());
}
