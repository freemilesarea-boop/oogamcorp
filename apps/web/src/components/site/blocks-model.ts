/**
 * 페이지 빌더 블록 — 공개 렌더러·관리자 미리보기 공용 타입과 순수 함수 (서버·클라이언트 공용).
 * 저장 형식은 API page-schemas.ts(BLOCK_FIELDS)와 같다. 알 수 없는 값은 기본값으로 처리한다.
 */
import { blockPlacement, CMS_BLOCK_TYPES, HOME_BLOCK_KEY_PREFIX, type CmsBlockType } from '@oogam/shared';
import type { HomeSectionKey } from './types';

export interface BlockImage {
  url?: string;
  alt?: string;
  caption?: string;
}

export interface BlockCard {
  image?: string;
  alt?: string;
  icon?: string;
  title?: string;
  body?: string;
  href?: string;
  linkLabel?: string;
}

/** 블록 하나 (종류별 필드를 모두 선택 필드로 둔 느슨한 타입) */
export interface PageBlock {
  id: string;
  type: CmsBlockType;
  visible?: boolean;
  placement?: string;
  label?: string;
  heading?: string;
  lead?: string;
  bg?: 'none' | 'light' | 'dark' | 'brand';
  width?: 'narrow' | 'normal' | 'wide' | 'full';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  headerAlign?: 'left' | 'center' | 'right';
  anchor?: string;
  // imageText
  image?: string;
  alt?: string;
  body?: string;
  imagePosition?: 'left' | 'right' | 'top' | 'bottom' | 'background';
  imageSize?: 'sm' | 'md' | 'lg';
  ratio?: string;
  textAlign?: 'left' | 'center' | 'right';
  linkLabel?: string;
  linkHref?: string;
  // gallery
  images?: BlockImage[];
  columns?: number;
  mobileColumns?: number;
  gap?: 'none' | 'sm' | 'md' | 'lg';
  lightbox?: boolean;
  // cards · stats · logos
  items?: (BlockCard & { value?: string; label?: string; url?: string })[];
  cardStyle?: 'plain' | 'bordered' | 'filled' | 'overlay';
  grayscale?: boolean;
  // quote
  quote?: string;
  author?: string;
  role?: string;
  size?: string;
  // cta
  buttons?: { label?: string; href?: string; style?: 'primary' | 'secondary' }[];
  // video
  url?: string;
  caption?: string;
  // html (직접 만든 화면)
  html?: string;
  /** 큰 HTML(최대 10MB): 스토리지 파일 주소 */
  htmlUrl?: string;
  htmlName?: string;
  htmlBytes?: number;
  title?: string;
  heightMode?: 'auto' | 'screen' | 'fixed';
  height?: number;
  mobileHeight?: number;
  // spacer
  divider?: boolean;
}

/** 저장된 값 → 표시할 블록 (형식이 깨진 항목·숨김 블록 제외) */
export function visibleBlocks(raw: unknown): PageBlock[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (b): b is PageBlock =>
      !!b && typeof b === 'object' && typeof (b as PageBlock).id === 'string' &&
      (CMS_BLOCK_TYPES as readonly string[]).includes((b as PageBlock).type) && (b as PageBlock).visible !== false,
  );
}

/** 특정 위치(슬롯)에 놓인 표시 블록 — 위치가 없거나 잘못된 블록은 페이지 마지막 슬롯 */
export function blocksAt(pageKey: string, raw: unknown, placement: string): PageBlock[] {
  return visibleBlocks(raw).filter((b) => blockPlacement(pageKey, b.placement) === placement);
}

export const DEFAULT_HOME_ORDER: HomeSectionKey[] = ['hero', 'intro', 'business', 'brands', 'featured', 'news', 'cta'];

export type HomeItem = { kind: 'section'; key: HomeSectionKey } | { kind: 'block'; block: PageBlock };

/**
 * 홈 표시 순서: content.sections(기본 섹션 + 'block:<id>')의 순서·표시 여부를 따른다.
 * 목록에 없는 기본 섹션은 기본 순서로, 목록에 없는 블록은 맨 아래에 붙인다.
 */
export function homeOrder(sections: unknown, rawBlocks: unknown): HomeItem[] {
  const all = Array.isArray(rawBlocks) ? (rawBlocks as PageBlock[]).filter((b) => b && typeof b.id === 'string') : [];
  const shown = new Map(visibleBlocks(all).map((b) => [b.id, b]));
  const rows = Array.isArray(sections) ? (sections as { key?: unknown; visible?: unknown }[]) : [];
  const seen = new Set<string>();
  const out: HomeItem[] = [];
  for (const r of rows) {
    if (!r || typeof r.key !== 'string' || seen.has(r.key)) continue;
    seen.add(r.key);
    if (r.visible === false) continue;
    if ((DEFAULT_HOME_ORDER as string[]).includes(r.key)) out.push({ kind: 'section', key: r.key as HomeSectionKey });
    else if (r.key.startsWith(HOME_BLOCK_KEY_PREFIX)) {
      const b = shown.get(r.key.slice(HOME_BLOCK_KEY_PREFIX.length));
      if (b) out.push({ kind: 'block', block: b });
    }
  }
  for (const k of DEFAULT_HOME_ORDER) if (!seen.has(k)) out.push({ kind: 'section', key: k });
  for (const b of shown.values()) if (!seen.has(`${HOME_BLOCK_KEY_PREFIX}${b.id}`)) out.push({ kind: 'block', block: b });
  return out;
}

/** 비율 → Tailwind 클래스 (auto 는 원본 비율) */
export const RATIO_CLASS: Record<string, string> = {
  '1:1': 'aspect-square', '4:3': 'aspect-[4/3]', '3:2': 'aspect-[3/2]', '16:9': 'aspect-video', '21:9': 'aspect-[21/9]',
  '3:4': 'aspect-[3/4]', '2:3': 'aspect-[2/3]', '9:16': 'aspect-[9/16]',
};

/** 열 수 → 반응형 그리드 클래스 (Tailwind 가 찾을 수 있게 전체 문자열로 둔다) */
const DESKTOP_COLS: Record<number, string> = {
  1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 5: 'md:grid-cols-5', 6: 'md:grid-cols-6', 7: 'md:grid-cols-7', 8: 'md:grid-cols-8',
};
const MOBILE_COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' };

export function gridCols(columns: number | undefined, mobile: number | undefined, fallback = 3): string {
  const d = Math.min(8, Math.max(1, Math.round(columns ?? fallback)));
  const m = Math.min(3, Math.max(1, Math.round(mobile ?? 1)));
  // 태블릿은 모바일·데스크톱 중간
  const t = Math.min(d, Math.max(m, 2));
  const TABLET: Record<number, string> = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' };
  return `${MOBILE_COLS[m]} ${TABLET[Math.min(4, t)]} ${DESKTOP_COLS[d]}`;
}

/** 블록 이미지 목록에서 주소가 있는 항목만 */
export function blockImages(list: BlockImage[] | undefined): (BlockImage & { url: string })[] {
  return (list ?? []).filter((i): i is BlockImage & { url: string } => !!i && typeof i.url === 'string' && i.url.length > 0);
}
