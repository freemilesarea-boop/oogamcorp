import { BadRequestException } from '@nestjs/common';
import {
  CMS_ANCHOR_RE, CMS_BACKGROUNDS, CMS_BLOCK_ID_RE, CMS_BLOCK_TYPES, CMS_BUTTON_STYLES, CMS_CARD_STYLES, CMS_GAPS, CMS_IMAGE_POSITIONS, CMS_IMAGE_SIZES,
  CMS_MAX_BLOCKS, CMS_MAX_GALLERY_IMAGES, CMS_MAX_TEXT_SIZES, CMS_TEXT_SIZE_MAX, CMS_TEXT_SIZE_MIN, CMS_TEXT_SLOT_RE, CMS_PADDINGS, CMS_PAGE_PARTS, CMS_PAGE_PLACEMENTS, CMS_QUOTE_SIZES, CMS_RATIOS, CMS_SPACER_SIZES, CMS_TEXT_ALIGNS, CMS_WIDTHS,
  HOME_BLOCK_KEY_PREFIX, isCmsImageUrl, resolveCmsVideo, CMS_HTML_MAX_CHARS, CMS_MAX_HTML_BLOCKS, CMS_HTML_HEIGHT_MODES,
  CMS_HTML_FILE_MAX_BYTES, CMS_HTML_URL_RE,
} from '@oogam/shared';

/**
 * 고정 페이지(website_pages) 키별 content 구조.
 * 모든 필드는 선택이며, 정의되지 않은 필드는 거부한다(오타·임의 데이터 저장 방지).
 * 링크 필드는 내부 경로(/...) 또는 http(s)/mailto 만 허용한다.
 */
type Spec =
  | { t: 'str'; max: number; link?: boolean; image?: boolean; video?: boolean; pattern?: RegExp; patternMsg?: string }
  | { t: 'int'; min: number; max: number }
  | { t: 'bool' }
  | { t: 'enum'; values: readonly string[] }
  | { t: 'strs'; max: number; maxItems: number; values?: readonly string[] }
  | { t: 'obj'; fields: Fields }
  | { t: 'list'; maxItems: number; item: Fields }
  /** 페이지 빌더 블록 목록 (placements: 페이지별 허용 위치, 홈은 빈 배열 = sections 로 배치) */
  | { t: 'blocks'; placements: readonly string[] }
  /** 글씨 크기: { 위치 키: 배율 } */
  | { t: 'textSizes' };
type Fields = Record<string, Spec>;

const s = (max: number): Spec => ({ t: 'str', max });
const link: Spec = { t: 'str', max: 1000, link: true };
/** 이미지 주소 (http(s) 또는 내부 경로) */
const img: Spec = { t: 'str', max: 1000, image: true };
const en = (values: readonly string[]): Spec => ({ t: 'enum', values });
const int = (min: number, max: number): Spec => ({ t: 'int', min, max });
const bool: Spec = { t: 'bool' };
/** 숨긴 기본 구성 요소 키 목록 (페이지별 허용 값만) */
const parts = (pageKey: string): Spec => ({ t: 'strs', max: 20, maxItems: CMS_PAGE_PARTS[pageKey].length, values: CMS_PAGE_PARTS[pageKey] });

