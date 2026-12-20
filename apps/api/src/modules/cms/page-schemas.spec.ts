import { BadRequestException } from '@nestjs/common';
import { normalizeImages } from './cms.shared';
import { MAX_PAGE_CONTENT_CHARS, validateItemContent, validatePageContent } from './page-schemas';

const ok = (key: string, content: Record<string, unknown>) => expect(() => validatePageContent(key, content)).not.toThrow();
const bad = (key: string, content: Record<string, unknown>, msg?: RegExp) => {
  let err: unknown;
  try {
    validatePageContent(key, content);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(BadRequestException);
  if (msg) expect((err as Error).message).toMatch(msg);
};

const IMG = 'https://cdn.example.com/a.webp';

describe('page-schemas — 페이지 빌더 블록', () => {
  it('기존(블록 없는) 콘텐츠는 그대로 통과한다 (하위 호환)', () => {
    ok('about', { heading: '회사 소개', imageUrl: IMG, body: '# 안녕', values: [{ title: '정직', body: '…' }] });
    ok('home', { hero: { title: 'OOGAM', imageUrl: IMG }, sections: [{ key: 'hero', visible: true }, { key: 'cta', visible: false }] });
    ok('brands', { label: 'Brands', heading: '브랜드' });
  });

  it('모든 블록 종류를 저장할 수 있다', () => {
    ok('about', {
      blocks: [
        { id: 'b1', type: 'imageText', image: IMG, alt: '사무실', body: '본문', imagePosition: 'right', imageSize: 'md', ratio: '4:3', textAlign: 'left', linkLabel: '더 보기', linkHref: '/contact', placement: 'afterIntro' },
        { id: 'b2', type: 'gallery', images: [{ url: IMG, alt: '1', caption: '첫 장' }, { url: '/api/v1/public/media/cms/x.webp' }], columns: 3, mobileColumns: 1, ratio: '1:1', gap: 'md', lightbox: true, placement: 'afterBody' },
        { id: 'b3', type: 'cards', items: [{ image: IMG, title: '카드', body: '설명', href: 'https://example.com', icon: '★' }], columns: 4, mobileColumns: 2, cardStyle: 'bordered' },
        { id: 'b4', type: 'text', body: '## 제목', textAlign: 'center', bg: 'light', width: 'narrow', padding: 'lg', anchor: 'story' },
        { id: 'b5', type: 'stats', items: [{ value: '120+', label: '프로젝트' }], columns: 3 },
        { id: 'b6', type: 'quote', quote: '좋은 아이디어는 실행으로 완성됩니다.', author: '대표', size: 'lg' },
        { id: 'b7', type: 'cta', heading: '문의', buttons: [{ label: '문의하기', href: '/contact', style: 'primary' }] },
        { id: 'b8', type: 'logos', items: [{ url: IMG, alt: 'A사', href: 'https://a.example.com' }], columns: 6, grayscale: true },
        { id: 'b9', type: 'video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', caption: '소개 영상', ratio: '16:9' },
        { id: 'b11', type: 'html', html: '<p>안녕</p>', heightMode: 'auto' },
        { id: 'b10', type: 'spacer', size: 'md', divider: true, visible: false },
      ],
    });
  });

  it('종류에 없는 필드·잘못된 종류·ID 누락·중복 ID 는 거부한다', () => {
    bad('about', { blocks: [{ id: 'a', type: 'iframe', body: '<script>' }] }, /type/);
    bad('about', { blocks: [{ id: 'a', type: 'html', body: '<script>' }] }, /허용되지 않은 필드/);
    bad('about', { blocks: [{ id: 'a', type: 'text', html: '<b>x</b>' }] }, /허용되지 않은 필드/);
    bad('about', { blocks: [{ id: 'a', type: 'text', images: [] }] }, /허용되지 않은 필드/);
    bad('about', { blocks: [{ type: 'text' }] }, /ID/);
    bad('about', { blocks: [{ id: 'a', type: 'text' }, { id: 'a', type: 'spacer' }] }, /중복/);
    bad('about', { blocks: [{ id: 'A B', type: 'text' }] }, /블록 ID/);
    bad('about', { blocks: {} }, /배열/);
  });

  it('위치는 페이지별로 허용된 값만 받는다', () => {
    ok('brands', { blocks: [{ id: 'a', type: 'text', placement: 'afterList' }] });
    bad('brands', { blocks: [{ id: 'a', type: 'text', placement: 'afterValues' }] }, /허용 값/);
    // 홈은 sections 순서 목록으로 배치 — placement 필드 없음
    bad('home', { blocks: [{ id: 'a', type: 'text', placement: 'afterIntro' }] }, /허용되지 않은 필드/);
    ok('home', { blocks: [{ id: 'promo', type: 'text', body: 'x' }], sections: [{ key: 'hero', visible: true }, { key: 'block:promo', visible: true }, { key: 'intro', visible: true }] });
    bad('home', { sections: [{ key: 'block:Bad Id', visible: true }] }, /허용 값/);
    bad('home', { sections: [{ key: 'footer', visible: true }] }, /허용 값/);
    // 사이트 설정 페이지에는 블록이 없다
    bad('site', { blocks: [] }, /허용되지 않은 필드/);
  });

  it('링크·이미지·영상 주소를 검사한다', () => {
    bad('about', { blocks: [{ id: 'a', type: 'cta', buttons: [{ label: 'x', href: 'javascript:alert(1)' }] }] }, /링크/);
    bad('about', { blocks: [{ id: 'a', type: 'gallery', images: [{ url: 'javascript:alert(1)' }] }] }, /이미지/);
    bad('about', { blocks: [{ id: 'a', type: 'gallery', images: [{ url: 'data:image/png;base64,AAAA' }] }] }, /이미지/);
    bad('about', { blocks: [{ id: 'a', type: 'imageText', image: '//evil.example.com/x.png' }] }, /이미지/);
    bad('about', { blocks: [{ id: 'a', type: 'video', url: 'https://evil.example.com/embed' }] }, /YouTube 또는 Vimeo/);
    bad('about', { blocks: [{ id: 'a', type: 'video', url: '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>' }] }, /YouTube 또는 Vimeo/);
    ok('about', { blocks: [{ id: 'a', type: 'video', url: 'https://vimeo.com/123456789' }] });
    ok('about', { blocks: [{ id: 'a', type: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=30' }] });
    bad('about', { blocks: [{ id: 'a', type: 'text', anchor: '1bad' }] }, /앵커/);
  });

  it('개수·범위 한도를 넘기면 거부한다', () => {
    const many = Array.from({ length: 41 }, (_, i) => ({ id: `b${i}`, type: 'spacer' }));
    bad('about', { blocks: many }, /최대 40개/);
    ok('about', { blocks: many.slice(0, 40) });
    const imgs = Array.from({ length: 61 }, () => ({ url: IMG }));
    bad('about', { blocks: [{ id: 'g', type: 'gallery', images: imgs }] }, /최대 60개/);
    ok('about', { blocks: [{ id: 'g', type: 'gallery', images: imgs.slice(0, 60) }] });
    bad('about', { blocks: [{ id: 'g', type: 'gallery', columns: 7 }] }, /1~6/);
    bad('about', { blocks: [{ id: 'g', type: 'gallery', columns: 2.5 }] }, /정수/);
    bad('about', { blocks: [{ id: 'g', type: 'gallery', mobileColumns: 4 }] }, /1~3/);
    bad('about', { blocks: [{ id: 'g', type: 'gallery', ratio: '5:4' }] }, /허용 값/);
    bad('about', { blocks: [{ id: 't', type: 'text', body: 'x'.repeat(MAX_PAGE_CONTENT_CHARS) }] }, /너무 큽니다/);
  });
});

describe('page-schemas — 직접 만든 화면(HTML) 블록', () => {
  const HTML = '<!doctype html><html><head><title>움직이는 배너</title><style>@keyframes a{to{opacity:0}}</style></head><body><h1>Hi</h1><script>console.log(1)</script></body></html>';
  it('HTML 코드와 높이 설정을 저장할 수 있다 (홈·하위 페이지)', () => {
    ok('home', { blocks: [{ id: 'h1', type: 'html', html: HTML, heightMode: 'screen', title: '배너', width: 'full', padding: 'none' }], sections: [{ key: 'block:h1', visible: true }] });
    ok('about', { blocks: [{ id: 'h1', type: 'html', html: HTML, heightMode: 'fixed', height: 600, mobileHeight: 400, placement: 'afterIntro' }] });
  });
  it('크기·개수·높이 범위를 넘기면 거부한다', () => {
    bad('home', { blocks: [{ id: 'h1', type: 'html', html: 'x'.repeat(200_001) }] }, /최대 200000자/);
    bad('home', { blocks: [1, 2, 3, 4].map((i) => ({ id: `h${i}`, type: 'html', html: HTML })) }, /최대 3개/);
    bad('home', { blocks: [{ id: 'h1', type: 'html', html: HTML, height: 10 }] }, /80~4000/);
    bad('home', { blocks: [{ id: 'h1', type: 'html', html: HTML, heightMode: 'huge' }] }, /허용 값/);
  });
  it('HTML 블록 3개를 꽉 채워도 저장 크기 한도 안에 든다', () => {
    const big = '<div>' + '가'.repeat(199_000) + '</div>';
    ok('home', { blocks: [1, 2, 3].map((i) => ({ id: `h${i}`, type: 'html', html: big })) });
  });
});

describe('normalizeImages — 컬렉션 추가 이미지', () => {
  it('정상 항목을 정리하고 빈 값은 뺀다', () => {
    expect(normalizeImages(undefined)).toBeUndefined();
    expect(normalizeImages([{ url: IMG, alt: '', caption: '설명' }])).toEqual([{ url: IMG, caption: '설명' }]);
  });
  it('잘못된 항목은 거부한다', () => {
    expect(() => normalizeImages([{ url: 'javascript:alert(1)' }])).toThrow(BadRequestException);
    expect(() => normalizeImages([{ url: IMG, onclick: 'x' }])).toThrow(/허용되지 않은 필드/);
    expect(() => normalizeImages([{ alt: 'x' }])).toThrow(BadRequestException);
    expect(() => normalizeImages(['x'])).toThrow(BadRequestException);
    expect(() => normalizeImages(Array.from({ length: 31 }, () => ({ url: IMG })))).toThrow(/30장/);
  });
});

describe('page-schemas — 페이지 상단 배치', () => {
  it('설명글 위치·너비는 정해진 값만 받는다', () => {
    for (const key of ['about', 'business', 'brands', 'portfolio', 'news', 'careers', 'contact']) {
      expect(() => validatePageContent(key, { lead: '설명', introLayout: 'left', leadWidth: 'wide' })).not.toThrow();
      expect(() => validatePageContent(key, { introLayout: 'center', leadWidth: 'narrow' })).not.toThrow();
      expect(() => validatePageContent(key, { introLayout: 'right' })).toThrow(BadRequestException);
      expect(() => validatePageContent(key, { leadWidth: 'huge' })).toThrow(BadRequestException);
    }
  });
});

describe('page-schemas — 본문 위치·정렬', () => {
  it('본문 위치·글 정렬은 정해진 값만 받는다', () => {
    for (const key of ['about', 'business', 'careers', 'contact', 'privacy', 'terms']) {
      expect(() => validatePageContent(key, { body: '![사진](https://example.com/a.webp) {오른쪽}\n\n::: 가운데\n글\n:::', bodyLayout: 'center', bodyAlign: 'justify' })).not.toThrow();
      expect(() => validatePageContent(key, { bodyLayout: 'left', bodyAlign: 'right' })).not.toThrow();
      expect(() => validatePageContent(key, { bodyLayout: 'top' })).toThrow(BadRequestException);
      expect(() => validatePageContent(key, { bodyAlign: 'middle' })).toThrow(BadRequestException);
    }
  });
});

describe('page-schemas — 섹션 문구·표시 설정', () => {
  it('홈 섹션 설명글·링크·번호/링크 숨기기를 저장할 수 있다', () => {
    ok('home', {
      brandsSection: { label: 'Our Work', heading: 'OOGAM이 하는 일', description: '설명', linkLabel: '전체', linkHref: '/brands', hideIndex: true, hideLink: false },
      intro: { label: 'Story', hideIndex: true },
      cta: { label: 'Partnership', buttonLabel: '파트너십 문의', href: '/contact', hideIndex: true },
    });
  });

  it('하위 페이지 고정 섹션(본문 라벨·카드 목록·문의 띠·가치·공고) 문구를 저장할 수 있다', () => {
    ok('business', {
      bodySection: { label: 'Business Areas', hideIndex: false },
      areasSection: { label: 'What We Do', heading: '사업 영역', description: '설명' },
      ctaSection: { heading: '함께해요', linkLabel: '문의', linkHref: '/contact', hidden: false },
    });
    ok('about', { bodySection: { label: 'Who we are' }, valuesSection: { label: 'Values', hidden: true } });
    ok('careers', { bodySection: { label: 'Culture' }, listSection: { label: 'Open Positions' } });
  });

  it('잘못된 링크와 정의되지 않은 필드는 거부한다', () => {
    bad('business', { ctaSection: { linkHref: 'javascript:alert(1)' } }, /./);
    bad('business', { bodySection: { color: 'red' } }, /./);
    bad('brands', { bodySection: { label: 'x' } }, /./);
  });

  it('기본 구성 숨기기(hiddenParts)는 페이지별 허용 키만 받는다', () => {
    ok('about', { hiddenParts: ['intro', 'values'] });
    ok('contact', { hiddenParts: ['form'] });
    bad('about', { hiddenParts: ['form'] }, /허용 값/);
    bad('brands', { hiddenParts: ['body'] }, /허용 값/);
    bad('about', { hiddenParts: 'intro' }, /배열/);
  });
});

describe('page-schemas — 글씨 크기', () => {
  it('위치별 배율을 저장할 수 있다', () => {
    ok('home', { textSizes: { 'hero.title': 0.8, 'brandsSection.heading': 1.25 } });
    ok('business', { textSizes: { title: 0.6, lead: 1.2, body: 1.1, 'areasSection.heading': 2 } });
  });
  it('범위 밖 배율·잘못된 위치 이름·사이트 설정은 거부한다', () => {
    bad('home', { textSizes: { 'hero.title': 5 } }, /글씨 크기는/);
    bad('home', { textSizes: { 'hero.title': '1.2' } }, /글씨 크기는/);
    bad('home', { textSizes: { 'Hero<script>': 1 } }, /위치 이름/);
    bad('home', { textSizes: [1] }, /객체여야/);
    bad('site', { textSizes: { title: 1 } }, /허용되지 않은/);
  });
});

describe('page-schemas — 사업 영역 상세 content', () => {
  it('HTML 블록과 숨긴 기본 구성 요소를 받는다', () => {
    expect(() => validateItemContent('businessDetail', {})).not.toThrow();
    expect(() => validateItemContent('businessDetail', {
      blocks: [{ id: 'b-abc123', type: 'html', html: '<p>hi</p>', heightMode: 'auto', placement: 'afterIntro', visible: true }],
      hiddenParts: ['image', 'others'],
    })).not.toThrow();
  });
  it('허용되지 않은 위치·구성 요소·필드는 거부한다', () => {
    const fails = (c: unknown) => expect(() => validateItemContent('businessDetail', c)).toThrow(BadRequestException);
    fails({ blocks: [{ id: 'b-abc123', type: 'html', html: 'x', placement: 'afterList' }] });
    fails({ hiddenParts: ['values'] });
    fails({ heading: 'x' });
    fails([]);
  });
});

describe('page-schemas — 게시물 상세 content', () => {
  it('채용·뉴스 상세 위치와 숨김 키를 각각 검사한다', () => {
    expect(() => validateItemContent('careerDetail', { blocks: [{ id: 'b-job001', type: 'html', html: '<p>x</p>', placement: 'afterHeader' }], hiddenParts: ['header', 'body', 'gallery'] })).not.toThrow();
    expect(() => validateItemContent('newsDetail', { hiddenParts: ['cover'] })).not.toThrow();
    expect(() => validateItemContent('careerDetail', { hiddenParts: ['cover'] })).toThrow(BadRequestException);
    expect(() => validateItemContent('newsDetail', { blocks: [{ id: 'b-n1', type: 'html', html: 'x', placement: 'afterIntro' }] })).toThrow(BadRequestException);
  });
});
