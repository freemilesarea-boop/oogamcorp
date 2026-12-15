import { describe, expect, it } from 'vitest';
import { imageMarkdown, wrapAlign } from './markdown-editor';

describe('본문 편집 도구', () => {
  it('builds image markdown with position word', () => {
    expect(imageMarkdown('https://x.test/a.webp', '설명 [1]', '가운데')).toBe('![설명 1](https://x.test/a.webp)');
    expect(imageMarkdown('https://x.test/a.webp', '', '왼쪽')).toBe('![](https://x.test/a.webp) {왼쪽}');
  });

  it('wraps the selection (or current line) in an alignment block', () => {
    const t = '첫 줄\n둘째 줄\n셋째 줄';
    const r = wrapAlign(t, 4, 4, '가운데');
    expect(r.text).toBe('첫 줄\n\n::: 가운데\n둘째 줄\n:::\n\n셋째 줄');
    const all = wrapAlign('글', 0, 1, '오른쪽');
    expect(all.text).toBe('::: 오른쪽\n글\n:::');
  });
});
