/**
 * 경영 리포트 기간 계산 (웹 프리셋 · API 비교 기간 공용).
 * 모든 날짜는 한국 날짜 기준 'YYYY-MM-DD' 문자열이며 기간은 시작·종료일을 모두 포함한다.
 */

export const REPORT_PRESETS = ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year', 'custom'] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

export const REPORT_PRESET_LABELS: Record<ReportPreset, string> = {
  this_month: '이번 달',
  last_month: '지난 달',
  this_quarter: '이번 분기',
  last_quarter: '지난 분기',
  this_year: '올해',
  last_year: '작년',
  custom: '사용자 지정',
};

export const COMPARE_MODES = ['previous', 'last_year', 'none'] as const;
export type CompareMode = (typeof COMPARE_MODES)[number];

export const COMPARE_MODE_LABELS: Record<CompareMode, string> = {
  previous: '직전 기간 대비',
  last_year: '전년 동기 대비',
  none: '비교 안 함',
};

export interface DateRange {
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 86_400_000;

/** 'YYYY-MM-DD' → UTC 자정 Date */
export function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatYmd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 해당 월의 마지막 날 (month: 1~12) */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 한국 시간 기준 오늘 'YYYY-MM-DD' */
export function kstTodayYmd(now: Date = new Date()): string {
  return formatYmd(new Date(now.getTime() + 9 * 3600_000));
}

function monthRange(year: number, month: number, months = 1): DateRange {
  const endMonthIndex = month - 1 + months - 1; // 0 기반
  const ey = year + Math.floor(endMonthIndex / 12);
  const em = (endMonthIndex % 12) + 1;
  return { from: `${year}-${pad(month)}-01`, to: `${ey}-${pad(em)}-${pad(lastDayOfMonth(ey, em))}` };
}

/** (year, month) 에 delta 개월을 더한다 */
export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/** 프리셋 → 기간. custom 은 호출자가 직접 지정하므로 이번 달을 돌려준다 */
export function presetRange(preset: ReportPreset, today: string): DateRange {
  const t = parseYmd(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + 1;
  const q = Math.floor((m - 1) / 3); // 0~3
  switch (preset) {
    case 'last_month': {
      const p = addMonths(y, m, -1);
      return monthRange(p.year, p.month);
    }
    case 'this_quarter':
      return monthRange(y, q * 3 + 1, 3);
    case 'last_quarter': {
      const p = addMonths(y, q * 3 + 1, -3);
      return monthRange(p.year, p.month, 3);
    }
    case 'this_year':
      return monthRange(y, 1, 12);
    case 'last_year':
      return monthRange(y - 1, 1, 12);
    case 'this_month':
    case 'custom':
    default:
      return monthRange(y, m);
  }
}

/** 기간이 '1일 ~ 말일'로 꽉 찬 달들이면 개월 수, 아니면 null */
export function wholeMonths(r: DateRange): number | null {
  const f = parseYmd(r.from);
  const t = parseYmd(r.to);
  if (f.getUTCDate() !== 1) return null;
  if (t.getUTCDate() !== lastDayOfMonth(t.getUTCFullYear(), t.getUTCMonth() + 1)) return null;
  const n = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + (t.getUTCMonth() - f.getUTCMonth()) + 1;
  return n > 0 ? n : null;
}

/** 같은 날짜의 1년 전 (2월 29일 → 2월 28일) */
function minusYear(s: string): string {
  const d = parseYmd(s);
  const y = d.getUTCFullYear() - 1;
  const m = d.getUTCMonth() + 1;
  return `${y}-${pad(m)}-${pad(Math.min(d.getUTCDate(), lastDayOfMonth(y, m)))}`;
}

/**
 * 비교 기간.
 * - previous: 꽉 찬 달이면 같은 개월 수만큼 앞의 달들(3월 → 2월, 2분기 → 1분기), 아니면 같은 일수만큼 바로 앞
 * - last_year: 1년 전 같은 기간 (꽉 찬 달이면 말일을 그 해의 말일로 맞춤)
 */
export function compareRange(r: DateRange, mode: CompareMode): DateRange | null {
  if (mode === 'none') return null;
  const months = wholeMonths(r);
  const f = parseYmd(r.from);
  if (mode === 'last_year') {
    if (months) return monthRange(f.getUTCFullYear() - 1, f.getUTCMonth() + 1, months);
    return { from: minusYear(r.from), to: minusYear(r.to) };
  }
  if (months) {
    const p = addMonths(f.getUTCFullYear(), f.getUTCMonth() + 1, -months);
    return monthRange(p.year, p.month, months);
  }
  const days = Math.round((parseYmd(r.to).getTime() - f.getTime()) / DAY) + 1;
  return { from: formatYmd(new Date(f.getTime() - days * DAY)), to: formatYmd(new Date(f.getTime() - DAY)) };
}

/** 기간에 걸친 달 목록 'YYYY-MM' (오름차순) */
export function monthsInRange(r: DateRange): string[] {
  const f = parseYmd(r.from);
  const t = parseYmd(r.to);
  const out: string[] = [];
  let y = f.getUTCFullYear();
  let m = f.getUTCMonth() + 1;
  const endIdx = t.getUTCFullYear() * 12 + t.getUTCMonth();
  while (y * 12 + (m - 1) <= endIdx && out.length < 240) {
    out.push(`${y}-${pad(m)}`);
    ({ year: y, month: m } = addMonths(y, m, 1));
  }
  return out;
}

/** 두 기간이 겹치는 일수 (포함 기준). 겹치지 않으면 0 */
export function overlapDays(a: DateRange, b: DateRange): number {
  const from = Math.max(parseYmd(a.from).getTime(), parseYmd(b.from).getTime());
  const to = Math.min(parseYmd(a.to).getTime(), parseYmd(b.to).getTime());
  return to < from ? 0 : Math.round((to - from) / DAY) + 1;
}

export function rangeDays(r: DateRange): number {
  return Math.round((parseYmd(r.to).getTime() - parseYmd(r.from).getTime()) / DAY) + 1;
}

/** 기간 표시 문자열: '2026년 3월', '2026년 1분기', '2026년', 그 외 'YYYY-MM-DD ~ YYYY-MM-DD' */
export function rangeLabel(r: DateRange): string {
  const months = wholeMonths(r);
  const f = parseYmd(r.from);
  const y = f.getUTCFullYear();
  const m = f.getUTCMonth() + 1;
  if (months === 1) return `${y}년 ${m}월`;
  if (months === 3 && (m - 1) % 3 === 0) return `${y}년 ${(m - 1) / 3 + 1}분기`;
  if (months === 12 && m === 1) return `${y}년`;
  return `${r.from} ~ ${r.to}`;
}
