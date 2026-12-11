import ICAL from 'ical.js';
import { ruleForExport } from './recurrence';

/**
 * iCalendar(RFC 5545) 생성·해석 도우미.
 * - 생성: 오감 일정 → 구글 캘린더 'URL로 추가' 구독용 피드
 * - 해석: 구글 '비공개 주소(iCal 형식)' → 기간 안의 일정(반복 일정 전개 포함)
 */

export interface FeedEvent {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  recurrence?: string | null;
  exdates?: Date[] | null;
  updatedAt: Date;
  url?: string;
}

function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** 75 옥텟 줄 접기 (UTF-8 문자 중간에서 자르지 않음) */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

/** 저장된 RRULE 문자열 중 안전한 형태만 그대로 내보낸다 */
export function safeRrule(r?: string | null): string | null {
  if (!r) return null;
  const v = r.trim().replace(/^RRULE:/i, '');
  return /^[A-Z]+=[A-Z0-9,+\-=;:T]+$/i.test(v) && v.length <= 300 && /FREQ=/i.test(v) ? v.toUpperCase() : null;
}

export function buildIcs(calName: string, events: FeedEvent[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OOGAM//Workspace Calendar//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calName)}`,
    'X-WR-TIMEZONE:Asia/Seoul',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@oogam.co.kr`, `DTSTAMP:${utc(now)}`, `LAST-MODIFIED:${utc(e.updatedAt)}`);
    if (e.allDay) {
      // 종일: 저장은 UTC 00:00 ~ 23:59:59.999, iCal 은 종료일 '다음 날'(배타적)
      const endExclusive = new Date(Date.UTC(e.endAt.getUTCFullYear(), e.endAt.getUTCMonth(), e.endAt.getUTCDate() + 1));
      lines.push(`DTSTART;VALUE=DATE:${ymd(e.startAt)}`, `DTEND;VALUE=DATE:${ymd(endExclusive)}`);
    } else {
      lines.push(`DTSTART:${utc(e.startAt)}`, `DTEND:${utc(e.endAt)}`);
    }
    lines.push(`SUMMARY:${escapeText(e.title || '(제목 없음)')}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description.slice(0, 4000))}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    const rr = safeRrule(e.recurrence ? ruleForExport(e.recurrence, e.allDay) : null);
    if (rr) {
      lines.push(`RRULE:${rr}`);
      for (const x of e.exdates ?? []) lines.push(e.allDay ? `EXDATE;VALUE=DATE:${ymd(x)}` : `EXDATE:${utc(x)}`);
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export interface ExternalOccurrence {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
}

const MAX_OCCURRENCES = 3000;
const MAX_ITER_PER_EVENT = 5000;

/** iCal 원문을 해석해 [from, to) 와 겹치는 일정(반복 전개 포함)을 돌려준다. 형식 오류는 예외. */
export function expandIcs(text: string, from: Date, to: Date): ExternalOccurrence[] {
  const comp = new ICAL.Component(ICAL.parse(text));
  if (comp.name !== 'vcalendar') throw new Error('iCal(VCALENDAR) 형식이 아닙니다.');
  // VTIMEZONE 등록 (TZID 시간 변환)
  for (const tz of comp.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(new ICAL.Timezone(tz));
    } catch {
      /* 잘못된 시간대 정의는 무시 */
    }
  }
  const vevents = comp.getAllSubcomponents('vevent');
  // 반복 일정의 개별 수정본(RECURRENCE-ID)은 원본 전개와 별도로 처리
  const exceptions = new Map<string, InstanceType<typeof ICAL.Event>[]>();
  const masters: InstanceType<typeof ICAL.Event>[] = [];
  for (const ve of vevents) {
    const ev = new ICAL.Event(ve);
    if (ev.isRecurrenceException()) exceptions.set(ev.uid, [...(exceptions.get(ev.uid) ?? []), ev]);
    else masters.push(ev);
  }
  const out: ExternalOccurrence[] = [];
  const fromT = ICAL.Time.fromJSDate(from, true);
  const push = (ev: InstanceType<typeof ICAL.Event>, start: InstanceType<typeof ICAL.Time>, end: InstanceType<typeof ICAL.Time>) => {
    const status = String(ev.component.getFirstPropertyValue('status') ?? '').toUpperCase();
    if (status === 'CANCELLED') return;
    const allDay = start.isDate;
    let s: Date;
    let e: Date;
    if (allDay) {
      // 종일: 날짜만 사용 (서버 시간대 무관). iCal 종료일은 배타적 → 포함 종료(23:59:59.999)
      s = new Date(Date.UTC(start.year, start.month - 1, start.day));
      const endDay = end.compare(start) > 0 ? Date.UTC(end.year, end.month - 1, end.day) : s.getTime() + 86_400_000;
      e = new Date(endDay - 1);
    } else {
      s = start.toJSDate();
      e = end.toJSDate();
      if (e < s) e = s;
    }
    if (e < from || s >= to) return;
    out.push({
      uid: ev.uid,
      title: ev.summary || '(제목 없음)',
      description: ev.description ? String(ev.description).slice(0, 2000) : null,
      location: ev.location ? String(ev.location).slice(0, 300) : null,
      startAt: s.toISOString(),
      endAt: e.toISOString(),
      allDay,
    });
  };
  for (const ev of masters) {
    if (out.length >= MAX_OCCURRENCES) break;
    for (const ex of exceptions.get(ev.uid) ?? []) ev.relateException(ex);
    if (!ev.isRecurring()) {
      if (ev.startDate) push(ev, ev.startDate, ev.endDate ?? ev.startDate);
      continue;
    }
    const it = ev.iterator();
    let next: InstanceType<typeof ICAL.Time> | null;
    let n = 0;
    while ((next = it.next()) && n < MAX_ITER_PER_EVENT && out.length < MAX_OCCURRENCES) {
      n += 1;
      if (next.toJSDate() >= to) break;
      const det = ev.getOccurrenceDetails(next);
      if (det.endDate.compare(fromT) < 0) continue;
      push(det.item, det.startDate, det.endDate);
    }
  }
  return out.sort((a, b) => a.startAt.localeCompare(b.startAt));
}
