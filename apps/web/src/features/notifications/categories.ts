/** 알림 분류: 업무 / 결재 / 공지 / 시스템(그 밖의 모든 종류 — 새로 생기는 종류 포함) */
export type NotificationCategory = 'all' | 'work' | 'approval' | 'announcement' | 'system';

export const CATEGORY_TYPES: Record<Exclude<NotificationCategory, 'all' | 'system'>, string[]> = {
  work: ['TASK_ASSIGNED', 'TASK_DUE', 'MENTION', 'COMMENT'],
  approval: ['APPROVAL_REQUESTED', 'APPROVAL_COMPLETED', 'APPROVAL_CHANGES_REQUESTED'],
  announcement: ['ANNOUNCEMENT'],
};

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  all: '전체',
  work: '업무',
  approval: '결재',
  announcement: '공지',
  system: '시스템',
};

const KNOWN = Object.values(CATEGORY_TYPES).flat();

export function categoryOf(type: string): Exclude<NotificationCategory, 'all'> {
  if (CATEGORY_TYPES.work.includes(type)) return 'work';
  if (type.startsWith('APPROVAL_')) return 'approval';
  if (type === 'ANNOUNCEMENT') return 'announcement';
  return 'system';
}

/** 목록 API 쿼리: 분류 탭 → types / excludeTypes (시스템은 '다른 분류가 아닌 것'으로 조회해 새 종류도 잡힌다) */
export function categoryQuery(c: NotificationCategory): { types?: string; excludeTypes?: string } {
  if (c === 'all') return {};
  if (c === 'system') return { excludeTypes: KNOWN.join(',') };
  return { types: CATEGORY_TYPES[c].join(',') };
}

/** 푸시 끄기 설정에서 분류 하나에 해당하는 종류 (시스템은 SYSTEM + 알려진 기타 종류) */
export const PUSH_CATEGORY_TYPES: Record<Exclude<NotificationCategory, 'all'>, string[]> = {
  ...CATEGORY_TYPES,
  system: ['SYSTEM'],
};

export type DateGroup = '오늘' | '어제' | '이번 주' | '이전';
export const DATE_GROUPS: DateGroup[] = ['오늘', '어제', '이번 주', '이전'];

/** 한국 날짜 'YYYY-MM-DD' */
export function kstYmd(d: Date | string): string {
  return new Date(new Date(d).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 날짜 묶음: 오늘 / 어제 / 이번 주(월요일 시작) / 이전 — 한국 시간 기준 */
export function dateGroupOf(createdAt: string, now = new Date()): DateGroup {
  const day = kstYmd(createdAt);
  const today = kstYmd(now);
  if (day >= today) return '오늘';
  const t = Date.parse(`${today}T00:00:00Z`);
  const yesterday = new Date(t - 86400_000).toISOString().slice(0, 10);
  if (day === yesterday) return '어제';
  const dow = (new Date(t).getUTCDay() + 6) % 7; // 월=0
  const monday = new Date(t - dow * 86400_000).toISOString().slice(0, 10);
  return day >= monday ? '이번 주' : '이전';
}

/** 정렬된 목록을 날짜 묶음으로 (순서 유지) */
export function groupByDate<T extends { createdAt: string }>(items: T[], now = new Date()): { group: DateGroup; items: T[] }[] {
  const out: { group: DateGroup; items: T[] }[] = [];
  for (const it of items) {
    const g = dateGroupOf(it.createdAt, now);
    const last = out[out.length - 1];
    if (last && last.group === g) last.items.push(it);
    else out.push({ group: g, items: [it] });
  }
  return out;
}
