/**
 * 예약 타임라인 도우미 (React 의존 없음). 날짜·시각은 브라우저 시간대와 무관하게 한국 시간(KST) 기준으로 계산한다.
 * dateKey = 'YYYY-MM-DD' (한국 날짜), minute = 한국 시간 자정 기준 분
 */
const KST = 9 * 3_600_000;
const DAY = 86_400_000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export const SNAP_MIN = 15;
/** 기본 표시 시간대 08:00~22:00 */
export const DEFAULT_OPEN = 480;
export const DEFAULT_CLOSE = 1320;

const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
export const parseHhmm = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v <= 1440 && Number(m[2]) < 60 ? v : null;
};

export const todayKey = (now = new Date()) => new Date(now.getTime() + KST).toISOString().slice(0, 10);
export const dateKeyOf = (d: Date | string) => new Date(new Date(d).getTime() + KST).toISOString().slice(0, 10);
export const addDaysKey = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** 그 한국 날짜 00:00 의 실제 시각 */
export const kstDayStart = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - KST);
/** 한국 날짜 + 분 → ISO (UTC) */
export const toIso = (key: string, minute: number) => new Date(kstDayStart(key).getTime() + minute * 60_000).toISOString();
/** 시각 → 그 한국 날짜 자정 기준 분 (key 를 주면 그날 기준 — 다음 날 자정은 1440) */
export const minuteOf = (d: Date | string, key?: string) => Math.round((new Date(d).getTime() - kstDayStart(key ?? dateKeyOf(d)).getTime()) / 60_000);
export const weekdayOf = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();
/** 월요일 시작 주의 7일 */
export const weekKeys = (key: string) => {
  const monday = addDaysKey(key, -((weekdayOf(key) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDaysKey(monday, i));
};
export const dayLabel = (key: string) => {
  const [, m, d] = key.split('-').map(Number);
  return `${m}월 ${d}일 (${WEEKDAYS[weekdayOf(key)]})`;
};
export const rangeLabel = (start: string, end: string) => {
  const k = dateKeyOf(start);
  const endMin = minuteOf(end, k);
  return `${dayLabel(k)} ${hhmm(minuteOf(start, k))}~${endMin <= 1440 ? hhmm(endMin) : `${dayLabel(dateKeyOf(end))} ${hhmm(minuteOf(end))}`}`;
};

export const snap = (minute: number, step = SNAP_MIN) => Math.round(minute / step) * step;
export const snapDown = (minute: number, step = SNAP_MIN) => Math.floor(minute / step) * step;

/** 세로 위치(px) → 분 (표시 시작 분, 분당 px, 단위로 내림) */
export function yToMinute(y: number, startMinute: number, pxPerMinute: number, step = SNAP_MIN): number {
  return startMinute + snapDown(Math.max(0, y) / pxPerMinute, step);
}

/** 끌기 시작·현재 분 → 예약 구간 (방향 무관, 최소 한 칸, 표시 범위 안으로) */
export function dragRange(a: number, b: number, bounds: { start: number; end: number }, step = SNAP_MIN): { start: number; end: number } {
  let start = Math.min(a, b);
  let end = Math.max(a, b) + step;
  start = Math.max(bounds.start, start);
  end = Math.min(bounds.end, Math.max(end, start + step));
  return { start, end };
}

/** 탭(모바일): 누른 칸부터 기본 길이(60분, 최소 사용 시간 이상)만큼 — 종료 시각이 넘치면 앞으로 당긴다 */
export function tapRange(minute: number, bounds: { start: number; end: number }, minDuration = 30, step = 30): { start: number; end: number } {
  const len = Math.max(60, minDuration);
  let start = Math.max(bounds.start, snapDown(minute, step));
  const end = Math.min(bounds.end, start + len);
  if (end - start < len) start = Math.max(bounds.start, end - len);
  return { start, end };
}

/** 여러 자원의 예약 가능 시간을 덮는 표시 시간대 (없으면 08:00~22:00) */
export function gridBounds(resources: { openMinute: number; closeMinute: number }[]): { start: number; end: number } {
  if (!resources.length) return { start: DEFAULT_OPEN, end: DEFAULT_CLOSE };
  const start = Math.min(...resources.map((r) => r.openMinute));
  const end = Math.max(...resources.map((r) => r.closeMinute));
  return { start: Math.floor(start / 60) * 60, end: Math.min(1440, Math.ceil(end / 60) * 60) };
}

export interface Block { id: string; top: number; height: number; clippedStart: boolean; clippedEnd: boolean }

/** 그날 표시 범위 안의 예약 위치 (px) — 범위 밖은 제외, 걸치면 잘라서 표시 */
export function layoutBlocks<T extends { id: string; startAt: string; endAt: string }>(
  items: T[], key: string, bounds: { start: number; end: number }, pxPerMinute: number,
): (Block & { item: T })[] {
  const out: (Block & { item: T })[] = [];
  for (const item of items) {
    const s = minuteOf(item.startAt, key);
    const e = minuteOf(item.endAt, key);
    if (e <= bounds.start || s >= bounds.end) continue;
    const cs = Math.max(s, bounds.start);
    const ce = Math.min(e, bounds.end);
    out.push({ id: item.id, item, top: (cs - bounds.start) * pxPerMinute, height: Math.max(12, (ce - cs) * pxPerMinute), clippedStart: s < bounds.start, clippedEnd: e > bounds.end });
  }
  return out;
}

/** [s1,e1) 와 [s2,e2) 겹침 — 끝 = 시작은 겹치지 않음 */
export const overlaps = (s1: number, e1: number, s2: number, e2: number) => s1 < e2 && s2 < e1;

/** 같은 자원의 활성 예약 중 겹치는 것 (예약 창의 미리 알림) */
export function findConflict<T extends { id: string; startAt: string; endAt: string; status: string; resource: { id: string } }>(
  items: T[], resourceId: string, startIso: string, endIso: string, excludeId?: string,
): T | null {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  return items.find((b) => b.resource.id === resourceId && b.id !== excludeId && (b.status === 'PENDING' || b.status === 'CONFIRMED') && overlaps(s, e, Date.parse(b.startAt), Date.parse(b.endAt))) ?? null;
}

export interface RuleSet { minDurationMin: number; maxDurationMin: number; openMinute: number; closeMinute: number; maxAdvanceDays: number }

/** 서버 규칙과 같은 기준의 미리 검사 (최종 판단은 서버) */
export function ruleHint(r: RuleSet, key: string, startMin: number, endMin: number, now = new Date()): string | null {
  if (endMin <= startMin) return '종료 시각은 시작 시각 이후여야 합니다.';
  if (Date.parse(toIso(key, startMin)) < now.getTime()) return '이미 지난 시간은 예약할 수 없습니다.';
  const len = endMin - startMin;
  if (len < r.minDurationMin) return `최소 ${durationLabel(r.minDurationMin)} 이상 예약해야 합니다.`;
  if (len > r.maxDurationMin) return `최대 ${durationLabel(r.maxDurationMin)}까지 예약할 수 있습니다.`;
  if (startMin < r.openMinute || endMin > r.closeMinute) return `예약 가능 시간(${hhmm(r.openMinute)}~${hhmm(r.closeMinute)}) 안에서만 예약할 수 있습니다.`;
  const days = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${todayKey(now)}T00:00:00Z`)) / DAY);
  if (days > r.maxAdvanceDays) return `오늘부터 ${r.maxAdvanceDays}일 이내만 예약할 수 있습니다.`;
  return null;
}

export function durationLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h ? `${h}시간` : '', m ? `${m}분` : ''].filter(Boolean).join(' ') || '0분';
}

/** 현재 시각 표시선 위치 (오늘이 아니거나 범위 밖이면 null) */
export function nowLine(key: string, bounds: { start: number; end: number }, pxPerMinute: number, now = new Date()): number | null {
  if (todayKey(now) !== key) return null;
  const m = minuteOf(now, key);
  return m < bounds.start || m > bounds.end ? null : (m - bounds.start) * pxPerMinute;
}
