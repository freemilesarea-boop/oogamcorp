import { addDays, format } from 'date-fns';
import type { CalendarEvent } from './api';

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');

/** 일정이 걸쳐 있는 날짜 키 목록. 종일 일정은 저장된 UTC 날짜 기준, 시간 일정은 현지 시간 기준 */
export function eventDays(e: CalendarEvent): string[] {
  let start: Date;
  let end: Date;
  if (e.allDay) {
    start = new Date(`${e.startAt.slice(0, 10)}T00:00:00`);
    end = new Date(`${e.endAt.slice(0, 10)}T00:00:00`);
  } else {
    start = new Date(e.startAt);
    end = new Date(new Date(e.endAt).getTime() - 1);
    if (end < start) end = start;
  }
  const out: string[] = [];
  let cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  for (let i = 0; i < 400; i++) {
    out.push(dayKey(cur));
    if (dayKey(cur) >= dayKey(end)) break;
    cur = addDays(cur, 1);
  }
  return out;
}

export function timeLabel(e: CalendarEvent): string {
  if (e.allDay) return '종일';
  return format(new Date(e.startAt), 'HH:mm');
}

export function rangeLabel(e: CalendarEvent): string {
  if (e.allDay) {
    const s = e.startAt.slice(0, 10).replace(/-/g, '.');
    const en = e.endAt.slice(0, 10).replace(/-/g, '.');
    return s === en ? `${s} (종일)` : `${s} – ${en} (종일)`;
  }
  const s = new Date(e.startAt);
  const en = new Date(e.endAt);
  const sameDay = dayKey(s) === dayKey(en);
  return `${format(s, 'yyyy.MM.dd HH:mm')} – ${format(en, sameDay ? 'HH:mm' : 'yyyy.MM.dd HH:mm')}`;
}

// ───────────── 반복 규칙 (RRULE) ↔ 폼 ─────────────

export type RepeatFreq = '' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
export interface RepeatForm { freq: RepeatFreq; interval: number; days: string[]; until: string; raw: string }

export const WEEKDAYS: { code: string; label: string }[] = [
  { code: 'SU', label: '일' }, { code: 'MO', label: '월' }, { code: 'TU', label: '화' }, { code: 'WE', label: '수' },
  { code: 'TH', label: '목' }, { code: 'FR', label: '금' }, { code: 'SA', label: '토' },
];
const WORKDAYS = 'MO,TU,WE,TH,FR';
const JS_DAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function parseRule(rule: string | null | undefined, start: Date): RepeatForm {
  const base: RepeatForm = { freq: '', interval: 1, days: [JS_DAY[start.getDay()]], until: '', raw: rule ?? '' };
  if (!rule) return base;
  const parts = Object.fromEntries(rule.replace(/^RRULE:/, '').split(';').map((p) => p.split('=') as [string, string]));
  const known = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL']);
  const until = parts.UNTIL ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : '';
  const interval = Number(parts.INTERVAL ?? 1) || 1;
  const custom = Object.keys(parts).some((k) => !known.has(k)) || (parts.BYDAY && !/^(SU|MO|TU|WE|TH|FR|SA)(,(SU|MO|TU|WE|TH|FR|SA))*$/.test(parts.BYDAY));
  if (custom) return { ...base, freq: 'CUSTOM', until, interval };
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === WORKDAYS && interval === 1) return { ...base, freq: 'WEEKDAYS', until };
  if (parts.FREQ === 'WEEKLY') return { ...base, freq: 'WEEKLY', interval, days: parts.BYDAY ? parts.BYDAY.split(',') : base.days, until };
  if (['DAILY', 'MONTHLY', 'YEARLY'].includes(parts.FREQ)) {
    if (parts.BYDAY) return { ...base, freq: 'CUSTOM', until, interval };
    return { ...base, freq: parts.FREQ as RepeatFreq, interval, until };
  }
  return { ...base, freq: 'CUSTOM', until };
}

/** 종료일(UNTIL)은 한국 시간 기준 그날 끝까지 (종일 일정은 날짜만) */
export function buildRule(f: RepeatForm, allDay: boolean): string | null {
  if (!f.freq) return null;
  if (f.freq === 'CUSTOM') return f.raw || null;
  const out: string[] = [];
  if (f.freq === 'WEEKDAYS') out.push('FREQ=WEEKLY', `BYDAY=${WORKDAYS}`);
  else {
    out.push(`FREQ=${f.freq}`);
    if (f.interval > 1) out.push(`INTERVAL=${f.interval}`);
    if (f.freq === 'WEEKLY' && f.days.length) out.push(`BYDAY=${WEEKDAYS.map((d) => d.code).filter((c) => f.days.includes(c)).join(',')}`);
  }
  if (f.until) {
    const d = f.until.replace(/-/g, '');
    out.push(`UNTIL=${allDay ? d : `${d}T235959`}`);
  }
  return out.join(';');
}

export function describeRule(rule: string | null | undefined, start: Date): string {
  if (!rule) return '';
  const f = parseRule(rule, start);
  const until = f.until ? ` · ${f.until.replace(/-/g, '.')}까지` : '';
  const every = f.interval > 1 ? `${f.interval}` : '';
  switch (f.freq) {
    case 'DAILY': return `${every ? `${every}일마다` : '매일'}${until}`;
    case 'WEEKDAYS': return `평일 매일${until}`;
    case 'WEEKLY': return `${every ? `${every}주마다` : '매주'} ${WEEKDAYS.filter((d) => f.days.includes(d.code)).map((d) => d.label).join('·')}요일${until}`;
    case 'MONTHLY': return `${every ? `${every}개월마다` : '매월'} ${start.getDate()}일${until}`;
    case 'YEARLY': return `매년 ${start.getMonth() + 1}월 ${start.getDate()}일${until}`;
    default: return `반복 (${rule})`;
  }
}
