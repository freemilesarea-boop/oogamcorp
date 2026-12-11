/** 반복 업무 규칙 계산 (날짜는 'YYYY-MM-DD' 문자열, UTC 자정 기준으로 다룬다) */

export type RecurrenceFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  /** 반복 간격 (일/주/개월), 기본 1 */
  interval?: number;
  /** WEEKLY: 반복 요일 (0=일 … 6=토) */
  weekdays?: number[];
  /** MONTHLY: 매월 N일 (말일보다 크면 말일) */
  monthDay?: number;
  /** 종료일 (포함). 다음 회차 기준일이 이 날짜를 넘으면 더 만들지 않는다. */
  until?: string | null;
}

const DAY = 86_400_000;

export const toYmd = (d: Date) => d.toISOString().slice(0, 10);
export const fromYmd = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDaysYmd = (s: string, n: number) => toYmd(new Date(fromYmd(s).getTime() + n * DAY));
export const diffDays = (a: string, b: string) => Math.round((fromYmd(a).getTime() - fromYmd(b).getTime()) / DAY);

/** 한국 시간 기준 오늘 */
export function kstToday(now = new Date()): string {
  return toYmd(new Date(now.getTime() + 9 * 3_600_000));
}

/** 규칙 정규화·검증. 잘못된 규칙이면 오류 메시지를 반환한다. */
export function normalizeRule(rule: RecurrenceRule): RecurrenceRule | string {
  const interval = Math.trunc(rule.interval ?? 1);
  if (!(interval >= 1 && interval <= 365)) return '반복 간격은 1~365 사이여야 합니다.';
  const out: RecurrenceRule = { freq: rule.freq, interval };
  if (rule.freq === 'WEEKLY') {
    const days = [...new Set((rule.weekdays ?? []).map((x) => Math.trunc(x)))].filter((x) => x >= 0 && x <= 6).sort((a, b) => a - b);
    if (!days.length) return '매주 반복은 요일을 하나 이상 선택해야 합니다.';
    out.weekdays = days;
  } else if (rule.freq === 'MONTHLY') {
    const md = Math.trunc(rule.monthDay ?? 0);
    if (!(md >= 1 && md <= 31)) return '매월 반복일은 1~31 사이여야 합니다.';
    out.monthDay = md;
  } else if (rule.freq !== 'DAILY') {
    return '알 수 없는 반복 주기입니다.';
  }
  if (rule.until) out.until = rule.until.slice(0, 10);
  return out;
}

/** anchor 다음 회차의 기준일. 종료일을 넘으면 null. */
export function nextOccurrence(rule: RecurrenceRule, anchor: string): string | null {
  const interval = Math.max(1, rule.interval ?? 1);
  let next: string;
  if (rule.freq === 'DAILY') {
    next = addDaysYmd(anchor, interval);
  } else if (rule.freq === 'WEEKLY') {
    const days = rule.weekdays?.length ? rule.weekdays : [fromYmd(anchor).getUTCDay()];
    const dow = fromYmd(anchor).getUTCDay();
    const later = days.find((x) => x > dow);
    if (later !== undefined) {
      next = addDaysYmd(anchor, later - dow);
    } else {
      // 이번 주(일요일 시작)에 남은 요일이 없으면 interval 주 뒤 첫 요일
      const weekStart = addDaysYmd(anchor, -dow);
      next = addDaysYmd(weekStart, 7 * interval + days[0]);
    }
  } else {
    const a = fromYmd(anchor);
    const md = rule.monthDay ?? a.getUTCDate();
    // 같은 달의 N일이 아직 안 지났으면 이번 달, 아니면 interval 개월 뒤
    let y = a.getUTCFullYear();
    let m = a.getUTCMonth();
    const clamp = (yy: number, mm: number) => Math.min(md, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate());
    if (clamp(y, m) <= a.getUTCDate()) {
      m += interval;
      y += Math.floor(m / 12);
      m %= 12;
    }
    next = toYmd(new Date(Date.UTC(y, m, clamp(y, m))));
  }
  if (rule.until && next > rule.until) return null;
  return next;
}

/** 사람이 읽는 규칙 설명 */
export function describeRule(rule: RecurrenceRule): string {
  const n = rule.interval ?? 1;
  const names = ['일', '월', '화', '수', '목', '금', '토'];
  let s: string;
  if (rule.freq === 'DAILY') s = n === 1 ? '매일' : `${n}일마다`;
  else if (rule.freq === 'WEEKLY') s = `${n === 1 ? '매주' : `${n}주마다`} ${(rule.weekdays ?? []).map((x) => names[x]).join('·')}요일`;
  else s = `${n === 1 ? '매월' : `${n}개월마다`} ${rule.monthDay}일`;
  return rule.until ? `${s} (${rule.until}까지)` : s;
}