// ───────────── 페이지 빌더 블록 ─────────────
/** 모든 블록 공통 (id·type 은 필수) */
const BLOCK_COMMON: Fields = {
  id: { t: 'str', max: 40, pattern: CMS_BLOCK_ID_RE, patternMsg: '블록 ID 는 영문 소문자·숫자·하이픈만 사용할 수 있습니다.' },
  type: en(CMS_BLOCK_TYPES),
  visible: bool,
  label: s(80), heading: s(200), lead: s(1000),
  bg: en(CMS_BACKGROUNDS), width: en(CMS_WIDTHS), padding: en(CMS_PADDINGS), headerAlign: en(CMS_TEXT_ALIGNS),
  anchor: { t: 'str', max: 40, pattern: CMS_ANCHOR_RE, patternMsg: '앵커는 영문 소문자로 시작하고 영문 소문자·숫자·하이픈만 사용할 수 있습니다.' },
};
const columns = int(1, 6);
const mobileColumns = int(1, 3);
const ratio = en(CMS_RATIOS);
/** 블록 종류별 필드 */
export const BLOCK_FIELDS: Record<(typeof CMS_BLOCK_TYPES)[number], Fields> = {
  imageText: {
    image: img, alt: s(300), body: s(10_000), imagePosition: en(CMS_IMAGE_POSITIONS), imageSize: en(CMS_IMAGE_SIZES), ratio,
    textAlign: en(CMS_TEXT_ALIGNS), linkLabel: s(60), linkHref: link,
  },
  gallery: {
    images: { t: 'list', maxItems: CMS_MAX_GALLERY_IMAGES, item: { url: img, alt: s(300), caption: s(300) } },
    columns, mobileColumns, ratio, gap: en(CMS_GAPS), lightbox: bool,
  },
  cards: {
    items: { t: 'list', maxItems: 24, item: { image: img, alt: s(300), icon: s(8), title: s(120), body: s(1000), href: link, linkLabel: s(60) } },
    columns, mobileColumns, ratio, cardStyle: en(CMS_CARD_STYLES),
  },
  text: { body: s(20_000), textAlign: en(CMS_TEXT_ALIGNS) },
  stats: { items: { t: 'list', maxItems: 12, item: { value: s(40), label: s(120), body: s(300) } }, columns, mobileColumns },
  quote: { quote: s(2000), author: s(120), role: s(120), size: en(CMS_QUOTE_SIZES) },
  cta: { body: s(1000), buttons: { t: 'list', maxItems: 3, item: { label: s(60), href: link, style: en(CMS_BUTTON_STYLES) } } },
  logos: { items: { t: 'list', maxItems: 40, item: { url: img, alt: s(300), href: link } }, columns: int(2, 8), grayscale: bool },
  video: { url: { t: 'str', max: 1000, video: true }, caption: s(300), ratio: en(['16:9', '4:3', '1:1', '9:16', '21:9']) },
  /** 직접 만든 화면: HTML 코드 (공개 화면에서는 격리 프레임에서만 실행) */
  html: {
    html: s(CMS_HTML_MAX_CHARS), title: s(120),
    /** 큰 HTML(최대 10MB)은 스토리지 파일로 올리고 주소만 저장 */
    htmlUrl: { t: 'str', max: 500, pattern: CMS_HTML_URL_RE, patternMsg: 'HTML 파일 주소가 올바르지 않습니다.' },
    htmlName: s(200), htmlBytes: int(1, CMS_HTML_FILE_MAX_BYTES),
    heightMode: en(CMS_HTML_HEIGHT_MODES), height: int(80, 4000), mobileHeight: int(80, 4000),
  },
  spacer: { size: en(CMS_SPACER_SIZES), divider: bool },
};
const blocks = (key: string): Spec => ({ t: 'blocks', placements: CMS_PAGE_PLACEMENTS[key] ?? [] });
/** 글씨 크기 (미리보기에서 끌어 조절) */
const textSizes: Spec = { t: 'textSizes' };
const generic: Fields = {
  heading: s(200), body: s(20_000),
  /** 본문 위치: default(페이지 기본) · left(왼쪽부터) · center(가운데) · wide(넓게) */
  bodyLayout: en(['default', 'left', 'center', 'wide']),
  /** 본문 글 정렬 */
  bodyAlign: en(['left', 'center', 'right', 'justify']),
};
const area: Fields = { key: s(40), title: s(120), body: s(1000) };
/** 페이지 상단(라벨·제목·리드 문구) */
const intro: Fields = {
  label: s(80), heading: s(200), lead: s(1000),
  /** 상단 배치: split(제목 왼쪽·설명 오른쪽, 기본) · left(모두 왼쪽) · center(모두 가운데) */
  introLayout: en(['split', 'left', 'center']),
  /** 설명글 너비 */
  leadWidth: en(['narrow', 'normal', 'wide']),
};
/** 섹션 공통 문구·표시 설정 (홈 섹션, 하위 페이지 고정 섹션) */
const section: Spec = {
  t: 'obj',
  fields: {
    label: s(80), heading: s(200), description: s(1000), linkLabel: s(60), linkHref: link, emptyTitle: s(200), emptyBody: s(500),
    /** 섹션 번호(01, 02…) 숨기기 */
    hideIndex: bool,
    /** 전체 보기 링크 숨기기 */
    hideLink: bool,
    /** 섹션 숨기기 (하위 페이지 고정 섹션) */
    hidden: bool,
  },
};

