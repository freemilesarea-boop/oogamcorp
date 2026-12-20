/** 공개 홈페이지 API (/api/v1/public/*) 응답 타입 */

export interface Seo {
  title: string | null;
  description: string | null;
  ogImageUrl: string | null;
}

export interface LinkItem {
  label?: string;
  href?: string;
}

export interface Area {
  key?: string;
  title?: string;
  body?: string;
}

/** 홈 섹션 공통 문구 (CMS) */
export interface SectionText {
  label?: string;
  heading?: string;
  /** 제목 아래 설명글 */
  description?: string;
  linkLabel?: string;
  /** 전체 보기 링크 주소 (비우면 기본 페이지) */
  linkHref?: string;
  emptyTitle?: string;
  emptyBody?: string;
  /** 섹션 번호(01, 02…) 숨기기 */
  hideIndex?: boolean;
  /** 전체 보기 링크 숨기기 */
  hideLink?: boolean;
  /** 섹션 숨기기 (하위 페이지 고정 섹션) */
  hidden?: boolean;
}

export type HomeSectionKey = 'hero' | 'intro' | 'business' | 'brands' | 'featured' | 'news' | 'cta';

export interface HomeContent {
  hero?: { eyebrow?: string; title?: string; body?: string; lines?: string[]; ctaLabel?: string; ctaHref?: string; imageUrl?: string; hideShowcase?: boolean };
  intro?: { label?: string; heading?: string; body?: string; linkLabel?: string; linkHref?: string; imageUrl?: string; hideIndex?: boolean; pillars?: { kicker?: string; title?: string; body?: string }[] };
  business?: Area[];
  businessSection?: SectionText;
  brandsSection?: SectionText;
  featuredSection?: SectionText;
  newsSection?: SectionText;
  cta?: { label?: string; heading?: string; buttonLabel?: string; href?: string; hideIndex?: boolean; tags?: string[] };
  /** 기본 섹션 + 'block:<블록 ID>' 순서·표시 */
  sections?: { key: HomeSectionKey | `block:${string}`; visible?: boolean }[];
  /** 페이지 빌더 블록 (blocks-model.ts) */
  blocks?: unknown[];
  /** 글씨 크기 { 위치 키: 배율 } */
  textSizes?: Record<string, number>;
}

export type IntroLayout = 'split' | 'left' | 'center';
export type LeadWidth = 'narrow' | 'normal' | 'wide';
export type BodyLayout = 'default' | 'left' | 'center' | 'wide';
export type BodyAlign = 'left' | 'center' | 'right' | 'justify';

export interface GenericContent {
  label?: string;
  lead?: string;
  /** 페이지 상단 배치 (기본 split: 제목 왼쪽·설명 오른쪽) */
  introLayout?: IntroLayout;
  /** 설명글 너비 (기본 normal) */
  leadWidth?: LeadWidth;
  /** 본문 위치 (기본 default: 페이지 원래 위치) */
  bodyLayout?: BodyLayout;
  /** 본문 글 정렬 (기본 왼쪽) */
  bodyAlign?: BodyAlign;
  imageUrl?: string;
  emptyTitle?: string;
  emptyBody?: string;
  heading?: string;
  body?: string;
  values?: { title?: string; body?: string }[];
  areas?: Area[];
  email?: string;
  phone?: string;
  address?: string;
  effectiveDate?: string;
  /** 본문 왼쪽 라벨 (label·hideIndex) */
  bodySection?: SectionText;
  /** 사업 영역: 카드 목록 섹션 문구 */
  areasSection?: SectionText;
  /** 사업 영역: 하단 문의 띠 (heading·linkLabel·linkHref·hidden) */
  ctaSection?: SectionText;
  /** 회사 소개: 핵심 가치 섹션 문구 */
  valuesSection?: SectionText;
  /** 채용: 모집 공고 섹션 문구 */
  listSection?: SectionText;
  /** 페이지 빌더 블록 (blocks-model.ts) — placement 로 위치 지정 */
  blocks?: unknown[];
  /** 글씨 크기 { 위치 키: 배율 } */
  textSizes?: Record<string, number>;
  /** 숨긴 기본 구성 요소 (상단 소개·본문·목록 등) */
  hiddenParts?: string[];
}

