/**
 * 고정 페이지 키별 구조화 편집 폼 정의 (API page-schemas.ts 와 동일한 구조).
 */
export type FieldDef =
  | { name: string; label: string; type: 'text' | 'textarea' | 'markdown' | 'link' | 'image'; hint?: string; max?: number; placeholder?: string }
  /** defaultValue: 값이 없을 때 체크 상태 (기본 true — '표시' 같은 켜짐 기본값) */
  | { name: string; label: string; type: 'bool'; hint?: string; defaultValue?: boolean }
  | { name: string; label: string; type: 'select'; hint?: string; options: { value: string; label: string }[] }
  | { name: string; label: string; type: 'sections'; hint?: string }
  | { name: string; label: string; type: 'lines'; hint?: string }
  | { name: string; label: string; type: 'group'; fields: FieldDef[] }
  | { name: string; label: string; type: 'list'; itemLabel: string; fields: FieldDef[]; max: number };

const heading: FieldDef = { name: 'heading', label: '제목', type: 'text', max: 200 };
const bodyText: FieldDef = { name: 'body', label: '본문', type: 'markdown', max: 20000, hint: '위 도구 막대로 그림 넣기·정렬. # 제목, - 목록, **굵게**, [링크](https://...) 지원' };
/** 본문 위치·글 정렬 */
const bodyLayout: FieldDef = {
  name: 'bodyLayout', label: '본문 위치', type: 'select',
  options: [
    { value: 'default', label: '페이지 기본 위치 (기본)' },
    { value: 'left', label: '왼쪽부터' },
    { value: 'center', label: '가운데' },
    { value: 'wide', label: '넓게 (가로 전체)' },
  ],
};
const bodyAlign: FieldDef = {
  name: 'bodyAlign', label: '본문 글 정렬', type: 'select', hint: '본문 일부만 바꾸려면 글을 고른 뒤 도구 막대의 정렬 버튼을 누르세요',
  options: [
    { value: 'left', label: '왼쪽 정렬 (기본)' },
    { value: 'center', label: '가운데 정렬' },
    { value: 'right', label: '오른쪽 정렬' },
    { value: 'justify', label: '양쪽 정렬' },
  ],
};
const bodyFields: FieldDef[] = [bodyText, bodyLayout, bodyAlign];
const label: FieldDef = { name: 'label', label: '섹션 라벨', type: 'text', hint: '작은 영문 라벨 (예: Brands)', max: 80 };
const lead: FieldDef = { name: 'lead', label: '리드 문구', type: 'textarea', max: 1000 };
/** 페이지 상단 배치 (제목·설명글 위치) */
const introLayout: FieldDef = {
  name: 'introLayout', label: '상단 배치 (설명글 위치)', type: 'select', hint: '제목 아래 설명글(리드 문구)을 어디에 둘지 정합니다',
  options: [
    { value: 'split', label: '제목 왼쪽 · 설명글 오른쪽 (기본)' },
    { value: 'left', label: '모두 왼쪽 정렬' },
    { value: 'center', label: '모두 가운데 정렬' },
  ],
};
const leadWidth: FieldDef = {
  name: 'leadWidth', label: '설명글 너비', type: 'select',
  options: [
    { value: 'normal', label: '보통 (기본)' },
    { value: 'narrow', label: '좁게' },
    { value: 'wide', label: '넓게' },
  ],
};
/** 목록 페이지 상단(라벨·제목·리드)과 빈 상태 문구 */
const listIntro = (example: string): FieldDef[] => [
  { name: 'label', label: '상단 라벨', type: 'text', hint: `예: ${example}`, max: 80 },
  { name: 'heading', label: '제목', type: 'text', max: 200 },
  lead,
  introLayout,
  leadWidth,
  { name: 'emptyTitle', label: '빈 목록 제목', type: 'text', hint: '게시된 항목이 없을 때 표시', max: 200 },
  { name: 'emptyBody', label: '빈 목록 설명', type: 'textarea', max: 500 },
];
/** 기본 문구 — 칸을 비워 두면 공개 사이트에 이 문구가 나온다 (placeholder 로 표시) */
interface SectionDefaults {
  label?: string;
  heading?: string;
  linkLabel?: string;
  linkHref?: string;
  emptyTitle?: string;
  emptyBody?: string;
}
const ph = (v?: string) => (v ? `비우면: ${v}` : undefined);
/**
 * 섹션 문구·표시 설정 묶음.
 * opts: link(전체 보기 링크) · empty(빈 목록 문구) · heading(제목 칸) · description(설명글) · hidden(섹션 숨기기)
 */
