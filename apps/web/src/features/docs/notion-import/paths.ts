/** 노션 내보내기 경로·이름 도우미 */

/** 노션은 파일·폴더 이름 끝에 32자리(또는 하이픈 포함 UUID) 페이지 ID 를 붙인다 */
const NOTION_ID = /\s+([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const baseName = (p: string) => p.split('/').pop() ?? p;
export const dirName = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const stripExt = (p: string) => p.replace(/\.[^./]+$/, '');
export const extOf = (p: string) => (/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase();

/** "회의록 1a2b…(32자리).md" → "회의록" */
export function cleanTitle(name: string): string {
  const s = stripExt(baseName(name)).replace(NOTION_ID, '').replace(/_all$/, '').replace(NOTION_ID, '').trim();
  return s || '제목 없음';
}

/** 이름 끝의 노션 ID (하이픈 없이 소문자) */
export function notionIdOf(name: string): string | null {
  const m = NOTION_ID.exec(stripExt(baseName(name)).replace(/_all$/, ''));
  return m ? m[1].replace(/-/g, '').toLowerCase() : null;
}

/** notion.so 주소 안의 페이지 ID */
export function notionIdFromUrl(url: string): string | null {
  if (!/^https?:\/\/([a-z0-9-]+\.)?notion\.(so|site)\//i.test(url)) return null;
  const path = url.split(/[?#]/)[0];
  const m = /([0-9a-f]{32})$/i.exec(path.replace(/-/g, '')) ?? /([0-9a-f]{32})/i.exec(path.replace(/-/g, ''));
  return m ? m[1].toLowerCase() : null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    // '%' 가 그대로 들어간 이름 등 — 가능한 부분만
    return s.replace(/%([0-9a-f]{2})/gi, (m, h: string) => {
      const c = parseInt(h, 16);
      return c < 0x80 ? String.fromCharCode(c) : m;
    });
  }
}

export const isExternalHref = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');

/**
 * 상대 링크 → 내보내기 안 경로. 기준 폴더(dir)에서 풀고 URL 인코딩(%20, 한글)을 푼다.
 * 외부 주소·앵커만 있는 링크는 null.
 */
export function resolveHref(dir: string, href: string): string | null {
  const raw = href.trim().replace(/^<|>$/g, '');
  if (!raw || raw.startsWith('#') || isExternalHref(raw)) return null;
  const clean = raw.split('#')[0].split('?')[0];
  const parts = (clean.startsWith('/') ? [] : dir ? dir.split('/') : []).slice();
  for (const seg of safeDecode(clean).replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/').normalize('NFC');
}

/** 경로 조회 (정확히 → 대소문자 무시) */
export class PathIndex<T> {
  private exact = new Map<string, T>();
  private lower = new Map<string, T>();
  set(path: string, v: T) {
    this.exact.set(path, v);
    this.lower.set(path.toLowerCase(), v);
  }
  get(path: string | null | undefined): T | undefined {
    if (!path) return undefined;
    return this.exact.get(path) ?? this.lower.get(path.toLowerCase());
  }
  values() {
    return this.exact.values();
  }
}

/** 제목 비교용 정규화 (노션은 파일 이름에서 / : 등 일부 문자를 빼거나 바꾸고, 긴 제목을 자른다) */
export function titleKey(s: string): string {
  return s.normalize('NFC').replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
