import { describe, expect, it } from 'vitest';
import { applyArticleDraft } from './article-import';

const empty = { title: '', excerpt: '', body: '', coverImageUrl: '', publishedAt: '', source: '', sourceUrl: '', slug: 'keep' };
const draft = { title: '오감 기사', excerpt: '요약입니다', coverImageUrl: 'https://s.example/a.webp', source: '중앙일보', sourceUrl: 'https://joongang.co.kr/a', publishedAt: '2026-12-20T00:30:00.000Z' };

describe('applyArticleDraft', () => {
  it('찾은 값으로 채우고 빈 본문은 요약 + 원문 링크', () => {
    const r = applyArticleDraft(empty, draft);
    expect(r).toMatchObject({ title: '오감 기사', excerpt: '요약입니다', coverImageUrl: 'https://s.example/a.webp', source: '중앙일보', sourceUrl: 'https://joongang.co.kr/a', slug: 'keep' });
    expect(r.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(r.body).toBe('> 요약입니다\n\n[기사 원문 보기 — 중앙일보](https://joongang.co.kr/a)\n');
  });

  it('못 찾은 값과 이미 쓴 본문은 그대로', () => {
    const f = { ...empty, excerpt: '기존 요약', body: '직접 쓴 본문', coverImageUrl: 'https://own/c.webp' };
    const r = applyArticleDraft(f, { ...draft, excerpt: null, coverImageUrl: null, publishedAt: null });
    expect(r.excerpt).toBe('기존 요약');
    expect(r.body).toBe('직접 쓴 본문');
    expect(r.coverImageUrl).toBe('https://own/c.webp');
    expect(r.publishedAt).toBe('');
  });
});
