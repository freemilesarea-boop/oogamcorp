import { describe, expect, it } from 'vitest';
import { careerListHtml, fillHtmlSlots } from './html-slots';

describe('fillHtmlSlots', () => {
  it('감싼 예시 내용을 바꿔 넣는다', () => {
    const html = '<div>a<!--oogam:career-list--><a>예시</a><!--/oogam:career-list-->b</div>';
    expect(fillHtmlSlots(html, { 'career-list': '<p>X</p>' })).toBe('<div>a<p>X</p>b</div>');
  });
  it('한 줄 자리표시도 채우고, $ 를 그대로 둔다', () => {
    expect(fillHtmlSlots('<!-- oogam:career-list -->', { 'career-list': '$& 1$' })).toBe('$& 1$');
  });
  it('자리표시가 없거나 값이 없으면 그대로', () => {
    expect(fillHtmlSlots('<p>hi</p>', { 'career-list': 'X' })).toBe('<p>hi</p>');
    expect(fillHtmlSlots('<!--oogam:career-list-->', undefined)).toBe('<!--oogam:career-list-->');
  });
});

describe('careerListHtml', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  it('공고마다 카드(링크·마감 표시·이스케이프)', () => {
    const html = careerListHtml([
      { slug: 'dev', title: '개발자 <b>', excerpt: '설명', metadata: { team: '247Streams', location: '서울', employmentType: 'FULL_TIME', deadline: '2026-12-31' } },
      { slug: 'old', title: '마감된 공고', excerpt: null, metadata: { deadline: '2026-12-01' } },
    ], { now });
    expect(html).toContain('href="/careers/dev"');
    expect(html).toContain('개발자 &lt;b&gt;');
    expect(html).toContain('채용 중');
    expect(html).toContain('2026.12.31');
    expect(html).toContain('접수 마감</span>');
    expect(html).toContain('grid-template-columns: 1fr 420px 120px');
  });
  it('마감일이 없으면 상시 채용, 공고가 없으면 빈 안내', () => {
    expect(careerListHtml([{ slug: 'a', title: 'A', excerpt: null, metadata: {} }], { now })).toContain('상시 채용');
    expect(careerListHtml([], { emptyTitle: '없음' })).toContain('없음');
  });
});
