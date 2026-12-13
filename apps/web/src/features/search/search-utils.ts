/** 통합 검색 공용 타입·도우미 (강조 구간 계산, 최근 검색어 저장) — React 의존 없음 */

export const SEARCH_TYPE_KEYS = [
  'pages', 'tasks', 'projects', 'clients', 'contracts', 'contacts', 'employees', 'announcements', 'files', 'reports', 'databases', 'rows',
  'goals',
  'resources',
  'surveys',
  'assets',
] as const;
export type SearchType = (typeof SEARCH_TYPE_KEYS)[number];

export const SEARCH_TYPE_LABELS: Record<SearchType, string> = {
  pages: '문서', tasks: '업무', projects: '프로젝트', clients: '거래처', contracts: '계약', contacts: '거래처 담당자', employees: '직원',
  announcements: '공지', files: '파일', reports: '받은 리포트', databases: '데이터베이스', rows: '데이터베이스 항목',
  goals: '목표',
  resources: '회의실·장비',
  surveys: '설문',
  assets: '자산',
};

export interface SearchHit { type: SearchType; id: string; title: string; snippet: string | null; href: string; meta?: string | null; updatedAt?: string | null }
export interface SearchGroup { type: SearchType; label: string; items: SearchHit[]; offset: number; hasMore: boolean }
export interface SearchResponse { q: string; total: number; groups: SearchGroup[] }

export const MIN_QUERY = 2;

export const isSearchType = (s: string): s is SearchType => (SEARCH_TYPE_KEYS as readonly string[]).includes(s);

/** 쉼표 구분 유형 문자열 → 유효한 유형 목록 (알 수 없는 값은 버림) */
export function parseTypes(param: string | null | undefined): SearchType[] {
  if (!param) return [];
  return [...new Set(param.split(',').map((s) => s.trim()).filter(isSearchType))];
}

/** API 가 아니라 파일 다운로드 등 일반 링크로 열어야 하는 결과 */
export const isDirectHref = (href: string) => href.startsWith('/api/');

export interface HighlightPart { text: string; match: boolean }

/**
 * 강조 구간 계산: 검색어(공백으로 나눈 각 단어)가 나타나는 모든 위치를 대소문자 구분 없이 찾아
 * 겹치거나 맞닿은 구간은 합친다. 결과를 이어 붙이면 원문과 같다.
 */
export function highlightParts(text: string, query: string, maxMatches = 30): HighlightPart[] {
  if (!text) return [];
  const words = [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!words.length) return [{ text, match: false }];
  const lower = text.toLowerCase();
  // 소문자 변환으로 길이가 바뀌는 문자(드묾)가 있으면 위치가 어긋나므로 강조하지 않는다
  if (lower.length !== text.length) return [{ text, match: false }];
  const ranges: [number, number][] = [];
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0 && ranges.length < maxMatches) {
      ranges.push([i, i + w.length]);
      i = lower.indexOf(w, i + w.length);
    }
  }
  if (!ranges.length) return [{ text, match: false }];
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  const parts: HighlightPart[] = [];
  let pos = 0;
  for (const [s, e] of merged) {
    if (s > pos) parts.push({ text: text.slice(pos, s), match: false });
    parts.push({ text: text.slice(s, e), match: true });
    pos = e;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), match: false });
  return parts;
}

// ───────────── 최근 검색어 (localStorage) ─────────────
export const RECENTS_KEY = 'oogam-search-recents';
export const RECENTS_MAX = 8;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(s?: StorageLike | null): StorageLike | null {
  if (s) return s;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null; // 사파리 개인 정보 보호 모드 등
  }
}

export function loadRecents(s?: StorageLike | null): string[] {
  const st = storage(s);
  if (!st) return [];
  try {
    const v: unknown = JSON.parse(st.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

function save(list: string[], s?: StorageLike | null): string[] {
  const st = storage(s);
  try {
    st?.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    /* 저장 공간 부족 등은 무시 */
  }
  return list;
}

/** 맨 앞에 추가 (같은 검색어는 대소문자·공백 차이 무시하고 하나만 유지) */
export function addRecent(query: string, s?: StorageLike | null): string[] {
  const q = query.trim().replace(/\s+/g, ' ');
  if (q.length < MIN_QUERY) return loadRecents(s);
  const key = q.toLowerCase();
  return save([q, ...loadRecents(s).filter((x) => x.toLowerCase() !== key)].slice(0, RECENTS_MAX), s);
}

export function removeRecent(query: string, s?: StorageLike | null): string[] {
  const key = query.trim().toLowerCase();
  return save(loadRecents(s).filter((x) => x.toLowerCase() !== key), s);
}

export function clearRecents(s?: StorageLike | null): string[] {
  try {
    storage(s)?.removeItem(RECENTS_KEY);
  } catch {
    /* 무시 */
  }
  return [];
}

/** 팔레트 키보드 이동: 범위를 넘으면 반대쪽 끝으로 */
export function moveIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : length - 1;
  return (current + delta + length) % length;
}