/** 홈 섹션 (표시 여부·순서 관리 대상) */
export const HOME_SECTION_KEYS = ['hero', 'intro', 'business', 'brands', 'featured', 'news', 'cta'] as const;
/** 홈 섹션 순서 키: 기본 섹션 또는 'block:<블록 ID>' */
const HOME_SECTION_KEY_RE = new RegExp(`^(${HOME_SECTION_KEYS.join('|')}|${HOME_BLOCK_KEY_PREFIX}[a-z0-9][a-z0-9-]{0,39})$`);

export const PAGE_SCHEMAS: Record<string, Fields> = {
  home: {
    hero: { t: 'obj', fields: { eyebrow: s(80), title: s(200), body: s(300), lines: { t: 'strs', max: 120, maxItems: 6 }, ctaLabel: s(60), ctaHref: link, imageUrl: link, hideShowcase: bool } },
    intro: { t: 'obj', fields: { label: s(80), heading: s(200), body: s(3000), linkLabel: s(60), linkHref: link, imageUrl: link, hideIndex: bool, pillars: { t: 'list', maxItems: 6, item: { kicker: s(40), title: s(60), body: s(160) } } } },
    /** (구) 사업 영역 목록 — 사업 영역 관리(business_areas)에 게시된 항목이 있으면 그것을 우선 사용 */
    business: { t: 'list', maxItems: 6, item: area },
    businessSection: section,
    brandsSection: section,
    featuredSection: section,
    newsSection: section,
    cta: { t: 'obj', fields: { label: s(80), heading: s(200), buttonLabel: s(60), href: link, hideIndex: bool, tags: { t: 'strs', max: 40, maxItems: 8 } } },
    /** 섹션 표시 여부와 순서 (없으면 기본 순서로 모두 표시) */
    sections: {
      t: 'list', maxItems: HOME_SECTION_KEYS.length + CMS_MAX_BLOCKS,
      item: { key: { t: 'str', max: 60, pattern: HOME_SECTION_KEY_RE, patternMsg: `허용 값: ${HOME_SECTION_KEYS.join(', ')}, block:<블록 ID>` }, visible: { t: 'bool' } },
    },
    /** 페이지 빌더 블록 — 위치는 sections 목록의 'block:<id>' 로 정한다 (목록에 없으면 맨 아래) */
    blocks: blocks('home'),
    textSizes,
  },
  about: { ...generic, ...intro, bodySection: section, valuesSection: section, imageUrl: link, values: { t: 'list', maxItems: 12, item: { title: s(120), body: s(1000) } }, blocks: blocks('about'), hiddenParts: parts('about'), textSizes },
  business: { ...generic, ...intro, bodySection: section, areasSection: section, ctaSection: section, areas: { t: 'list', maxItems: 12, item: area }, blocks: blocks('business'), hiddenParts: parts('business'), textSizes },
  brands: { ...intro, emptyTitle: s(200), emptyBody: s(500), blocks: blocks('brands'), hiddenParts: parts('brands'), textSizes },
  portfolio: { ...intro, emptyTitle: s(200), emptyBody: s(500), blocks: blocks('portfolio'), hiddenParts: parts('portfolio'), textSizes },
  news: { ...intro, emptyTitle: s(200), emptyBody: s(500), blocks: blocks('news'), hiddenParts: parts('news'), textSizes },
  careers: { ...generic, ...intro, bodySection: section, listSection: section, emptyTitle: s(200), emptyBody: s(500), blocks: blocks('careers'), hiddenParts: parts('careers'), textSizes },
  contact: { ...generic, ...intro, email: s(254), phone: s(40), address: s(300), blocks: blocks('contact'), hiddenParts: parts('contact'), textSizes },
  privacy: { ...generic, effectiveDate: s(40), blocks: blocks('privacy'), hiddenParts: parts('privacy'), textSizes },
  terms: { ...generic, effectiveDate: s(40), blocks: blocks('terms'), hiddenParts: parts('terms'), textSizes },
  /** 사이트 공통 정보 (푸터 회사 정보·SNS 링크) */
  site: {
    companyName: s(120), ceo: s(80), businessNumber: s(40), address: s(300), email: s(254), phone: s(40),
    tagline: s(200), copyright: s(200),
    socials: { t: 'list', maxItems: 10, item: { label: s(40), href: link } },
    /** 헤더·푸터 메뉴 (없으면 기본 메뉴). 임의 HTML/스크립트는 허용하지 않는다 */
    nav: { t: 'list', maxItems: 10, item: { label: s(40), href: link, visible: { t: 'bool' } } },
    headerCtaLabel: s(40),
    headerCtaHref: link,
  },
};