const sectionGroup = (
  name: string, title: string, d: SectionDefaults = {},
  opts: { link?: boolean; empty?: boolean; heading?: boolean; description?: boolean; hidden?: boolean; index?: boolean } = {},
): FieldDef => {
  const o = { link: true, empty: true, heading: true, description: true, hidden: false, index: true, ...opts };
  const fields: FieldDef[] = [
    { name: 'label', label: '섹션 라벨 (작은 영문 글씨)', type: 'text', max: 80, placeholder: ph(d.label) },
  ];
  if (o.heading) fields.push({ name: 'heading', label: '제목 (큰 글씨)', type: 'text', max: 200, placeholder: ph(d.heading) });
  if (o.description) fields.push({ name: 'description', label: '설명글 (제목 아래, 선택)', type: 'textarea', max: 1000 });
  if (o.link) {
    fields.push(
      { name: 'linkLabel', label: '링크 문구', type: 'text', max: 60, placeholder: ph(d.linkLabel) },
      { name: 'linkHref', label: '링크 주소', type: 'link', hint: `비우면: ${d.linkHref ?? '기본 페이지'} · /로 시작하는 내부 경로 또는 https:// 주소` },
    );
  }
  if (o.empty) {
    fields.push(
      { name: 'emptyTitle', label: '빈 목록 제목', type: 'text', max: 200, placeholder: ph(d.emptyTitle) },
      { name: 'emptyBody', label: '빈 목록 설명', type: 'textarea', max: 500, placeholder: ph(d.emptyBody) },
    );
  }
  if (o.index) fields.push({ name: 'hideIndex', label: '섹션 번호(01, 02…) 숨기기', type: 'bool', defaultValue: false });
  if (o.link) fields.push({ name: 'hideLink', label: '링크 숨기기', type: 'bool', defaultValue: false });
  if (o.hidden) fields.push({ name: 'hidden', label: '이 섹션 숨기기', type: 'bool', defaultValue: false });
  return { name, label: title, type: 'group', fields };
};
/** 하위 페이지 본문 왼쪽 라벨 */
const bodySection = (defaultLabel?: string): FieldDef => ({
  name: 'bodySection', label: '본문 왼쪽 라벨', type: 'group', fields: [
    {
      name: 'label', label: '라벨 (작은 영문 글씨)', type: 'text', max: 80,
      placeholder: defaultLabel ? ph(defaultLabel) : '비우면 라벨 없이 본문만 표시',
      hint: '본문 왼쪽에 "01 —— 라벨" 형태로 표시됩니다. 본문 위치가 기본일 때 왼쪽, 그 외에는 본문 위에 놓입니다',
    },
    { name: 'hideIndex', label: '섹션 번호(01) 숨기기', type: 'bool', defaultValue: false },
    ...(defaultLabel ? [{ name: 'hidden', label: '라벨 숨기기', type: 'bool', defaultValue: false } as FieldDef] : []),
  ],
});
const areaFields: FieldDef[] = [
  { name: 'key', label: '키', type: 'text', hint: '영문 식별자 (예: media)', max: 40 },
  { name: 'title', label: '제목', type: 'text', max: 120 },
  { name: 'body', label: '설명', type: 'textarea', max: 1000 },
];

