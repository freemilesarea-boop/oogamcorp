import ICAL from 'ical.js';

/**
 * 반복 일정 계산 (RRULE, RFC 5545).
 * 저장은 UTC 이지만 "매주 월요일 오전 9시" 같은 규칙은 한국 시간 기준이어야 하므로
 * 한국 시간(UTC+9, 서머타임 없음) 벽시계로 바꿔 계산한 뒤 다시 UTC 로 돌린다.
 * 종일 일정은 날짜만 사용한다 (UTC 00:00 = 그 날짜).
 */
export const KST_OFFSET_MS = 9 * 3600_000;
const MAX_ITERATIONS = 5000;

export interface Occurrence {
  start: Date;
  end: Date;
}

export interface SeriesLike {
  recurrence: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  exdates?: Date[] | null;
}

function cleanRule(rule: string): string {
  return rule.trim().replace(/^RRULE:/i, '');
}

/** 저장 형식 검증: 해석 가능한 RRULE 인지 */
export function isValidRule(rule: string): boolean {
  try {
    const r = ICAL.Recur.fromString(cleanRule(rule));
    return !!r.freq;
  } catch {
    return false;
  }
}

function startTime(start: Date, allDay: boolean) {
  if (allDay) {
    return ICAL.Time.fromData({ year: start.getUTCFullYear(), month: start.getUTCMonth() + 1, day: start.getUTCDate(), isDate: true });
  }
  const l = new Date(start.getTime() + KST_OFFSET_MS);
  return ICAL.Time.fromData({
    year: l.getUTCFullYear(), month: l.getUTCMonth() + 1, day: l.getUTCDate(), hour: l.getUTCHours(), minute: l.getUTCMinutes(), second: l.getUTCSeconds(),
  });
}

function toUtc(t: InstanceType<typeof ICAL.Time>, allDay: boolean): Date {
  const ms = Date.UTC(t.year, t.month - 1, t.day, allDay ? 0 : t.hour, allDay ? 0 : t.minute, allDay ? 0 : t.second);
  return new Date(allDay ? ms : ms - KST_OFFSET_MS);
}

/**
 * [from, to) 와 겹치는 회차. 빠진 회차(exdates)는 제외한다.
 * 반복이 아니면 일정 자체가 겹칠 때 한 건.
 */
export function expand(ev: SeriesLike, from: Date, to: Date, max = 1000): Occurrence[] {
  const dur = ev.endAt.getTime() - ev.startAt.getTime();
  if (!ev.recurrence) return ev.startAt < to && ev.endAt >= from ? [{ start: ev.startAt, end: ev.endAt }] : [];
  let recur: InstanceType<typeof ICAL.Recur>;
  try {
    recur = ICAL.Recur.fromString(cleanRule(ev.recurrence));
  } catch {
    return ev.startAt < to && ev.endAt >= from ? [{ start: ev.startAt, end: ev.endAt }] : [];
  }
  const skip = new Set((ev.exdates ?? []).map((d) => d.getTime()));
  const it = recur.iterator(startTime(ev.startAt, ev.allDay));
  const out: Occurrence[] = [];
  let next: InstanceType<typeof ICAL.Time> | null;
  let n = 0;
  while ((next = it.next()) && n < MAX_ITERATIONS && out.length < max) {
    n += 1;
    const s = toUtc(next, ev.allDay);
    if (s >= to) break;
    const e = new Date(s.getTime() + dur);
    if (e < from || skip.has(s.getTime())) continue;
    out.push({ start: s, end: e });
  }
  return out;
}

/** 이 시각이 실제 회차인지 (수정·삭제 요청 검증용) */
export function isOccurrence(ev: SeriesLike, at: Date): boolean {
  return expand(ev, at, new Date(at.getTime() + 1), 1).some((o) => o.start.getTime() === at.getTime());
}

/**
 * 규칙을 '이 시각 전까지'로 끊는다 (이후 일정 수정·삭제).
 * UNTIL 은 시작 시각과 같은 형식(한국 시간 벽시계 / 날짜)으로 쓰고, COUNT 는 없앤다.
 */
export function truncateRule(rule: string, before: Date, allDay: boolean): string {
  const parts = cleanRule(rule).split(';').filter((p) => p && !/^(UNTIL|COUNT)=/i.test(p));
  const last = new Date(before.getTime() - (allDay ? 86_400_000 : 1000));
  const pad = (x: number) => String(x).padStart(2, '0');
  let until: string;
  if (allDay) {
    until = `${last.getUTCFullYear()}${pad(last.getUTCMonth() + 1)}${pad(last.getUTCDate())}`;
  } else {
    const l = new Date(last.getTime() + KST_OFFSET_MS);
    until = `${l.getUTCFullYear()}${pad(l.getUTCMonth() + 1)}${pad(l.getUTCDate())}T${pad(l.getUTCHours())}${pad(l.getUTCMinutes())}${pad(l.getUTCSeconds())}`;
  }
  return [...parts, `UNTIL=${until}`].join(';');
}

/** 규칙에서 COUNT 를 뺀다 (이후 일정을 새 반복으로 나눌 때 남은 횟수를 정확히 알 수 없으므로) */
export function withoutCount(rule: string): string {
  return cleanRule(rule).split(';').filter((p) => p && !/^COUNT=/i.test(p)).join(';');
}

/** 내보내기(iCal)용: 한국 시간 벽시계 UNTIL 을 UTC(…Z) 로 바꾼다. DTSTART 를 UTC 로 쓰기 때문 */
export function ruleForExport(rule: string, allDay: boolean): string {
  return cleanRule(rule)
    .split(';')
    .map((p) => {
      const m = /^UNTIL=(\d{8})T(\d{6})$/i.exec(p);
      if (!m || allDay) return p;
      const [y, mo, d] = [m[1].slice(0, 4), m[1].slice(4, 6), m[1].slice(6, 8)].map(Number);
      const [h, mi, s] = [m[2].slice(0, 2), m[2].slice(2, 4), m[2].slice(4, 6)].map(Number);
      const u = new Date(Date.UTC(y, mo - 1, d, h, mi, s) - KST_OFFSET_MS);
      return `UNTIL=${u.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`;
    })
    .join(';');
}
