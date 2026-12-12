import { compareRange, kstTodayYmd, presetRange, rangeLabel, type CompareMode, type DateRange, type ReportPreset } from '@oogam/shared';

/** 경영 리포트 화면 조건 */
export interface ReportFilter {
  preset: ReportPreset;
  /** 사용자 지정 기간 (preset=custom 일 때만 사용) */
  from: string;
  to: string;
  compare: CompareMode;
  businessUnitId: string;
}

/** 화면 조건 → 실제 기간(프리셋은 한국 날짜 기준으로 계산). 사용자 지정 기간이 잘못되면 null */
export function filterRange(f: ReportFilter, today: string = kstTodayYmd()): DateRange | null {
  if (f.preset !== 'custom') return presetRange(f.preset, today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !/^\d{4}-\d{2}-\d{2}$/.test(f.to) || f.from > f.to) return null;
  return { from: f.from, to: f.to };
}

/** API 조회 매개변수 (화면과 엑셀 다운로드가 같은 값을 쓴다) */
export function reportParams(f: ReportFilter, today?: string): Record<string, string> | null {
  const r = filterRange(f, today);
  if (!r) return null;
  return { from: r.from, to: r.to, compare: f.compare, ...(f.businessUnitId ? { businessUnitId: f.businessUnitId } : {}) };
}

/** 비교 기간 설명 (예: '전년 동기 2025년 1분기') */
export function compareLabel(f: ReportFilter, today?: string): string | null {
  const r = filterRange(f, today);
  if (!r) return null;
  const c = compareRange(r, f.compare);
  return c ? rangeLabel(c) : null;
}

/** URL(?from&to 또는 ?preset) → 초기 조건. 알림 링크(지난달 요약)에서 들어올 때 사용 */
export function filterFromSearch(sp: { get(key: string): string | null }): ReportFilter {
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const preset = sp.get('preset') as ReportPreset | null;
  const compare = (sp.get('compare') as CompareMode | null) ?? 'previous';
  const base = { compare: ['previous', 'last_year', 'none'].includes(compare) ? compare : 'previous', businessUnitId: sp.get('businessUnitId') ?? '' } as const;
  if (from && to) return { preset: 'custom', from, to, ...base };
  return { preset: preset ?? 'this_month', from: '', to: '', ...base };
}

/** 증감률 표시: +12.5% / -3% / '-' */
export function formatChange(v: number | null | undefined): string {
  if (v == null) return '-';
  return `${v > 0 ? '+' : ''}${v}%`;
}