export const PAGE_KEYS = Object.keys(PAGE_SCHEMAS);
export const PAGE_TITLES: Record<string, string> = {
  home: '홈', about: '회사 소개', business: '사업 영역', brands: '브랜드 목록', portfolio: '포트폴리오 목록', news: '뉴스 목록',
  careers: '채용', contact: '문의', privacy: '개인정보처리방침', terms: '이용약관', site: '사이트 기본 설정 (메뉴·푸터·기본 SEO)',
};

const LINK_RE = /^(\/(?!\/)|https?:\/\/|mailto:)/i;

function check(path: string, spec: Spec, v: unknown): void {
  if (v === null || v === undefined) return;
  const fail = (msg: string) => {
    throw new BadRequestException(`content.${path}: ${msg}`);
  };
  switch (spec.t) {
    case 'str':
      if (typeof v !== 'string') fail('문자열이어야 합니다.');
      if ((v as string).length > spec.max) fail(`최대 ${spec.max}자까지 입력할 수 있습니다.`);
      if (spec.link && v !== '' && !LINK_RE.test(v as string)) fail('링크는 / 로 시작하는 내부 경로 또는 http(s)/mailto 주소여야 합니다.');
      if (spec.image && v !== '' && !isCmsImageUrl(v as string)) fail('이미지 주소는 업로드한 이미지 또는 http(s) 주소여야 합니다.');
      if (spec.video && v !== '' && !resolveCmsVideo(v as string)) fail('영상은 YouTube 또는 Vimeo 주소만 넣을 수 있습니다.');
      if (spec.pattern && v !== '' && !spec.pattern.test(v as string)) fail(spec.patternMsg ?? '형식이 올바르지 않습니다.');
      return;
    case 'int':
      if (typeof v !== 'number' || !Number.isInteger(v) || v < spec.min || v > spec.max) fail(`${spec.min}~${spec.max} 사이의 정수여야 합니다.`);
      return;
    case 'blocks':
      checkBlocks(path, spec.placements, v);
      return;
    case 'textSizes': {
      if (typeof v !== 'object' || Array.isArray(v)) fail('객체여야 합니다.');
      const entries = Object.entries(v as Record<string, unknown>);
      if (entries.length > CMS_MAX_TEXT_SIZES) fail(`글씨 크기는 최대 ${CMS_MAX_TEXT_SIZES}곳까지 저장할 수 있습니다.`);
      for (const [k, x] of entries) {
        if (!CMS_TEXT_SLOT_RE.test(k)) throw new BadRequestException(`content.${path}.${k}: 글씨 위치 이름이 올바르지 않습니다.`);
        if (typeof x !== 'number' || !Number.isFinite(x) || x < CMS_TEXT_SIZE_MIN || x > CMS_TEXT_SIZE_MAX) {
          throw new BadRequestException(`content.${path}.${k}: 글씨 크기는 ${CMS_TEXT_SIZE_MIN * 100}%~${CMS_TEXT_SIZE_MAX * 100}% 사이여야 합니다.`);
        }
      }
      return;
    }
    case 'bool':
      if (typeof v !== 'boolean') fail('true/false 값이어야 합니다.');
      return;
    case 'enum':
      if (typeof v !== 'string' || !spec.values.includes(v)) fail(`허용 값: ${spec.values.join(', ')}`);
      return;
    case 'strs':
      if (!Array.isArray(v)) fail('배열이어야 합니다.');
      if ((v as unknown[]).length > spec.maxItems) fail(`최대 ${spec.maxItems}개까지 입력할 수 있습니다.`);
      (v as unknown[]).forEach((x, i) => check(`${path}[${i}]`, spec.values ? { t: 'enum', values: spec.values } : { t: 'str', max: spec.max }, x));
      return;
    case 'obj':
      if (typeof v !== 'object' || Array.isArray(v)) fail('객체여야 합니다.');
      checkFields(path, spec.fields, v as Record<string, unknown>);
      return;
    case 'list':
      if (!Array.isArray(v)) fail('배열이어야 합니다.');
      if ((v as unknown[]).length > spec.maxItems) fail(`최대 ${spec.maxItems}개까지 입력할 수 있습니다.`);
      (v as unknown[]).forEach((x, i) => {
        if (typeof x !== 'object' || x === null || Array.isArray(x)) fail(`[${i}] 객체여야 합니다.`);
        checkFields(`${path}[${i}]`, spec.item, x as Record<string, unknown>);
      });
      return;
  }
}