export const PAGE_FIELDS: Record<string, FieldDef[]> = {
  home: [
    {
      name: 'hero', label: 'Hero', type: 'group', fields: [
        { name: 'eyebrow', label: '워드마크', type: 'text', hint: '대형 타이포 (예: OOGAM) — 끝에 주황 점이 붙습니다', max: 80 },
        { name: 'title', label: '헤드라인', type: 'text', max: 200, hint: '예: 감각에 AI를 더하다.' },
        { name: 'body', label: '헤드라인 아래 한 줄', type: 'text', max: 300, hint: '예: 교육, 음악, 기술로 새로운 경험을 만듭니다.' },
        { name: 'lines', label: '분야 (한 줄에 하나)', type: 'lines', hint: '워드마크 위 주황 글씨. 예: AI 교육 / AI 음악 / 콘텐츠 제작 / 라이브 스트리밍' },
        { name: 'ctaLabel', label: '버튼 문구', type: 'text', max: 60 },
        { name: 'ctaHref', label: '버튼 링크', type: 'link' },
        { name: 'imageUrl', label: '배경 이미지 (선택)', type: 'image', hint: '어둡게 처리되어 헤드라인 뒤에 표시됩니다' },
        { name: 'hideShowcase', label: '오른쪽 브랜드 화면 숨기기', type: 'bool', defaultValue: false },
      ],
    },
    // 섹션 표시·순서는 '페이지 구성' 편집기(blocks-editor.tsx)에서 블록과 함께 관리한다
    {
      name: 'intro', label: '회사 소개', type: 'group', fields: [
        { ...label, placeholder: ph('Company') }, heading, { name: 'body', label: '본문', type: 'textarea', max: 3000 },
        { name: 'linkLabel', label: '링크 문구', type: 'text', max: 60, placeholder: ph('회사 소개') }, { name: 'linkHref', label: '링크 주소', type: 'link', hint: '비우면: /about' },
        { name: 'imageUrl', label: '이미지 (선택)', type: 'image' },
        { name: 'hideIndex', label: '섹션 번호 숨기기', type: 'bool', defaultValue: false },
        {
          name: 'pillars', label: '하는 일 4칸 (배우다·만들다…)', type: 'list', itemLabel: '칸', max: 6, fields: [
            { name: 'kicker', label: '작은 글씨', type: 'text', max: 40, placeholder: '예: 배우다' },
            { name: 'title', label: '제목', type: 'text', max: 60, placeholder: '예: AI 교육' },
            { name: 'body', label: '설명', type: 'text', max: 160, placeholder: '예: SRR AI · AI 음원 수익화 강의' },
          ],
        },
      ],
    },
    sectionGroup('businessSection', '사업 영역 섹션 — 라벨 "Business Areas"', { label: 'Business Areas', linkLabel: '사업 영역 전체', linkHref: '/business' }, { empty: false }),
    sectionGroup('brandsSection', '브랜드 섹션 — 제목 "OOGAM과 함께하는 브랜드"', {
      label: 'Brands', heading: 'OOGAM과 함께하는 브랜드', linkLabel: '브랜드 전체', linkHref: '/brands',
      emptyTitle: '소개할 브랜드를 준비하고 있습니다.', emptyBody: '공개 준비가 완료된 브랜드부터 이곳에 소개됩니다.',
    }),
    sectionGroup('featuredSection', '주요 프로젝트 섹션 — 제목 "Selected Work"', {
      label: 'Featured Projects', heading: 'Selected Work', linkLabel: '포트폴리오 전체', linkHref: '/portfolio',
      emptyTitle: '공개된 프로젝트가 아직 없습니다.', emptyBody: '진행한 프로젝트를 정리해 곧 소개하겠습니다.',
    }),
    sectionGroup('newsSection', '뉴스 섹션 — 제목 "Latest"', {
      label: 'News & Insights', heading: 'Latest', linkLabel: '전체 보기', linkHref: '/news',
      emptyTitle: '새 소식을 준비하고 있습니다.', emptyBody: 'OOGAM의 소식과 인사이트가 이곳에 게시됩니다.',
    }),
    {
      name: 'cta', label: '파트너십 CTA (맨 아래 검은 띠)', type: 'group', fields: [
        { ...label, placeholder: ph('Partnership') },
        { ...heading, placeholder: ph('함께 만들 프로젝트를 이야기해 주세요.') },
        { name: 'buttonLabel', label: '버튼 문구', type: 'text', max: 60, placeholder: '비우면 섹션 라벨과 같은 문구' },
        { name: 'href', label: '버튼 링크', type: 'link', hint: '비우면: /contact' },
        { name: 'tags', label: '문의 분야 (한 줄에 하나)', type: 'lines', hint: '예: 교육 문의 / 매장음악 도입 / 라이브 송출 / 기술 협업' },
        { name: 'hideIndex', label: '섹션 번호 숨기기', type: 'bool', defaultValue: false },
      ],
    },
    { name: 'business', label: '(구) 사업 영역 목록', type: 'list', itemLabel: '영역', fields: areaFields, max: 6 },
  ],
  about: [
    { name: 'label', label: '상단 라벨', type: 'text', max: 80 }, heading, lead, introLayout, leadWidth, { name: 'imageUrl', label: '대표 이미지', type: 'image' }, ...bodyFields,
    bodySection('Who we are'),
    sectionGroup('valuesSection', '핵심 가치 섹션 문구', { label: 'Values' }, { link: false, empty: false, hidden: true }),
    { name: 'values', label: '핵심 가치', type: 'list', itemLabel: '가치', max: 12, fields: [{ name: 'title', label: '제목', type: 'text', max: 120 }, { name: 'body', label: '설명', type: 'textarea', max: 1000 }] },
  ],
  business: [
    { name: 'label', label: '상단 라벨', type: 'text', max: 80 }, heading, lead, introLayout, leadWidth, ...bodyFields,
    bodySection('Business Areas'),
    sectionGroup('areasSection', '사업 영역 카드 목록 섹션 문구', { label: 'What We Do (본문이 없으면 Business Areas)' }, { link: false, empty: false, hidden: true }),
    {
      name: 'ctaSection', label: '하단 문의 띠', type: 'group', fields: [
        { name: 'heading', label: '문구', type: 'text', max: 200, placeholder: ph('프로젝트를 함께 논의해 보세요.') },
        { name: 'description', label: '보조 문구 (선택)', type: 'textarea', max: 1000 },
        { name: 'linkLabel', label: '링크 문구', type: 'text', max: 60, placeholder: ph('문의하기') },
        { name: 'linkHref', label: '링크 주소', type: 'link', hint: '비우면: /contact' },
        { name: 'hidden', label: '문의 띠 숨기기', type: 'bool', defaultValue: false },
      ],
    },
    { name: 'areas', label: '(구) 사업 영역 목록', type: 'list', itemLabel: '영역', fields: areaFields, max: 12 }],
  brands: listIntro('Brands'),
  portfolio: listIntro('Portfolio'),
  news: listIntro('News'),
  careers: [
    ...listIntro('Careers').slice(0, 5), ...bodyFields, bodySection(),
    sectionGroup('listSection', '모집 공고 섹션 문구', { label: 'Open Positions' }, { link: false, empty: false }),
    ...listIntro('Careers').slice(5),
  ],
  contact: [
    { name: 'label', label: '상단 라벨', type: 'text', max: 80 }, heading, { name: 'body', label: '안내 문구', type: 'textarea', max: 20000 }, introLayout, leadWidth,
    { name: 'email', label: '이메일', type: 'text', max: 254 }, { name: 'phone', label: '전화', type: 'text', max: 40 }, { name: 'address', label: '주소', type: 'text', max: 300 },
  ],
  privacy: [heading, { name: 'effectiveDate', label: '시행일', type: 'text', hint: '예: 2026-12-01', max: 40 }, ...bodyFields],
  terms: [heading, { name: 'effectiveDate', label: '시행일', type: 'text', hint: '예: 2026-12-01', max: 40 }, ...bodyFields],
  site: [
    { name: 'companyName', label: '상호', type: 'text', max: 120 },
    { name: 'ceo', label: '대표자', type: 'text', max: 80 },
    { name: 'businessNumber', label: '사업자등록번호', type: 'text', max: 40 },
    { name: 'address', label: '주소', type: 'text', max: 300 },
    { name: 'email', label: '이메일', type: 'text', max: 254 },
    { name: 'phone', label: '전화', type: 'text', max: 40 },
    { name: 'tagline', label: '푸터 태그라인', type: 'text', max: 200 },
    { name: 'copyright', label: '저작권 문구', type: 'text', hint: '비우면 © 연도 OOGAM 자동 표기', max: 200 },
    { name: 'socials', label: 'SNS 링크', type: 'list', itemLabel: '링크', max: 10, fields: [{ name: 'label', label: '이름', type: 'text', max: 40 }, { name: 'href', label: 'URL', type: 'link' }] },
    {
      name: 'nav', label: '헤더·푸터 메뉴', type: 'list', itemLabel: '메뉴', max: 10,
      fields: [{ name: 'label', label: '메뉴명', type: 'text', max: 40 }, { name: 'href', label: '링크', type: 'link' }, { name: 'visible', label: '표시', type: 'bool' }],
    },
    { name: 'headerCtaLabel', label: '헤더 버튼 문구 (선택)', type: 'text', max: 40 },
    { name: 'headerCtaHref', label: '헤더 버튼 링크', type: 'link' },
  ],
};

/** 빈 문자열/빈 객체/빈 배열 제거 (API 의 엄격한 구조 검증과 맞춤) */
export function cleanContent(v: unknown): unknown {
  if (Array.isArray(v)) {
    const arr = v.map(cleanContent).filter((x) => x !== undefined);
    return arr;
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const c = cleanContent(x);
      if (c === undefined) continue;
      if (typeof c === 'object' && c !== null && !Array.isArray(c) && Object.keys(c).length === 0) continue;
      out[k] = c;
    }
    return out;
  }
  if (typeof v === 'string') return v === '' ? undefined : v;
  return v; // boolean 등은 그대로 (false 유지)
}

/** 홈 섹션 (API HOME_SECTION_KEYS 와 동일) */
export const HOME_SECTIONS: { key: string; label: string }[] = [
  { key: 'hero', label: 'Hero (메인 헤드라인)' },
  { key: 'intro', label: '회사 소개' },
  { key: 'business', label: '사업 영역' },
  { key: 'brands', label: '브랜드' },
  { key: 'featured', label: '주요 프로젝트' },
  { key: 'news', label: '뉴스' },
  { key: 'cta', label: '파트너십 CTA' },
];
