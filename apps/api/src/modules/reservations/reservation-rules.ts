/**
 * 회의실·장비 예약 규칙 (순수 함수 — DB 의존 없음).
 * 모든 날짜·시각 판단은 한국 시간(KST, UTC+9, 서머타임 없음) 기준이다.
 */
import { Prisma } from '@prisma/client';

export const KST_OFFSET_MS = 9 * 3600_000;
export const DAY_MS = 86_400_000;
/** 반복 예약 최대 회차 */
export const MAX_SERIES_COUNT = 200;
/** 반복 예약 종료일은 첫 회차부터 최대 1년 */
export const MAX_SERIES_SPAN_DAYS = 366;

export interface BookingRules {
  minDurationMin: number;
  maxDurationMin: number;
  /** 한국 시간 자정 기준 분 */
  openMinute: number;
  closeMinute: number;
  maxAdvanceDays: number;
}

export type Frequency = 'DAILY' | 'WEEKLY';
export interface RecurrenceRule {
  frequency: Frequency;
  interval: number;
  /** 한국 날짜 YYYY-MM-DD (포함) */
  untilDate?: string | null;
  count?: number | null;
}

/** 한국 날짜 일련번호 (1970-01-01 KST = 0) */
export const kstDayIndex = (d: Date) => Math.floor((d.getTime() + KST_OFFSET_MS) / DAY_MS);
/** 한국 날짜 YYYY-MM-DD */
export const kstDateKey = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
/** 한국 시간 자정(그날 00:00 KST)의 UTC 시각 */
export const kstMidnight = (d: Date) => new Date(kstDayIndex(d) * DAY_MS - KST_OFFSET_MS);
/** 한국 시간 기준 하루 중 분 */
export const kstMinuteOfDay = (d: Date) => Math.floor((d.getTime() - kstMidnight(d).getTime()) / 60_000);

const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 예: 12월 20일(일) 10:00~11:00 */
export function fmtKstRange(start: Date, end: Date): string {
  const s = new Date(start.getTime() + KST_OFFSET_MS);
  const sameDay = kstDayIndex(start) === kstDayIndex(new Date(end.getTime() - 1));
  const endPart = sameDay
    ? hhmm(kstMinuteOfDay(end) || (end.getTime() > start.getTime() ? 1440 : 0))
    : `${new Date(end.getTime() + KST_OFFSET_MS).getUTCMonth() + 1}월 ${new Date(end.getTime() + KST_OFFSET_MS).getUTCDate()}일 ${hhmm(kstMinuteOfDay(end))}`;
  return `${s.getUTCMonth() + 1}월 ${s.getUTCDate()}일(${WEEKDAYS[s.getUTCDay()]}) ${hhmm(kstMinuteOfDay(start))}~${endPart}`;
}

export function fmtDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h ? `${h}시간` : '', m ? `${m}분` : ''].filter(Boolean).join(' ') || '0분';
}

/** 자원 규칙 자체가 올바른지 (관리 화면 입력 검증) */
export function rulesError(r: BookingRules): string | null {
  if (r.minDurationMin < 5 || r.maxDurationMin < r.minDurationMin) return '최소·최대 사용 시간을 확인하세요. (최소 5분, 최대 ≥ 최소)';
  if (r.openMinute < 0 || r.closeMinute > 1440 || r.closeMinute <= r.openMinute) return '예약 가능 시간대를 확인하세요. (시작 < 종료)';
  if (r.closeMinute - r.openMinute < r.minDurationMin) return '예약 가능 시간대가 최소 사용 시간보다 짧습니다.';
  if (r.maxAdvanceDays < 0 || r.maxAdvanceDays > 366) return '사전 예약 가능 일수는 0~366일입니다.';
  return null;
}

/**
 * 예약 한 건이 자원 규칙에 맞는지 검사. 위반이면 한국어 사유, 통과면 null.
 * - 지난 시간 불가, 최소·최대 사용 시간, 예약 가능 시간대(같은 한국 날짜 안), 사전 예약 가능 일수
 */
