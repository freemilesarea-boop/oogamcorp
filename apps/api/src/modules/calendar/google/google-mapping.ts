import { safeRrule } from '../ics';
import { isValidRule, KST_OFFSET_MS, ruleForExport } from '../recurrence';

/**
 * 오감 일정 ↔ 구글 캘린더 이벤트 변환 (순수 함수).
 * - 시간 일정: 저장은 UTC, 구글에는 Asia/Seoul 시간대로 보낸다
 * - 종일 일정: 오감은 시작일 00:00Z ~ 마지막 날 23:59:59.999Z, 구글은 종료일 '다음 날'(배타적)
 * - 반복: RRULE 의 UNTIL 은 오감에선 한국 벽시계, 구글(시간대가 있는 시작)에선 UTC(…Z)
 */

export const TZ = 'Asia/Seoul';
const DAY = 86_400_000;

export interface OogamEventLike {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  isPrivate: boolean;
  kind?: string;
  recurrence?: string | null;
  exdates?: Date[] | null;
}

export interface GoogleDateTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  updated?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleDateTime;
  end?: GoogleDateTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleDateTime;
  visibility?: string;
  extendedProperties?: { private?: Record<string, string> };
}

export interface MappedFields {
  title: string;
  description: string | null;
  location: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  recurrence: string | null;
  exdates: Date[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const compact = (s: string) => s.replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** 한국 시간 벽시계 'YYYYMMDDTHHMMSS' */
function kstWall(d: Date): string {
  return compact(new Date(d.getTime() + KST_OFFSET_MS).toISOString()).replace(/Z$/, '');
}

export function toGoogle(e: OogamEventLike, viewUrl?: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: (e.title || '(제목 없음)').slice(0, 1000),
    description: e.description ? e.description.slice(0, 8000) : '',
    location: e.location ?? '',
    visibility: e.isPrivate ? 'private' : 'default',
    transparency: 'opaque',
    extendedProperties: { private: { oogamEventId: e.id } },
    reminders: { useDefault: true },
  };
  if (e.allDay) {
    body.start = { date: ymd(e.startAt) };
    body.end = { date: ymd(new Date(Date.UTC(e.endAt.getUTCFullYear(), e.endAt.getUTCMonth(), e.endAt.getUTCDate()) + DAY)) };
  } else {
    body.start = { dateTime: e.startAt.toISOString(), timeZone: TZ };
    body.end = { dateTime: e.endAt.toISOString(), timeZone: TZ };
  }
  const rr = safeRrule(e.recurrence ? ruleForExport(e.recurrence, e.allDay) : null);
  if (rr) {
    const lines = [`RRULE:${rr}`];
    const ex = (e.exdates ?? []).slice(0, 300);
    if (ex.length) {
      lines.push(e.allDay ? `EXDATE;VALUE=DATE:${ex.map((x) => ymd(x).replace(/-/g, '')).join(',')}` : `EXDATE;TZID=${TZ}:${ex.map(kstWall).join(',')}`);
    }
    body.recurrence = lines;
  } else {
    body.recurrence = [];
  }
  if (viewUrl && /^https:\/\//.test(viewUrl)) body.source = { title: '오감 워크스페이스', url: viewUrl };
  return body;
}

/** 구글 날짜/시각 → 오감 저장 형식 */
export function parseGoogleTime(t: GoogleDateTime | undefined, edge: 'start' | 'end'): { at: Date; allDay: boolean } | null {
  if (!t) return null;
  if (t.date && /^\d{4}-\d{2}-\d{2}$/.test(t.date)) {
    const d = new Date(`${t.date}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) return null;
    // 구글 종료일은 배타적 → 오감은 전날 23:59:59.999Z
    return { at: edge === 'end' ? new Date(d.getTime() - 1) : d, allDay: true };
  }
  if (t.dateTime) {
    const d = new Date(t.dateTime);
    return Number.isNaN(d.getTime()) ? null : { at: d, allDay: false };
  }
  return null;
}

/** 구글 RRULE → 오감 저장 형식 (UNTIL=…Z 를 한국 벽시계로) */
export function ruleFromGoogle(rule: string, allDay: boolean): string | null {
  const parts = rule.trim().replace(/^RRULE:/i, '').split(';').filter(Boolean).map((p) => {
    const m = /^UNTIL=(\d{8})T(\d{6})Z$/i.exec(p);
    if (!m) return p.toUpperCase();
    if (allDay) return `UNTIL=${m[1]}`;
    const iso = `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}T${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4, 6)}Z`;
    return `UNTIL=${kstWall(new Date(iso))}`;
  });
  const out = parts.join(';');
  return out.length <= 500 && isValidRule(out) && safeRrule(out) ? out : null;
}

/** EXDATE 줄 → 회차 원래 시작 시각들 (UTC Date) */
export function exdatesFromGoogle(line: string): Date[] {
  const m = /^EXDATE(;[^:]*)?:(.+)$/i.exec(line.trim());
  if (!m) return [];
  const params = (m[1] ?? '').toUpperCase();
  const utcZone = !/TZID=/.test(params) || /TZID=(UTC|ETC\/UTC|GMT)/.test(params);
  const out: Date[] = [];
  for (const v of m[2].split(',')) {
    const s = v.trim();
    let d: Date | null = null;
    let mm: RegExpExecArray | null;
    if ((mm = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) d = new Date(Date.UTC(+mm[1], +mm[2] - 1, +mm[3]));
    else if ((mm = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(s))) {
      const ms = Date.UTC(+mm[1], +mm[2] - 1, +mm[3], +mm[4], +mm[5], +mm[6]);
      // 시간대가 명시된 벽시계는 한국 시간으로 본다 (오감 일정은 한국 시간 기준)
      d = new Date(mm[7] || utcZone ? ms : ms - KST_OFFSET_MS);
    }
    if (d && !Number.isNaN(d.getTime())) out.push(d);
  }
  return out;
}

export function fromGoogle(g: GoogleEvent): MappedFields | null {
  const s = parseGoogleTime(g.start, 'start');
  const e = parseGoogleTime(g.end, 'end');
  if (!s || !e || s.allDay !== e.allDay) return null;
  const endAt = e.at < s.at ? (s.allDay ? new Date(s.at.getTime() + DAY - 1) : s.at) : e.at;
  let recurrence: string | null = null;
  const exdates: Date[] = [];
  for (const line of g.recurrence ?? []) {
    if (/^RRULE:/i.test(line)) recurrence = ruleFromGoogle(line, s.allDay);
    else if (/^EXDATE/i.test(line)) exdates.push(...exdatesFromGoogle(line));
  }
  return {
    title: (g.summary?.trim() || '(제목 없음)').slice(0, 200),
    description: g.description ? g.description.slice(0, 5000) : null,
    location: g.location ? g.location.slice(0, 300) : null,
    startAt: s.at,
    endAt,
    allDay: s.allDay,
    recurrence,
    exdates: recurrence ? exdates.slice(0, 300) : [],
  };
}

/** 저장 필드가 실제로 달라졌는지 */
export function sameFields(a: MappedFields, b: MappedFields): boolean {
  const ex = (x: Date[]) => x.map((d) => d.getTime()).sort().join(',');
  return a.title === b.title && (a.description ?? '') === (b.description ?? '') && (a.location ?? '') === (b.location ?? '')
    && a.startAt.getTime() === b.startAt.getTime() && a.endAt.getTime() === b.endAt.getTime() && a.allDay === b.allDay
    && (a.recurrence ?? '') === (b.recurrence ?? '') && ex(a.exdates) === ex(b.exdates);
}