/** 추가 이미지(갤러리) 항목 */
export interface PublicImage {
  url: string;
  alt?: string;
  caption?: string;
}

export interface SiteSettings {
  nav?: { label?: string; href?: string; visible?: boolean }[];
  headerCtaLabel?: string;
  headerCtaHref?: string;
  companyName?: string;
  ceo?: string;
  businessNumber?: string;
  address?: string;
  email?: string;
  phone?: string;
  tagline?: string;
  copyright?: string;
  socials?: LinkItem[];
}

export interface PublicPage<C = GenericContent> {
  key: string;
  title: string;
  content: C;
  seo: Seo;
  publishedAt: string | null;
  updatedAt: string;
}

export interface SiteInfo {
  name: string;
  /** 게시 콘텐츠가 참조하는 업로드 이미지의 대체 텍스트·원본 크기 (10단계) */
  media?: Record<string, { alt: string | null; width: number; height: number }>;
  nav: { href: string; label: string }[];
  cta?: { label: string; href: string } | null;
  footer: SiteSettings | null;
  seo: Seo;
}

export interface PublicBrand {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  logoUrl: string | null;
  imageUrl: string | null;
  images?: PublicImage[];
  websiteUrl: string | null;
  category: string | null;
  tags?: string[];
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: string;
}

export interface PublicPortfolioItem {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body?: string | null;
  client: string | null;
  year: number | null;
  imageUrl: string | null;
  images?: PublicImage[];
  tags: string[];
  stats?: { value: string; label: string }[];
  featured: boolean;
  brand?: { id: string; slug: string; name: string; category?: string | null } | null;
}

export type PostType = 'NEWS' | 'INSIGHT' | 'CAREER';

export interface CareerMeta {
  location?: string;
  employmentType?: string;
  deadline?: string;
  team?: string;
  experience?: string;
  applyUrl?: string;
  /** 뉴스·인사이트: 기사 출처(언론사), 원문 주소 */
  source?: string;
  sourceUrl?: string;
}

export interface PublicPost {
  id: string;
  type: PostType;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  metadata: CareerMeta;
  publishedAt: string;
  updatedAt: string;
  body?: string;
  images?: PublicImage[];
  /** 상세 페이지 구성 { blocks, hiddenParts } (상세 조회에서만) */
  content?: { blocks?: unknown; hiddenParts?: unknown } | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
}

export interface PublicPaginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** 사업 영역 (CMS business_areas). 목록 응답에는 body 가 없다 */
export interface PublicBusinessArea {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  summary: string | null;
  body?: string | null;
  imageUrl: string | null;
  images?: PublicImage[];
  highlights: string[];
  tags?: string[];
  /** 상세 페이지 구성 { blocks, hiddenParts } (상세 조회에서만) */
  content?: { blocks?: unknown; hiddenParts?: unknown } | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: string;
}

export interface HomeData {
  page: PublicPage<HomeContent> | null;
  businessAreas?: PublicBusinessArea[];
  brands: PublicBrand[];
  featured: PublicPortfolioItem[];
  news: PublicPost[];
}

export interface SitemapData {
  pages: { key: string; updatedAt: string }[];
  brands: { slug: string; updatedAt: string }[];
  businessAreas?: { slug: string; updatedAt: string }[];
  portfolio?: { slug: string; updatedAt: string }[];
  posts: { type: PostType; slug: string; updatedAt: string }[];
}

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: '정규직', CONTRACT: '계약직', PART_TIME: '파트타임', INTERN: '인턴', FREELANCE: '프리랜서',
};

export const POST_TYPE_LABELS: Record<PostType, string> = { NEWS: 'News', INSIGHT: 'Insight', CAREER: 'Careers' };
