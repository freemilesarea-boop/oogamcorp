/**
 * 홈페이지 CMS 페이지 빌더 — 블록 종류·위치·선택값 (API 검증과 웹 편집기·공개 렌더러가 함께 쓴다).
 * 블록은 고정 페이지 content.blocks 에 저장된다. 임의 iframe 주소는 저장하지 않는다.
 * 예외: 'html' 블록(직접 만든 화면)은 HTML 코드를 저장하지만, 공개 화면에서는 항상
 * 사이트와 분리된 격리 프레임(sandbox, 별도 출처)에서만 실행된다 — 로그인 정보·사이트 화면에 접근할 수 없다.
 */

export const CMS_BLOCK_TYPES = ['imageText', 'gallery', 'cards', 'text', 'stats', 'quote', 'cta', 'logos', 'video', 'html', 'spacer'] as const;
export type CmsBlockType = (typeof CMS_BLOCK_TYPES)[number];

export const CMS_BLOCK_LABELS: Record<CmsBlockType, string> = {
  imageText: '이미지+텍스트',
  gallery: '갤러리',
  cards: '카드 그리드',
  text: '텍스트',
  stats: '숫자·통계',
  quote: '인용·강조',
  cta: '버튼 CTA',
  logos: '로고 띠',
  video: '영상',
  html: '직접 만든 화면 (HTML)',
  spacer: '여백·구분선',
};

/** HTML 블록 한 개의 최대 크기(문자) */
export const CMS_HTML_MAX_CHARS = 200_000;
/**
 * 큰 HTML 파일(최대 10,000,000바이트)은 페이지 데이터에 넣지 않고 공개 스토리지에 따로 올린 뒤 주소만 저장한다.
 * (서버 요청 본문 한도 때문에 페이지 저장으로는 200KB 까지만 받을 수 있음)
 */
export const CMS_HTML_FILE_MAX_BYTES = 10_000_000;
const HTML_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** 스토리지 키: cms-html/<조직>/<연>/<월>/<무작위>.txt (사용자 파일명은 쓰지 않음) */
export const CMS_HTML_KEY_RE = new RegExp(`^cms-html/${HTML_UUID}/\\d{4}/\\d{2}/${HTML_UUID}\\.txt$`);
/** 블록에 저장하는 HTML 파일 주소: Supabase 공개 스토리지 또는 (개발·테스트) 로컬 공개 경로 */
export const CMS_HTML_URL_RE = new RegExp(
  `^(https://[a-z0-9-]+\\.supabase\\.co/storage/v1/object/public/[a-z0-9-]+/|https?://[^/\\s]+/api/v1/public/media/|/api/v1/public/media/)cms-html/${HTML_UUID}/\\d{4}/\\d{2}/${HTML_UUID}\\.txt$`,
);
/** 한 페이지의 HTML 블록 최대 수 */
export const CMS_MAX_HTML_BLOCKS = 3;
/** HTML 블록 높이 방식: 내용에 맞춤 · 화면 높이 · 직접 지정(px) */
export const CMS_HTML_HEIGHT_MODES = ['auto', 'screen', 'fixed'] as const;
/** 격리 프레임 주소 (같은 사이트의 고정 경로 — 내용은 postMessage 로 전달) */
export const CMS_HTML_FRAME_PATH = '/api/html-frame';

/** 한 페이지 최대 블록 수 */
export const CMS_MAX_BLOCKS = 40;
/** 갤러리 최대 이미지 수 */
export const CMS_MAX_GALLERY_IMAGES = 60;
/** 브랜드·포트폴리오·사업 영역·게시물의 추가 이미지 최대 수 */
export const CMS_MAX_ITEM_IMAGES = 30;

