import type { RecurrenceRule } from './types';

export const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/** 반복 규칙을 사람이 읽는 문장으로 (API recurrence.ts 의 describeRule 과 동일) */
export function describeRecurrence(rule: RecurrenceRule | null | undefined): string {
  if (!rule) return '반복 안 함';
  const n = rule.interval ?? 1;
  let s: string;
  if (rule.freq === 'DAILY') s = n === 1 ? '매일' : `${n}일마다`;
  else if (rule.freq === 'WEEKLY') s = `${n === 1 ? '매주' : `${n}주마다`} ${(rule.weekdays ?? []).map((x) => WEEKDAY_NAMES[x]).join('·')}요일`;
  else s = `${n === 1 ? '매월' : `${n}개월마다`} ${rule.monthDay}일`;
  return rule.until ? `${s} (${rule.until.slice(0, 10)}까지)` : s;
}
