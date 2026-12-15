/**
 * 15단계: '@' 메뉴의 날짜 후보.
 * 입력 예: 오늘 · 내일 · 모레 · 다음주 · 12/25 · 12.25 · 12월25일 · 2026-12-25 · 12/25 15:00 · 내일15시 · 리마인더
 * 모든 날짜는 한국 시간(KST) 기준 'YYYY-MM-DD', 시각은 'HH:mm'.
 */
export interface DateCandidate {
  date: string;
  time: string | null;
  reminder: boolean;
  /** 메뉴에 보일 이름 */
  title: string;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n: number) => String(n).padStart(2, '0');

/** KST 기준 오늘 (y, m, d) */
export function kstToday(now: Date = new Date()): { y: number; m: number; d: number } {
  const k = new Date(now.getTime() + 9 * 3600_000);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() };
}

export function ymd(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** 날짜·시각을 사람이 읽기 좋게: "12월 25일 (금) 15:00", 올해가 아니면 연도 포함 */
export function formatDateMention(date: string, time: string | null, now: Date = new Date()): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const today = kstToday(now);
  const todayStr = ymd(today.y, today.m, today.d);
  const rel = date === todayStr ? '오늘' : date === addDays(todayStr, 1) ? '내일' : date === addDays(todayStr, -1) ? '어제' : null;
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const base = rel ?? `${y !== today.y ? `${y}년 ` : ''}${m}월 ${d}일 (${wd})`;
  return time ? `${base} ${time}` : base;
}

/** 시각 부분 해석: "15:00", "15시", "15시30분", "오후3시", "9시" */
export function parseTime(s: string): string | null {
  const t = s.replace(/\s+/g, '');
  if (!t) return null;
  const m = /^(오전|오후)?(\d{1,2})(?::(\d{2})|시(?:(\d{1,2})분)?|시반)?$/.exec(t);
  if (!m) return null;
  if (!/[:시]/.test(t) && !m[1]) return null; // 숫자만은 시각으로 보지 않음
  let h = Number(m[2]);
  const min = Number(m[3] ?? m[4] ?? (t.endsWith('시반') ? 30 : 0));
  if (m[1] === '오후' && h < 12) h += 12;
  if (m[1] === '오전' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

/** 날짜 부분 해석 (KST 오늘 기준). 연도가 없고 이미 지난 날짜면 내년으로 */
export function parseDatePart(s: string, now: Date = new Date()): string | null {
  const t = s.replace(/\s+/g, '');
  const today = kstToday(now);
  const todayStr = ymd(today.y, today.m, today.d);
  const rel: Record<string, number> = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3, 다음주: 7, 일주일후: 7 };
  if (t in rel) return addDays(todayStr, rel[t]);
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(t) ?? /^(\d{4})년(\d{1,2})월(\d{1,2})일?$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validDate(y, mo, d) ? ymd(y, mo, d) : null;
  }
  m = /^(\d{1,2})[/.](\d{1,2})$/.exec(t) ?? /^(\d{1,2})월(\d{1,2})일?$/.exec(t);
  if (m) {
    const [mo, d] = [Number(m[1]), Number(m[2])];
    let y = today.y;
    if (!validDate(y, mo, d) && !validDate(y + 1, mo, d)) return null;
    if (ymd(y, mo, d) < todayStr || !validDate(y, mo, d)) y += 1;
    return validDate(y, mo, d) ? ymd(y, mo, d) : null;
  }
  m = /^(\d{1,2})일$/.exec(t);
  if (m) {
    const d = Number(m[1]);
    let [y, mo] = [today.y, today.m];
    if (d < today.d) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
    return validDate(y, mo, d) ? ymd(y, mo, d) : null;
  }
  return null;
}

const REMINDER_WORDS = ['리마인더', '알림', '리마인드', 'remind'];

/** '@' 입력어 → 날짜 후보 (최대 3개). 날짜로 볼 수 없으면 빈 배열 */
export function dateCandidates(query: string, now: Date = new Date()): DateCandidate[] {
  let q = query.trim().toLowerCase();
  let reminder = false;
  for (const w of REMINDER_WORDS) {
    if (q.startsWith(w)) { reminder = true; q = q.slice(w.length).trim(); break; }
  }
  const make = (date: string, time: string | null, rem = reminder): DateCandidate => ({
    date, time, reminder: rem,
    title: `${rem ? '⏰ ' : ''}${formatDateMention(date, time, now)}${rem ? ' 리마인더' : ''}`,
  });
  const today = kstToday(now);
  const todayStr = ymd(today.y, today.m, today.d);
  if (!q) {
    if (reminder) return [make(addDays(todayStr, 1), '09:00'), make(todayStr, null), make(addDays(todayStr, 7), '09:00')];
    // 입력어가 없을 때는 메뉴 끝에 오늘·내일만 (사람·문서 후보가 우선)
    return [make(todayStr, null, false), make(addDays(todayStr, 1), null, false)];
  }
  // "내일15시", "12/25 15:00", "12월25일오후3시" — 날짜 + 시각을 앞뒤로 나눠 본다
  for (let i = q.length; i > 0; i--) {
    const date = parseDatePart(q.slice(0, i), now);
    if (!date) continue;
    const rest = q.slice(i).trim();
    if (!rest) return [make(date, reminder ? '09:00' : null)];
    const time = parseTime(rest);
    if (time) return [make(date, time)];
  }
  // 앞부분이 맞는 단어(예: '내' → 내일, '오' → 오늘, '모' → 모레)
  const words: [string, number][] = [['오늘', 0], ['내일', 1], ['모레', 2], ['다음주', 7]];
  if (q === '날짜' || q === 'date') return [make(todayStr, null), make(addDays(todayStr, 1), null), make(addDays(todayStr, 7), null)];
  return words.filter(([w]) => w.startsWith(q)).slice(0, 3).map(([, n]) => make(addDays(todayStr, n), reminder ? '09:00' : null));
}

/** 리마인더 노드 id (서버 규칙: 소문자·숫자 6~24자) */
export function newReminderId(): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-4);
}