export const CMS_RATIOS = ['auto', '1:1', '4:3', '3:2', '16:9', '21:9', '3:4', '2:3', '9:16'] as const;
export const CMS_BACKGROUNDS = ['none', 'light', 'dark', 'brand'] as const;
export const CMS_WIDTHS = ['narrow', 'normal', 'wide', 'full'] as const;
export const CMS_PADDINGS = ['none', 'sm', 'md', 'lg'] as const;
export const CMS_GAPS = ['none', 'sm', 'md', 'lg'] as const;
export const CMS_TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export const CMS_IMAGE_POSITIONS = ['left', 'right', 'top', 'bottom', 'background'] as const;
export const CMS_IMAGE_SIZES = ['sm', 'md', 'lg'] as const;
export const CMS_CARD_STYLES = ['plain', 'bordered', 'filled', 'overlay'] as const;
export const CMS_BUTTON_STYLES = ['primary', 'secondary'] as const;
export const CMS_SPACER_SIZES = ['sm', 'md', 'lg', 'xl'] as const;
export const CMS_QUOTE_SIZES = ['md', 'lg'] as const;

/**
 * 페이지별 블록 위치(슬롯). 기본 구성 요소(상단 소개·본문·목록 등) 사이에 블록을 넣는다.
 * 홈은 섹션 순서 목록(content.sections 의 'block:<id>')으로 위치를 정한다.
 * 배열 순서 = 페이지 위→아래. 위치가 없으면 마지막 슬롯.
 */
export const CMS_PAGE_PLACEMENTS: Record<string, readonly string[]> = {
  about: ['afterIntro', 'afterBody', 'afterValues'],
  business: ['afterIntro', 'afterBody', 'afterList', 'afterCta'],
  brands: ['afterIntro', 'afterList'],
  portfolio: ['afterIntro', 'afterList'],
  news: ['afterIntro', 'afterList'],
  careers: ['afterIntro', 'afterBody', 'afterList'],
  contact: ['afterIntro', 'afterForm'],
  privacy: ['afterIntro', 'afterBody'],
  terms: ['afterIntro', 'afterBody'],
  /** 사업 영역 상세 (/business/[slug]) — business_areas.content */
  businessDetail: ['afterIntro', 'afterImage', 'afterBody', 'afterGallery', 'afterCta', 'afterOthers'],
  /** 채용 공고 상세 (/careers/[slug]) — website_posts.content */
  careerDetail: ['afterHeader', 'afterBody', 'afterGallery'],
  /** 뉴스·인사이트 상세 (/news/[slug]) — website_posts.content */
  newsDetail: ['afterHeader', 'afterCover', 'afterBody', 'afterGallery'],
};

/**
 * 페이지별 기본 구성 요소 키 (CMS_PAGE_PLACEMENTS 와 같은 순서: parts[i] 다음 = placements[i]).
 * content.hiddenParts 에 넣은 키는 공개 사이트에서 숨긴다.
 */
export const CMS_PAGE_PARTS: Record<string, readonly string[]> = {
  about: ['intro', 'body', 'values'],
  business: ['intro', 'body', 'list', 'cta'],
  brands: ['intro', 'list'],
  portfolio: ['intro', 'list'],
  news: ['intro', 'list'],
  careers: ['intro', 'body', 'list'],
  contact: ['intro', 'form'],
  privacy: ['intro', 'body'],
  terms: ['intro', 'body'],
  businessDetail: ['intro', 'image', 'body', 'gallery', 'cta', 'others'],
  careerDetail: ['header', 'body', 'gallery'],
  newsDetail: ['header', 'cover', 'body', 'gallery'],
};

/** 기본 구성 요소를 숨겼는지 (content.hiddenParts) */
export function isPagePartHidden(content: unknown, key: string): boolean {
  const list = content && typeof content === 'object' ? (content as { hiddenParts?: unknown }).hiddenParts : undefined;
  return Array.isArray(list) && list.includes(key);
}