export function ruleViolation(r: BookingRules, start: Date, end: Date, now: Date, opts: { skipPast?: boolean; skipAdvance?: boolean } = {}): string | null {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '일시 형식이 올바르지 않습니다.';
  if (end <= start) return '종료 시각은 시작 시각 이후여야 합니다.';
  if (!opts.skipPast && start < now) return '이미 지난 시간은 예약할 수 없습니다.';
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000);
  if (minutes < r.minDurationMin) return `최소 ${fmtDuration(r.minDurationMin)} 이상 예약해야 합니다.`;
  if (minutes > r.maxDurationMin) return `최대 ${fmtDuration(r.maxDurationMin)}까지 예약할 수 있습니다.`;
  const startMin = kstMinuteOfDay(start);
  const endFromMidnight = Math.round((end.getTime() - kstMidnight(start).getTime()) / 60_000);
  if (startMin < r.openMinute || endFromMidnight > r.closeMinute) {
    return `예약 가능 시간(${hhmm(r.openMinute)}~${hhmm(r.closeMinute)}) 안에서만 예약할 수 있습니다.`;
  }
  if (!opts.skipAdvance && kstDayIndex(start) - kstDayIndex(now) > r.maxAdvanceDays) {
    return `오늘부터 ${r.maxAdvanceDays}일 이내만 예약할 수 있습니다.`;
  }
  return null;
}

/** 예약 가능 기간의 끝 (오늘 + maxAdvanceDays 일의 한국 시간 자정 직전) */
export function horizonEnd(r: Pick<BookingRules, 'maxAdvanceDays'>, now: Date): Date {
  return new Date((kstDayIndex(now) + r.maxAdvanceDays + 1) * DAY_MS - KST_OFFSET_MS);
}

export function recurrenceError(first: Date, rule: RecurrenceRule): string | null {
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 30) return '반복 간격은 1~30 입니다.';
  if (!rule.untilDate && !rule.count) return '반복 예약은 종료일 또는 횟수를 정해야 합니다.';
  if (rule.count != null && (rule.count < 1 || rule.count > MAX_SERIES_COUNT)) return `반복 횟수는 1~${MAX_SERIES_COUNT}회입니다.`;
  if (rule.untilDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.untilDate)) return '종료일 형식이 올바르지 않습니다.';
    const until = Math.floor(new Date(`${rule.untilDate}T00:00:00Z`).getTime() / DAY_MS);
    if (until < kstDayIndex(first)) return '종료일은 첫 예약 날짜 이후여야 합니다.';
    if (until - kstDayIndex(first) > MAX_SERIES_SPAN_DAYS) return '반복 예약은 최대 1년까지 만들 수 있습니다.';
  }
  return null;
}

export interface Occurrence { index: number; start: Date; end: Date }

/**
 * 반복 회차 계산: index fromIndex 부터, 시작 시각이 horizon 이하이고 종료일·횟수 안인 회차.
 * 한국 시간은 서머타임이 없으므로 하루 = 24시간으로 더해도 시각이 유지된다.
 */
export function expandSeries(first: { start: Date; end: Date }, rule: RecurrenceRule, horizon: Date, fromIndex = 0, max = MAX_SERIES_COUNT + 200): Occurrence[] {
  const step = (rule.frequency === 'DAILY' ? 1 : 7) * Math.max(1, rule.interval) * DAY_MS;
  const duration = first.end.getTime() - first.start.getTime();
  const untilIdx = rule.untilDate ? Math.floor(new Date(`${rule.untilDate}T00:00:00Z`).getTime() / DAY_MS) : null;
  const out: Occurrence[] = [];
  for (let i = fromIndex; out.length < max; i++) {
    if (rule.count != null && i >= rule.count) break;
    const start = new Date(first.start.getTime() + i * step);
    if (untilIdx != null && kstDayIndex(start) > untilIdx) break;
    if (start > horizon) break;
    out.push({ index: i, start, end: new Date(start.getTime() + duration) });
  }
  return out;
}

/** 더 만들 회차가 남았는지 (다음 index 기준) */
export function seriesHasMore(first: Date, rule: RecurrenceRule, nextIndex: number): boolean {
  if (rule.count != null && nextIndex >= rule.count) return false;
  if (rule.untilDate) {
    const step = (rule.frequency === 'DAILY' ? 1 : 7) * Math.max(1, rule.interval) * DAY_MS;
    const untilIdx = Math.floor(new Date(`${rule.untilDate}T00:00:00Z`).getTime() / DAY_MS);
    return kstDayIndex(new Date(first.getTime() + nextIndex * step)) <= untilIdx;
  }
  return true;
}

/** [s1,e1) 와 [s2,e2) 가 겹치는지 (끝 = 시작은 겹치지 않음) */
export const overlaps = (s1: Date, e1: Date, s2: Date, e2: Date) => s1 < e2 && s2 < e1;

/** Postgres 배제 제약(bookings_no_overlap) 위반 여부 */
export function isOverlapViolation(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { message?: unknown; code?: unknown; meta?: Record<string, unknown> };
  const text = `${String(err.message ?? '')} ${JSON.stringify(err.meta ?? {})}`;
  if (text.includes('bookings_no_overlap') || text.includes('23P01') || text.includes('exclusion constraint')) return true;
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2004' && text.includes('exclusion');
}
