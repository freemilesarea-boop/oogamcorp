/** 간트 차트 날짜 계산 (UI 와 분리된 순수 함수) */
const DAY_MS = 86_400_000;

/** 'YYYY-MM-DD…' → UTC 기준 일 번호 */
export const dayIndex = (s: string) => Math.floor(Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / DAY_MS);
export const fromIndex = (i: number) => new Date(i * DAY_MS).toISOString().slice(0, 10);

export type DragMode = 'move' | 'start' | 'end';
export interface DragState { id: string; mode: DragMode; x0: number; delta: number; pointerId: number }

/** 드래그 결과로 바뀐 날짜 (시작일이 마감일을 넘지 않도록 보정) */
export function dragDates(t: { startDate: string | null; dueDate: string | null }, mode: DragMode, delta: number) {
  const s = t.startDate ? dayIndex(t.startDate) : null;
  const e = t.dueDate ? dayIndex(t.dueDate) : null;
  if (mode === 'move') return { startDate: s === null ? null : fromIndex(s + delta), dueDate: e === null ? null : fromIndex(e + delta) };
  if (mode === 'start' && s !== null) return { startDate: fromIndex(e === null ? s + delta : Math.min(s + delta, e)), dueDate: t.dueDate?.slice(0, 10) ?? null };
  if (mode === 'end' && e !== null) return { startDate: t.startDate?.slice(0, 10) ?? null, dueDate: fromIndex(s === null ? e + delta : Math.max(e + delta, s)) };
  return { startDate: t.startDate?.slice(0, 10) ?? null, dueDate: t.dueDate?.slice(0, 10) ?? null };
}

