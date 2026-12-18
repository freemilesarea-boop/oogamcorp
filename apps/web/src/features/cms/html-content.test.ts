// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { applyHtmlTextEdits, checkHtmlLink, extractHtmlTexts } from './html-content';

const SRC = `<!doctype html>
<html lang="ko"><head><title>제목</title><style>.a{color:red}</style></head>
<body>
<div class="row"><span>주소</span>
  <span>서울특별시 성동구</span><span style="padding: 12px 20px; color: #141414">지도 보기</span></div>
<p>메일: <a href="mailto:a@b.c">a@b.c</a> 로 문의</p>
<svg><text>무시</text></svg>
<script>var x = '스크립트';</script>
</body></html>`;

describe('extractHtmlTexts', () => {
  it('화면에 보이는 글자만 순서대로 (스크립트·스타일·svg 제외)', () => {
    const items = extractHtmlTexts(SRC);
    expect(items.map((i) => i.text)).toEqual(['주소', '서울특별시 성동구', '지도 보기', '메일:', 'a@b.c', '로 문의']);
    expect(items[4].href).toBe('mailto:a@b.c');
    expect(items[2].href).toBe('');
  });
});

describe('applyHtmlTextEdits', () => {
  it('글자를 바꾸고 doctype·스크립트는 유지', () => {
    const out = applyHtmlTextEdits(SRC, [{ index: 1, text: '서울특별시 성동구 왕십리로 326' }]);
    expect(out.startsWith('<!doctype html>')).toBe(true);
    expect(out).toContain('서울특별시 성동구 왕십리로 326');
    expect(out).toContain("var x = '스크립트';");
    expect(extractHtmlTexts(out)).toHaveLength(6);
  });

  it('링크 없는 버튼 글자는 그 요소를 링크로 바꾼다 (모양 유지)', () => {
    const out = applyHtmlTextEdits(SRC, [{ index: 2, href: 'https://map.naver.com/p/search/왕십리로326' }]);
    const doc = new DOMParser().parseFromString(out, 'text/html');
    const a = Array.from(doc.querySelectorAll('a')).find((x) => x.textContent === '지도 보기')!;
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('style')).toContain('padding: 12px 20px');
    expect(a.getAttribute('style')).toContain('text-decoration:none');
    expect(doc.querySelectorAll('span').length).toBe(2);
    expect(extractHtmlTexts(out)[2].href).toBe('https://map.naver.com/p/search/왕십리로326');
  });

  it('기존 링크 주소 변경, 사이트 경로는 같은 창', () => {
    const out = applyHtmlTextEdits(SRC, [{ index: 4, href: '/contact' }]);
    const a = new DOMParser().parseFromString(out, 'text/html').querySelector('a')!;
    expect(a.getAttribute('href')).toBe('/contact');
    expect(a.getAttribute('target')).toBe('_top');
  });

  it('허용하지 않는 링크는 무시', () => {
    expect(checkHtmlLink('javascript:alert(1)')).not.toBeNull();
    expect(checkHtmlLink('//evil.com')).not.toBeNull();
    expect(checkHtmlLink('/about')).toBeNull();
    const out = applyHtmlTextEdits(SRC, [{ index: 2, href: 'javascript:alert(1)' }]);
    expect(out).not.toContain('javascript:');
  });
});
