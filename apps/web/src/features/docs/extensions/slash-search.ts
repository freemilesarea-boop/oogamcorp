/**
 * 슬래시 메뉴 검색 (DOM·React 비의존 — 테스트 가능).
 * - 한글/영문 제목·키워드 부분 일치, 앞부분 일치 우대
 * - 초성 검색 ("ㅈㅁ" → 제목), 자모 순서 퍼지 일치 ("콛" → 코드 입력 중)
 * - 영문 퍼지(글자 순서 일치: "tbl" → table)
 * - 최근 사용 항목 우대
 */

export interface Searchable {
  key: string;
  title: string;
  keywords: string[];
  group?: string;
}

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

/** 한글 음절 → 초성 문자열 ("제목" → "ㅈㅁ") */
export function choseong(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0) - 0xac00;
    out += code >= 0 && code < 11172 ? CHO[Math.floor(code / 588)] : ch;
  }
  return out;
}

/** 한글 음절 → 자모 나열 ("코드" → "ㅋㅗㄷㅡ") — 입력 중인 글자(받침 미완성)도 맞추기 위함 */
export function jamo(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) out += CHO[Math.floor(code / 588)] + JUNG[Math.floor((code % 588) / 28)] + JONG[code % 28];
    else out += ch;
  }
  return out;
}

const isChoseongOnly = (s: string) => /^[ㄱ-ㅎ]+$/.test(s);

/** 글자 순서대로 모두 포함되는지 (퍼지) */
function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) {
    if (ch === needle[i]) i++;
    if (i === needle.length) return true;
  }
  return needle.length === 0;
}

/** 0 = 불일치, 클수록 잘 맞음 */
export function scoreItem(item: Searchable, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return 1;
  const fields = [item.title, ...item.keywords].map((f) => f.toLowerCase().replace(/\s+/g, ''));
  let best = 0;
  for (const [i, f] of fields.entries()) {
    const weight = i === 0 ? 1.2 : 1;
    let s = 0;
    if (f === q) s = i === 0 ? 100 : 90;
    else if (f.startsWith(q)) s = 80;
    else if (f.includes(q)) s = 60;
    else if (isChoseongOnly(q) && choseong(f).includes(q)) s = choseong(f).startsWith(q) ? 55 : 45;
    else if (jamo(f).startsWith(jamo(q))) s = 50;
    else if (jamo(f).includes(jamo(q))) s = 35;
    else if (q.length >= 2 && /^[a-z0-9]+$/.test(q) && subsequence(q, f)) s = 20;
    best = Math.max(best, s * weight);
  }
  return best;
}

/** 검색 + 정렬. 검색어가 없으면 원래 순서(최근 사용 항목을 맨 앞에) */
export function searchSlashItems<T extends Searchable>(items: T[], query: string, recent: string[] = []): T[] {
  const recentRank = new Map(recent.map((k, i) => [k, i]));
  if (!query.trim()) {
    const rec = recent.map((k) => items.find((i) => i.key === k)).filter((i): i is T => !!i);
    const recSet = new Set(rec.map((i) => i.key));
    return [...rec, ...items.filter((i) => !recSet.has(i.key))];
  }
  return items
    .map((item, idx) => {
      const r = recentRank.get(item.key);
      const s = scoreItem(item, query);
      return { item, idx, score: s > 0 ? s + (r !== undefined ? 15 - Math.min(r, 10) : 0) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((x) => x.item);
}

// ───── 최근 사용 (브라우저 저장소) ─────
const RECENT_KEY = 'oogam.docs.slashRecent';
const RECENT_MAX = 5;

export function readRecent(): string[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(key: string): void {
  try {
    const next = [key, ...readRecent().filter((k) => k !== key)].slice(0, RECENT_MAX);
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* 저장소 사용 불가 */
  }
}
