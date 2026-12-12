import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { usageExample } from './integrations-settings';
import { Markdown, safeHref } from './markdown';

(globalThis as { React?: typeof React }).React = React;

const render = (source: string) => renderToStaticMarkup(React.createElement(Markdown, { source }));

describe('report markdown', () => {
  it('renders tables, code, lists and auto-links', () => {
    const html = render('## 결과\n\n| 매장 | 상태 |\n|---|---|\n| 강남 | **중단** |\n\n- [x] 서버\n- [ ] 매장\n\n```\nlog line\n```\n\n자세히: https://example.com/run/1');
    expect(html).toContain('<h2');
    expect(html).toContain('<table');
    expect(html).toContain('<strong class="font-semibold">중단</strong>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<pre');
    expect(html).toContain('href="https://example.com/run/1"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('never renders raw HTML or unsafe links', () => {
    const html = render('<script>alert(1)</script>\n\n문단 <img src=x onerror=alert(1)> [x](javascript:alert(1))');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;script&gt;');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref(null)).toBeNull();
    expect(safeHref('https://oogam.co.kr')).toBe('https://oogam.co.kr');
  });

  it('usage example uses a placeholder token', () => {
    expect(usageExample()).toContain('X-Oogam-Token: <토큰>');
    expect(usageExample()).toContain('https://oogam.co.kr/api/v1/integrations/reports');
  });
});