/** 블록을 쓸 수 있는 페이지 (site 설정 페이지 제외) */
/** 상세 페이지(사업 영역·게시물) 구성 키 — 고정 페이지(website_pages)가 아님 */
export const CMS_ITEM_PAGE_KEYS = ['businessDetail', 'careerDetail', 'newsDetail'] as const;
export const CMS_BLOCK_PAGES = ['home', ...Object.keys(CMS_PAGE_PLACEMENTS).filter((k) => !(CMS_ITEM_PAGE_KEYS as readonly string[]).includes(k))];

/** 블록 ID: 영문 소문자·숫자·하이픈 */
export const CMS_BLOCK_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** 앵커(#id): 영문 소문자로 시작 */
export const CMS_ANCHOR_RE = /^[a-z][a-z0-9-]{0,39}$/;
/** 홈 섹션 순서 목록에서 블록을 가리키는 키 */
export const HOME_BLOCK_KEY_PREFIX = 'block:';

/** 블록 위치 해석: 페이지에 없는 값이면 마지막 슬롯 */
export function blockPlacement(pageKey: string, placement: unknown): string | null {
  const slots = CMS_PAGE_PLACEMENTS[pageKey];
  if (!slots?.length) return null;
  return typeof placement === 'string' && slots.includes(placement) ? placement : slots[slots.length - 1];
}

/** 이미지 주소: http(s) 또는 같은 사이트 내부 경로만 (javascript:, data: 등 거부) */
export function isCmsImageUrl(v: string): boolean {
  return /^(https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*)$/i.test(v);
}

export interface CmsVideo {
  provider: 'youtube' | 'vimeo';
  /** iframe src (youtube-nocookie / player.vimeo.com 만) */
  src: string;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * 영상 주소 → 허용된 임베드 주소. YouTube·Vimeo 만 허용하고 그 외 주소는 null.
 * 저장된 주소를 그대로 iframe 에 넣지 않고 항상 이 함수로 다시 만든다.
 */
export function resolveCmsVideo(raw: string | null | undefined): CmsVideo | null {
  if (!raw || raw.length > 1000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let id: string | null = null;
    if (host === 'youtu.be') id = path.slice(1).split('/')[0];
    else if (path === '/watch') id = u.searchParams.get('v');
    else id = path.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/)?.[1] ?? null;
    if (!id || !VIDEO_ID.test(id)) return null;
    const start = Number.parseInt(u.searchParams.get('t') ?? u.searchParams.get('start') ?? '', 10);
    return { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}${Number.isFinite(start) && start > 0 ? `?start=${start}` : ''}` };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = path.match(/^\/(?:video\/)?(\d{4,15})(?:\/([0-9a-f]{6,20}))?\/?$/);
    if (!m) return null;
    const hash = m[2] ?? u.searchParams.get('h');
    return { provider: 'vimeo', src: `https://player.vimeo.com/video/${m[1]}${hash && /^[0-9a-f]{6,20}$/.test(hash) ? `?h=${hash}` : ''}` };
  }
  return null;
}

/** 추가 이미지(갤러리) 항목 — 브랜드·포트폴리오·사업 영역·게시물 */
export interface CmsImageItem {
  url: string;
  alt?: string;
  caption?: string;
}

// ───────────── 글씨 크기 (CMS content.textSizes) ─────────────
/** 글씨 크기 배율 범위 (1 = 기본) */
export const CMS_TEXT_SIZE_MIN = 0.4;
export const CMS_TEXT_SIZE_MAX = 3;
/** 한 페이지에 저장할 수 있는 글씨 크기 항목 수 */
export const CMS_MAX_TEXT_SIZES = 80;
/** 글씨 위치 키 (예: title, hero.title, brandsSection.heading) */
export const CMS_TEXT_SLOT_RE = /^[a-z][A-Za-z0-9]{0,39}(\.[a-z][A-Za-z0-9]{0,39})?$/;

/** 배율 정리: 범위 안으로, 0.05 단위. 숫자가 아니면 1 */
export function clampTextSize(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 1;
  const c = Math.min(CMS_TEXT_SIZE_MAX, Math.max(CMS_TEXT_SIZE_MIN, n));
  return Math.round(c * 20) / 20;
}
