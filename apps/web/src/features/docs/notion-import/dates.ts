/**
 * 노션 CSV 날짜 해석. 노션은 사용자 설정에 따라 여러 형식으로 내보낸다:
 *  "March 5, 2024", "Mar 5, 2024 3:00 PM", "2024년 3월 5일", "2024년 3월 5일 오후 3:00",
 *  "2024/03/05", "2024-03-05 15:00", "03/05/2024", "5 March 2024",
 *  기간은 "A → B" (끝에 날짜 없이 시간만 오기도 함), 시간대 "(GMT+9)" / "(UTC)".
 * 결과: 날짜만 → "YYYY-MM-DD", 시간 포함 → "YYYY-MM-DDTHH:mm+09:00" (시간대 없으면 한국 시간)
 */

export interface ParsedDate {
  start: string;
  end?: string;
  hasTime: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

interface Parts { y: number; m: number; d: number; time?: { h: number; min: number } }

function validDate(y: number, m: number, d: number): boolean {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "3:00 PM", "15:00", "오후 3:00", "오전 9시 30분" */
function parseTime(s: string): { h: number; min: number } | null | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const m = /^(오전|오후|am|pm)?\s*(\d{1,2})(?::(\d{2})(?::\d{2})?|시(?:\s*(\d{1,2})분)?)\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(t);
  if (!m) return null;
  let h = Number(m[2]);
  const min = Number(m[3] ?? m[4] ?? 0);
  const ap = (m[1] ?? m[5] ?? '').toLowerCase().replace(/\./g, '');
  if (ap === 'pm' || ap === '오후') {
    if (h < 12) h += 12;
  } else if ((ap === 'am' || ap === '오전') && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return { h, min };
}

/** 날짜(+시간) 하나 */
function parseOne(raw: string): Parts | null {
  const s = raw.trim().replace(/^@/, '').replace(/\s+/g, ' ');
  if (!s) return null;
  let m: RegExpExecArray | null;
  const withTime = (p: Omit<Parts, 'time'>, rest: string): Parts | null => {
    if (!validDate(p.y, p.m, p.d)) return null;
    const t = parseTime(rest.replace(/^[,\sT]+/, ''));
    if (t === null) return null;
    return t ? { ...p, time: t } : p;
  };
  // ISO / 2024/03/05 / 2024.03.05 (+ 시간)
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\.?(?:(?:T|\s+)(.*))?$/.exec(s))) return withTime({ y: +m[1], m: +m[2], d: +m[3] }, m[4] ?? '');
  // 2024년 3월 5일 (오후 3:00)
  if ((m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*\([^)]*\))?\s*(.*)$/.exec(s))) return withTime({ y: +m[1], m: +m[2], d: +m[3] }, m[4]);
  // March 5, 2024 (3:00 PM)
  if ((m = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?:,? (.*))?$/.exec(s))) {
    const mon = MONTHS[m[1].toLowerCase()];
    return mon ? withTime({ y: +m[3], m: mon, d: +m[2] }, m[4] ?? '') : null;
  }
  // 5 March 2024
  if ((m = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})(?:,? (.*))?$/.exec(s))) {
    const mon = MONTHS[m[2].toLowerCase()];
    return mon ? withTime({ y: +m[3], m: mon, d: +m[1] }, m[4] ?? '') : null;
  }
  // 03/05/2024 (미국식 월/일, 앞이 12보다 크면 일/월)
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s+(.*))?$/.exec(s))) {
    const a = +m[1];
    const b = +m[2];
    return a > 12 ? withTime({ y: +m[3], m: b, d: a }, m[4] ?? '') : withTime({ y: +m[3], m: a, d: b }, m[4] ?? '');
  }
  return null;
}

/** "(GMT+9)", "(GMT-5:30)", "(UTC)" → "+09:00" */
function tzOf(s: string): { rest: string; offset: string } {
  const m = /\s*\((?:GMT|UTC)\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?\)\s*$/i.exec(s);
  if (!m) return { rest: s, offset: '+09:00' };
  const offset = m[1] ? `${m[1]}${pad(+m[2])}:${m[3] ?? '00'}` : '+00:00';
  return { rest: s.slice(0, m.index), offset };
}

function fmt(p: Parts, offset: string): string {
  const d = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  return p.time ? `${d}T${pad(p.time.h)}:${pad(p.time.min)}${offset}` : d;
}

export function parseNotionDate(input: string): ParsedDate | null {
  const raw = input.trim();
  if (!raw || raw.length > 80) return null;
  const { rest, offset } = tzOf(raw);
  const [a, b, ...more] = rest.split(/\s*(?:→|->|~|–)\s*/);
  if (more.length) return null;
  const start = parseOne(a);
  if (!start) return null;
  if (b === undefined || b.trim() === '') return { start: fmt(start, offset), hasTime: !!start.time };
  let end = parseOne(b);
  if (!end) {
    // "March 5, 2024 3:00 PM → 5:00 PM" — 같은 날의 끝 시간
    const t = parseTime(b);
    if (!t || !start.time) return null;
    end = { y: start.y, m: start.m, d: start.d, time: t };
  }
  // 한쪽만 시간이 있으면 둘 다 시간 포함으로 맞춘다 (종료가 시작보다 앞서지 않게)
  if (start.time && !end.time) end = { ...end, time: { h: 23, min: 59 } };
  if (!start.time && end.time) start.time = { h: 0, min: 0 };
  const s = fmt(start, offset);
  const e = fmt(end, offset);
  if (Date.parse(e) < Date.parse(s)) return null;
  return { start: s, end: e, hasTime: !!start.time };
}
