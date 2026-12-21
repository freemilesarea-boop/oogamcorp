// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { deadLinkScript, livePaths } from './live-links-core';

describe('livePaths', () => {
  it('게시된 상세 페이지 주소 목록', () => {
    expect(livePaths({ pages: [], brands: [{ slug: 'b', updatedAt: '' }], businessAreas: [{ slug: 'a', updatedAt: '' }], posts: [{ type: 'NEWS', slug: 'n', updatedAt: '' }, { type: 'CAREER', slug: '개발', updatedAt: '' }] }))
      .toEqual(['/brands/b', '/business/a', '/careers/개발', '/news/n']);
    expect(livePaths(null)).toBeUndefined();
  });
});

describe('deadLinkScript', () => {
  it('없는 상세 페이지 링크만 끈다', () => {
    document.body.innerHTML = [
      '<a id="live" href="/news/n">a</a>',
      '<a id="dead" href="https://oogam.co.kr/news/sample-news-2">b</a>',
      '<a id="list" href="/news">c</a>',
      '<a id="ext" href="https://example.com/news/x">d</a>',
      '<a id="ko" href="/careers/%EA%B0%9C%EB%B0%9C">e</a>',
      '<a id="mail" href="mailto:a@b.c">f</a>',
    ].join('');
    const code = deadLinkScript(['/news/n', '/careers/개발']).replace(/^<script>|<\/script>$/g, '');
    new Function(code)();
    const href = (id: string) => document.getElementById(id)!.getAttribute('href');
    expect(href('live')).toBe('/news/n');
    expect(href('dead')).toBeNull();
    expect(document.getElementById('dead')!.getAttribute('aria-disabled')).toBe('true');
    expect(href('list')).toBe('/news');
    expect(href('ext')).toBe('https://example.com/news/x');
    expect(href('ko')).toBe('/careers/%EA%B0%9C%EB%B0%9C');
    expect(href('mail')).toBe('mailto:a@b.c');
  });
});
