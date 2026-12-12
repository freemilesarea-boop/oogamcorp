import { describe, expect, it } from 'vitest';
import { addRecent, clearRecents, highlightParts, isDirectHref, loadRecents, moveIndex, parseTypes, RECENTS_KEY, RECENTS_MAX, removeRecent } from './search-utils';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

const joined = (parts: { text: string }[]) => parts.map((p) => p.text).join('');
const marked = (parts: { text: string; match: boolean }[]) => parts.filter((p) => p.match).map((p) => p.text);

describe('highlightParts', () => {
  it('marks every case-insensitive occurrence and preserves the original text', () => {
    const parts = highlightParts('Oogam 회의록 — oogam 회의', 'OOGAM');
    expect(joined(parts)).toBe('Oogam 회의록 — oogam 회의');
    expect(marked(parts)).toEqual(['Oogam', 'oogam']);
  });

  it('handles Korean partial and 2-char matches', () => {
    expect(marked(highlightParts('오감상사 유지보수 계약', '감상'))).toEqual(['감상']);
    expect(marked(highlightParts('주간회의록', '회의'))).toEqual(['회의']);
  });

  it('highlights each word of a multi-word query and merges overlaps', () => {
    const parts = highlightParts('서울 강남 가맹점', '강남 가맹');
    expect(marked(parts)).toEqual(['강남', '가맹']);
    expect(marked(highlightParts('abcd', 'abc bcd'))).toEqual(['abcd']);
  });

  it('returns the text unmarked when nothing matches, empty for empty text', () => {
    expect(highlightParts('문서', '업무')).toEqual([{ text: '문서', match: false }]);
    expect(highlightParts('', '업무')).toEqual([]);
    expect(highlightParts('문서', '   ')).toEqual([{ text: '문서', match: false }]);
  });

  it('treats regex characters literally', () => {
    expect(marked(highlightParts('50%_할인 (특가)', '(특가)'))).toEqual(['(특가)']);
    expect(marked(highlightParts('a.b.c', '.'))).toEqual(['.', '.']);
  });
});

describe('recent searches', () => {
  it('adds to the front, dedupes case-insensitively, caps the list', () => {
    const s = new MemoryStorage();
    addRecent('회의록', s);
    addRecent('Oogam', s);
    expect(addRecent('  회의록  ', s)).toEqual(['회의록', 'Oogam']);
    expect(addRecent('OOGAM', s)).toEqual(['OOGAM', '회의록']);
    for (let i = 0; i < 20; i++) addRecent(`검색어${i}`, s);
    expect(loadRecents(s)).toHaveLength(RECENTS_MAX);
    expect(loadRecents(s)[0]).toBe('검색어19');
  });

  it('ignores too-short queries; removes and clears', () => {
    const s = new MemoryStorage();
    expect(addRecent('a', s)).toEqual([]);
    addRecent('거래처', s);
    addRecent('계약', s);
    expect(removeRecent('거래처', s)).toEqual(['계약']);
    expect(clearRecents(s)).toEqual([]);
    expect(s.getItem(RECENTS_KEY)).toBeNull();
  });

  it('survives corrupted storage', () => {
    const s = new MemoryStorage();
    s.setItem(RECENTS_KEY, '{not json');
    expect(loadRecents(s)).toEqual([]);
    s.setItem(RECENTS_KEY, JSON.stringify(['ok', 3, null, '']));
    expect(loadRecents(s)).toEqual(['ok']);
  });
});

describe('misc helpers', () => {
  it('parseTypes keeps only known types', () => {
    expect(parseTypes('clients,secrets,pages,clients')).toEqual(['clients', 'pages']);
    expect(parseTypes(null)).toEqual([]);
  });
  it('moveIndex wraps around', () => {
    expect(moveIndex(-1, 1, 3)).toBe(0);
    expect(moveIndex(-1, -1, 3)).toBe(2);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(0, -1, 3)).toBe(2);
    expect(moveIndex(0, 1, 0)).toBe(-1);
  });
  it('isDirectHref detects API download links', () => {
    expect(isDirectHref('/api/v1/files/x/download')).toBe(true);
    expect(isDirectHref('/admin/docs/x')).toBe(false);
  });
});