function checkFields(prefix: string, fields: Fields, obj: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(obj)) {
    const spec = fields[k];
    const path = prefix ? `${prefix}.${k}` : k;
    if (!spec) throw new BadRequestException(`content.${path}: 허용되지 않은 필드입니다.`);
    check(path, spec, v);
  }
}

/** 블록 목록: 개수·ID 중복·종류별 필드·위치 검사 */
function checkBlocks(path: string, placements: readonly string[], v: unknown): void {
  const fail = (msg: string) => {
    throw new BadRequestException(`content.${path}: ${msg}`);
  };
  if (!Array.isArray(v)) fail('배열이어야 합니다.');
  const list = v as unknown[];
  if (list.length > CMS_MAX_BLOCKS) fail(`블록은 최대 ${CMS_MAX_BLOCKS}개까지 추가할 수 있습니다.`);
  const ids = new Set<string>();
  const htmlCount = list.filter((x) => !!x && typeof x === 'object' && (x as { type?: unknown }).type === 'html').length;
  if (htmlCount > CMS_MAX_HTML_BLOCKS) fail(`직접 만든 화면(HTML) 블록은 한 페이지에 최대 ${CMS_MAX_HTML_BLOCKS}개까지 넣을 수 있습니다.`);
  list.forEach((x, i) => {
    const p = `${path}[${i}]`;
    if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new BadRequestException(`content.${p}: 객체여야 합니다.`);
    const b = x as Record<string, unknown>;
    if (typeof b.id !== 'string' || !b.id) throw new BadRequestException(`content.${p}.id: 블록 ID 가 필요합니다.`);
    if (ids.has(b.id)) throw new BadRequestException(`content.${p}.id: 블록 ID 가 중복되었습니다.`);
    ids.add(b.id);
    if (typeof b.type !== 'string' || !(CMS_BLOCK_TYPES as readonly string[]).includes(b.type)) {
      throw new BadRequestException(`content.${p}.type: 허용 값: ${CMS_BLOCK_TYPES.join(', ')}`);
    }
    const fields: Fields = {
      ...BLOCK_COMMON,
      ...(placements.length ? { placement: en(placements) } : {}),
      ...BLOCK_FIELDS[b.type as keyof typeof BLOCK_FIELDS],
    };
    checkFields(p, fields, b);
  });
}

/** 저장 크기 한도 (블록·갤러리 포함) */
export const MAX_PAGE_CONTENT_CHARS = 1_000_000;

/** 상세 페이지(사업 영역 등)의 content — 블록과 숨긴 기본 구성 요소만 */
export const ITEM_CONTENT_SCHEMAS: Record<string, Fields> = {
  businessDetail: { blocks: blocks('businessDetail'), hiddenParts: parts('businessDetail') },
  careerDetail: { blocks: blocks('careerDetail'), hiddenParts: parts('careerDetail') },
  newsDetail: { blocks: blocks('newsDetail'), hiddenParts: parts('newsDetail') },
};

/** 상세 페이지 content 검사 (비었으면 통과) */
export function validateItemContent(key: string, content: unknown): void {
  const schema = ITEM_CONTENT_SCHEMAS[key];
  if (!schema) throw new BadRequestException('지원하지 않는 콘텐츠 종류입니다.');
  if (typeof content !== 'object' || content === null || Array.isArray(content)) throw new BadRequestException('content: 객체여야 합니다.');
  if (JSON.stringify(content).length > MAX_PAGE_CONTENT_CHARS) throw new BadRequestException('콘텐츠가 너무 큽니다. 블록·이미지 수나 HTML 크기를 줄여 주세요.');
  checkFields('', schema, content as Record<string, unknown>);
}

export function validatePageContent(key: string, content: Record<string, unknown>): void {
  const schema = PAGE_SCHEMAS[key];
  if (!schema) throw new BadRequestException('지원하지 않는 페이지 키입니다.');
  if (JSON.stringify(content).length > MAX_PAGE_CONTENT_CHARS) throw new BadRequestException('콘텐츠가 너무 큽니다. 블록·이미지 수나 HTML 크기를 줄여 주세요.');
  checkFields('', schema, content);
}
