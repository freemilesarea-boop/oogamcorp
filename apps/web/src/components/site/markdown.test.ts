import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, parseBlocks, safeHref } from './markdown';

// vitest 는 고전 JSX 런타임으로 변환하므로 전역 React 제공
(globalThis as { React?: typeof React }).React = React;

describe('safe markdown renderer', () => {
  it('parses headings, lists, quotes and paragraphs', () => {
    const blocks = parseBlocks('# Title\n\npara line 1\nline 2\n\n- a\n- b\n\n1. x\n2. y\n\n> quote');
    expect(blocks.map((b) => b.kind)).toEqual(['h', 'p', 'ul', 'ol', 'quote']);
  });

  it('only allows http(s), mailto and internal links', () => {
    expect(safeHref('https://oogam.co.kr')).toBe('https://oogam.co.kr');
    expect(safeHref('/contact')).toBe('/contact');
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('data:text/html,x')).toBeNull();
  });

  it('escapes raw HTML and never renders script/javascript links', () => {
    const html = renderToStaticMarkup(
      React.createElement(Markdown, { source: '<script>alert(1)</script><img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) **bold** [ok](https://a.example)' }),
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('<strong');
    expect(html).toContain('href="https://a.example"');
  });
});

describe('Markdown 그림·정렬', () => {
  it('parses image lines with position and rejects unsafe sources', () => {
    const b = parseBlocks('![사진 설명](https://cdn.example.com/a.webp) {오른쪽}\n\n![](/uploads/b.webp)\n\n![x](javascript:alert(1))\n\n![y](data:image/png;base64,AAAA)');
    expect(b[0]).toEqual({ kind: 'img', alt: '사진 설명', src: 'https://cdn.example.com/a.webp', pos: 'right' });
    expect(b[1]).toEqual({ kind: 'img', alt: '', src: '/uploads/b.webp', pos: 'center' });
    expect(b[2].kind).toBe('p');
    expect(b[3].kind).toBe('p');
  });

  it('parses ::: alignment containers with nested blocks', () => {
    const b = parseBlocks('앞 문단\n\n::: 가운데\n# 제목\n\n가운데 글\n:::\n\n::: 오른쪽\n오른쪽 글\n:::\n뒤 문단');
    expect(b[0].kind).toBe('p');
    expect(b[1]).toMatchObject({ kind: 'align', align: 'center' });
    expect((b[1] as { blocks: { kind: string }[] }).blocks.map((x) => x.kind)).toEqual(['h', 'p']);
    expect(b[2]).toMatchObject({ kind: 'align', align: 'right' });
    expect(b[3]).toMatchObject({ kind: 'p', lines: ['뒤 문단'] });
    // 모르는 정렬 이름은 일반 글
    expect(parseBlocks('::: 위쪽\n글\n:::')[0].kind).toBe('p');
  });
});
