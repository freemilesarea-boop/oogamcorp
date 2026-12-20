/**
 * 페이지 빌더 편집기 — 블록 기본값·필드 정의·페이지 구성(기본 구성 요소 + 블록) 변환 (순수 함수, vitest 대상).
 * 저장 형식은 API page-schemas.ts BLOCK_FIELDS 와 같다.
 */
import {
  CMS_BLOCK_LABELS, CMS_BLOCK_TYPES, CMS_MAX_BLOCKS, CMS_MAX_GALLERY_IMAGES, CMS_PAGE_PLACEMENTS, HOME_BLOCK_KEY_PREFIX, blockPlacement, isPagePartHidden,
  type CmsBlockType,
} from '@oogam/shared';
import { HOME_SECTIONS } from './page-fields';

type Obj = Record<string, unknown>;

export { CMS_BLOCK_LABELS, CMS_BLOCK_TYPES, CMS_MAX_BLOCKS, CMS_MAX_GALLERY_IMAGES };

/** 블록 추가 팔레트 설명 */
export const BLOCK_DESCRIPTIONS: Record<CmsBlockType, string> = {
  imageText: '사진 한 장과 글 — 사진 위치(왼쪽·오른쪽·위·아래·배경) 선택',
  gallery: '사진 여러 장 — 열 수·비율·간격·설명, 클릭 시 크게 보기',
  cards: '카드 여러 개 — 사진/아이콘·제목·설명·링크',
  text: '마크다운 글 (제목·목록·굵게·링크)',
  stats: '큰 숫자와 설명 (예: 120+ 프로젝트)',
  quote: '인용문·강조 문구',
  cta: '안내 문구와 버튼 (최대 3개)',
  logos: '파트너·고객사 로고 여러 개',
  video: 'YouTube·Vimeo 영상 주소',
  html: '직접 만든 HTML 파일을 첨부하면 그대로 표시 — 움직이는 화면·애니메이션',
  spacer: '빈 여백 또는 구분선',
};

/** 페이지 기본 구성 요소 (블록 사이에 고정 위치로 표시). slot = 그 요소 바로 다음 블록 위치 */
export interface PagePart {
  key: string;
  label: string;
  slot: string;
}

const PARTS: Record<string, [string, string][]> = {
  about: [['intro', '상단 소개 (제목·리드·대표 이미지)'], ['body', '본문'], ['values', '핵심 가치']],
  business: [['intro', '상단 소개'], ['body', '본문'], ['list', '사업 영역 카드'], ['cta', '문의 안내 띠']],
  brands: [['intro', '상단 소개'], ['list', '브랜드 목록']],
  portfolio: [['intro', '상단 소개'], ['list', '프로젝트 목록']],
  news: [['intro', '상단 소개'], ['list', '뉴스 목록']],
  careers: [['intro', '상단 소개'], ['body', '본문'], ['list', '채용 공고 목록']],
  contact: [['intro', '상단 소개'], ['form', '연락처·문의 양식']],
  privacy: [['intro', '제목'], ['body', '본문']],
  terms: [['intro', '제목'], ['body', '본문']],
  careerDetail: [['header', '상단 (제목·근무 조건)'], ['body', '본문·지원하기 버튼'], ['gallery', '추가 이미지']],
  newsDetail: [['header', '상단 (분류·날짜·제목·요약)'], ['cover', '커버 이미지'], ['body', '본문'], ['gallery', '추가 이미지']],
  businessDetail: [['intro', '상단 소개 (제목·요약·하는 일)'], ['image', '대표 이미지'], ['body', '상세 본문'], ['gallery', '추가 이미지'], ['cta', '문의 안내 띠'], ['others', '다른 사업 영역']],
};

/** 페이지별 기본 구성 요소 (홈은 HOME_SECTIONS — 순서·표시 변경 가능) */
export function pageParts(pageKey: string): PagePart[] {
  const slots = CMS_PAGE_PLACEMENTS[pageKey] ?? [];
  return (PARTS[pageKey] ?? []).map(([key, label], i) => ({ key, label, slot: slots[i] }));
}

export function supportsBlocks(pageKey: string): boolean {
  return pageKey === 'home' || !!CMS_PAGE_PLACEMENTS[pageKey];
}

/** 슬롯 이름 → 편집기 표시용 설명 */
export function placementLabel(pageKey: string, slot: string): string {
  const part = pageParts(pageKey).find((p) => p.slot === slot);
  return part ? `${part.label} 다음` : slot;
}

// ───────────── 블록 생성 ─────────────

/** 페이지 안에서 겹치지 않는 블록 ID */
export function newBlockId(existing: Iterable<string>, rand: () => number = Math.random): string {
  const used = new Set(existing);
  for (;;) {
    const id = `b-${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;
    if (!used.has(id)) return id;
  }
}

const DEFAULTS: Record<CmsBlockType, Obj> = {
  imageText: { imagePosition: 'left', imageSize: 'md', ratio: '4:3', textAlign: 'left' },
  gallery: { images: [], columns: 3, mobileColumns: 1, ratio: '4:3', gap: 'md', lightbox: true },
  cards: { items: [{}, {}, {}], columns: 3, mobileColumns: 1, ratio: '4:3', cardStyle: 'bordered' },
  text: { textAlign: 'left' },
  stats: { items: [{}, {}, {}], columns: 3, mobileColumns: 2 },
  quote: { size: 'lg' },
  cta: { buttons: [{ label: '문의하기', href: '/contact', style: 'primary' }] },
  logos: { items: [], columns: 6, grayscale: true },
  video: { ratio: '16:9' },
  html: { width: 'full', padding: 'none', heightMode: 'auto' },
  spacer: { size: 'md', divider: false },
};

/** 새 블록 (페이지 마지막 위치, 표시 상태) */
export function createBlock(type: CmsBlockType, pageKey: string, existingIds: Iterable<string>, placement?: string): Obj {
  const block: Obj = { id: newBlockId(existingIds), type, visible: true, ...structuredClone(DEFAULTS[type]) };
  const slot = blockPlacement(pageKey, placement);
  if (pageKey !== 'home' && slot) block.placement = slot;
  return block;
}

/** 블록 복제 (새 ID, 바로 아래에 배치) */
export function duplicateBlock(block: Obj, existingIds: Iterable<string>): Obj {
  return { ...structuredClone(block), id: newBlockId(existingIds) };
}

// ───────────── 페이지 구성 (기본 구성 요소 + 블록) ─────────────

export type Row =
  | { kind: 'part'; key: string; label: string; visible: boolean; movable: boolean }
  | { kind: 'block'; block: Obj };

const blocksOf = (content: Obj): Obj[] =>
  Array.isArray(content.blocks) ? (content.blocks as Obj[]).filter((b) => b && typeof b === 'object' && typeof b.id === 'string') : [];

/** 저장된 content → 편집기 행 목록 */
export function toRows(pageKey: string, content: Obj): Row[] {
  const blocks = blocksOf(content);
  if (pageKey === 'home') {
    const byId = new Map(blocks.map((b) => [b.id as string, b]));
    const rows: Row[] = [];
    const seen = new Set<string>();
    const saved = Array.isArray(content.sections) ? (content.sections as Obj[]) : [];
    for (const s of saved) {
      const key = typeof s?.key === 'string' ? s.key : '';
      if (!key || seen.has(key)) continue;
      const section = HOME_SECTIONS.find((h) => h.key === key);
      if (section) {
        seen.add(key);
        rows.push({ kind: 'part', key, label: section.label, visible: s.visible !== false, movable: true });
      } else if (key.startsWith(HOME_BLOCK_KEY_PREFIX) && byId.has(key.slice(HOME_BLOCK_KEY_PREFIX.length))) {
        seen.add(key);
        rows.push({ kind: 'block', block: byId.get(key.slice(HOME_BLOCK_KEY_PREFIX.length))! });
      }
    }
    for (const h of HOME_SECTIONS) if (!seen.has(h.key)) rows.push({ kind: 'part', key: h.key, label: h.label, visible: true, movable: true });
    for (const b of blocks) if (!seen.has(`${HOME_BLOCK_KEY_PREFIX}${b.id}`)) rows.push({ kind: 'block', block: b });
    return rows;
  }
  const parts = pageParts(pageKey);
  const rows: Row[] = [];
  for (const p of parts) {
    rows.push({ kind: 'part', key: p.key, label: p.label, visible: !isPagePartHidden(content, p.key), movable: false });
    for (const b of blocks) if (blockPlacement(pageKey, b.placement) === p.slot) rows.push({ kind: 'block', block: b });
  }
  return rows;
}

/** 편집기 행 목록 → content (블록 순서·위치, 홈은 sections 순서까지) */
export function fromRows(pageKey: string, rows: Row[], content: Obj): Obj {
  if (pageKey === 'home') {
    const blocks = rows.flatMap((r) => (r.kind === 'block' ? [r.block] : []));
    const sections = rows.map((r) =>
      r.kind === 'part' ? { key: r.key, visible: r.visible } : { key: `${HOME_BLOCK_KEY_PREFIX}${r.block.id as string}`, visible: r.block.visible !== false },
    );
    return { ...content, blocks, sections };
  }
  const parts = pageParts(pageKey);
  let slot = parts[0]?.slot;
  const blocks: Obj[] = [];
  for (const r of rows) {
    if (r.kind === 'part') slot = parts.find((p) => p.key === r.key)?.slot ?? slot;
    else blocks.push({ ...r.block, placement: slot });
  }
  // 숨긴 기본 구성 요소 (공개 사이트에서 빠짐). 하나도 없으면 필드를 남기지 않는다
  const hiddenParts = rows.flatMap((r) => (r.kind === 'part' && !r.visible ? [r.key] : []));
  const rest: Obj = { ...content };
  delete rest.hiddenParts;
  return hiddenParts.length ? { ...rest, blocks, hiddenParts } : { ...rest, blocks };
}

/** 행 이동 가능 여부 — 블록은 어디로든(첫 기본 요소 위 제외), 홈 섹션은 자유, 다른 페이지 기본 요소는 고정 */
export function canMove(pageKey: string, rows: Row[], i: number, d: -1 | 1): boolean {
  const j = i + d;
  if (j < 0 || j >= rows.length) return false;
  const row = rows[i];
  if (row.kind === 'part' && !row.movable) return false;
  if (pageKey !== 'home' && j === 0) return false;
  return true;
}

export function moveRow(pageKey: string, rows: Row[], i: number, d: -1 | 1): Row[] {
  if (!canMove(pageKey, rows, i, d)) return rows;
  const next = [...rows];
  [next[i], next[i + d]] = [next[i + d], next[i]];
  return next;
}

/** 끌어서 놓기: from 행을 to 위치로 (다른 페이지의 기본 요소는 움직이지 않음, 첫 요소 위로는 못 감) */
export function moveRowTo(pageKey: string, rows: Row[], from: number, to: number): Row[] {
  const row = rows[from];
  if (!row || from === to) return rows;
  if (row.kind === 'part' && !row.movable) return rows;
  const next = [...rows];
  next.splice(from, 1);
  const min = pageKey === 'home' ? 0 : 1;
  next.splice(Math.max(min, Math.min(to, next.length)), 0, row);
  return next;
}

/** 목록 안 항목 이동 (갤러리 이미지·카드 등) */
export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= arr.length || to < 0 || to >= arr.length) return arr;
  const next = [...arr];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/** 블록 목록 표시용 한 줄 요약 */
export function blockSummary(block: Obj): string {
  const type = block.type as CmsBlockType;
  const head = typeof block.heading === 'string' && block.heading ? block.heading : '';
  const count = (k: string) => (Array.isArray(block[k]) ? (block[k] as unknown[]).length : 0);
  const extra =
    type === 'gallery' ? `사진 ${count('images')}장 · ${block.columns ?? 3}열`
      : type === 'cards' ? `카드 ${count('items')}개`
      : type === 'stats' ? `항목 ${count('items')}개`
      : type === 'logos' ? `로고 ${count('items')}개`
      : type === 'cta' ? `버튼 ${count('buttons')}개`
      : type === 'quote' && typeof block.quote === 'string' ? block.quote.slice(0, 30)
      : type === 'text' && typeof block.body === 'string' ? block.body.replace(/\s+/g, ' ').slice(0, 30)
      : type === 'html' ? (typeof block.html === 'string' && block.html ? `HTML ${(block.html.length / 1000).toFixed(1)}KB` : 'HTML 파일 없음')
      : '';
  return [head, extra].filter(Boolean).join(' · ');
}

// ───────────── 블록 필드 정의 ─────────────

export type Opt = [value: string, label: string];

export type BlockField =
  | { name: string; label: string; kind: 'text' | 'textarea' | 'markdown' | 'link' | 'image' | 'video'; max?: number; hint?: string }
  | { name: string; label: string; kind: 'html'; hint?: string }
  | { name: string; label: string; kind: 'px'; min: number; max: number; hint?: string }
  | { name: string; label: string; kind: 'select'; options: Opt[]; hint?: string }
  | { name: string; label: string; kind: 'number'; min: number; max: number; hint?: string }
  | { name: string; label: string; kind: 'bool'; hint?: string; defaultOn?: boolean }
  | { name: string; label: string; kind: 'images'; max: number; hint?: string }
  | { name: string; label: string; kind: 'items'; itemLabel: string; max: number; fields: BlockField[]; hint?: string };

const RATIO_OPTS: Opt[] = [['auto', '원본 비율'], ['1:1', '1:1 정사각형'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9 와이드'], ['21:9', '21:9 시네마'], ['3:4', '3:4 세로'], ['2:3', '2:3 세로'], ['9:16', '9:16 세로']];
const ALIGN_OPTS: Opt[] = [['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']];
const cols = (label = '열 수 (PC)', min = 1, max = 6): BlockField => ({ name: 'columns', label, kind: 'number', min, max });
const mcols: BlockField = { name: 'mobileColumns', label: '열 수 (모바일)', kind: 'number', min: 1, max: 3 };

export const BLOCK_FIELDS: Record<CmsBlockType, BlockField[]> = {
  imageText: [
    { name: 'image', label: '사진', kind: 'image' },
    { name: 'alt', label: '사진 설명 (대체 텍스트)', kind: 'text', max: 300, hint: '화면 낭독기·검색엔진용. 비우면 업로드 시 입력한 설명' },
    { name: 'imagePosition', label: '사진 위치', kind: 'select', options: [['left', '왼쪽'], ['right', '오른쪽'], ['top', '위'], ['bottom', '아래'], ['background', '배경 (글 뒤)']] },
    { name: 'imageSize', label: '사진 크기 (왼쪽·오른쪽일 때)', kind: 'select', options: [['sm', '작게 (1/3)'], ['md', '보통 (1/2)'], ['lg', '크게 (2/3)']] },
    { name: 'ratio', label: '사진 비율', kind: 'select', options: RATIO_OPTS },
    { name: 'body', label: '본문 (마크다운)', kind: 'markdown', max: 10000 },
    { name: 'textAlign', label: '글 정렬', kind: 'select', options: ALIGN_OPTS },
    { name: 'linkLabel', label: '버튼 문구', kind: 'text', max: 60 },
    { name: 'linkHref', label: '버튼 링크', kind: 'link' },
  ],
  gallery: [
    { name: 'images', label: '사진', kind: 'images', max: CMS_MAX_GALLERY_IMAGES, hint: `최대 ${CMS_MAX_GALLERY_IMAGES}장 · 여러 장을 한 번에 올릴 수 있습니다 · 끌어서 순서 변경` },
    cols(), mcols,
    { name: 'ratio', label: '사진 비율', kind: 'select', options: RATIO_OPTS },
    { name: 'gap', label: '사진 간격', kind: 'select', options: [['none', '없음'], ['sm', '좁게'], ['md', '보통'], ['lg', '넓게']] },
    { name: 'lightbox', label: '클릭하면 크게 보기', kind: 'bool', defaultOn: true },
  ],
  cards: [
    {
      name: 'items', label: '카드', kind: 'items', itemLabel: '카드', max: 24, fields: [
        { name: 'image', label: '사진 (선택)', kind: 'image' },
        { name: 'alt', label: '사진 설명', kind: 'text', max: 300 },
        { name: 'icon', label: '아이콘 (사진이 없을 때, 이모지 1자)', kind: 'text', max: 8 },
        { name: 'title', label: '제목', kind: 'text', max: 120 },
        { name: 'body', label: '설명', kind: 'textarea', max: 1000 },
        { name: 'href', label: '링크 (선택)', kind: 'link' },
        { name: 'linkLabel', label: '링크 문구', kind: 'text', max: 60 },
      ],
    },
    cols(), mcols,
    { name: 'cardStyle', label: '카드 모양', kind: 'select', options: [['plain', '기본 (테두리 없음)'], ['bordered', '테두리'], ['filled', '배경색'], ['overlay', '사진 위 글자']] },
    { name: 'ratio', label: '사진 비율', kind: 'select', options: RATIO_OPTS.filter(([v]) => v !== 'auto') },
  ],
  text: [
    { name: 'body', label: '본문 (마크다운)', kind: 'markdown', max: 20000 },
    { name: 'textAlign', label: '정렬', kind: 'select', options: ALIGN_OPTS },
  ],
  stats: [
    {
      name: 'items', label: '숫자', kind: 'items', itemLabel: '항목', max: 12, fields: [
        { name: 'value', label: '숫자', kind: 'text', max: 40, hint: '예: 120+' },
        { name: 'label', label: '이름', kind: 'text', max: 120 },
        { name: 'body', label: '설명 (선택)', kind: 'text', max: 300 },
      ],
    },
    cols(), mcols,
  ],
  quote: [
    { name: 'quote', label: '인용문', kind: 'textarea', max: 2000 },
    { name: 'author', label: '말한 사람', kind: 'text', max: 120 },
    { name: 'role', label: '직함·소속', kind: 'text', max: 120 },
    { name: 'size', label: '글자 크기', kind: 'select', options: [['md', '보통'], ['lg', '크게']] },
  ],
  cta: [
    { name: 'body', label: '안내 문구', kind: 'textarea', max: 1000 },
    {
      name: 'buttons', label: '버튼', kind: 'items', itemLabel: '버튼', max: 3, fields: [
        { name: 'label', label: '문구', kind: 'text', max: 60 },
        { name: 'href', label: '링크', kind: 'link' },
        { name: 'style', label: '모양', kind: 'select', options: [['primary', '강조'], ['secondary', '보조']] },
      ],
    },
  ],
  logos: [
    {
      name: 'items', label: '로고', kind: 'items', itemLabel: '로고', max: 40, fields: [
        { name: 'url', label: '로고 이미지', kind: 'image' },
        { name: 'alt', label: '회사명 (대체 텍스트)', kind: 'text', max: 300 },
        { name: 'href', label: '링크 (선택)', kind: 'link' },
      ],
    },
    cols('한 줄 로고 수 (PC)', 2, 8),
    { name: 'grayscale', label: '흑백으로 표시 (마우스를 올리면 컬러)', kind: 'bool', defaultOn: true },
  ],
  video: [
    { name: 'url', label: '영상 주소', kind: 'video', hint: 'YouTube(youtube.com·youtu.be) 또는 Vimeo 주소만 가능' },
    { name: 'caption', label: '설명', kind: 'text', max: 300 },
    { name: 'ratio', label: '화면 비율', kind: 'select', options: [['16:9', '16:9'], ['4:3', '4:3'], ['1:1', '1:1'], ['9:16', '9:16 세로'], ['21:9', '21:9']] },
  ],
  html: [
    { name: 'html', label: 'HTML 파일', kind: 'html', hint: '.html 파일 하나에 CSS·자바스크립트를 함께 넣어 주세요. 최대 10MB(10,000,000바이트)까지 올릴 수 있습니다. 이미지는 https 주소(미디어에 올린 이미지 주소 등)로 넣으면 됩니다.' },
    { name: 'heightMode', label: '높이', kind: 'select', options: [['auto', '내용에 맞춤'], ['screen', '화면 높이만큼 (꽉 찬 화면)'], ['fixed', '직접 지정']] },
    { name: 'height', label: '높이 (PC, px)', kind: 'px', min: 80, max: 4000, hint: '높이 "직접 지정"일 때' },
    { name: 'mobileHeight', label: '높이 (모바일, px)', kind: 'px', min: 80, max: 4000, hint: '비우면 PC 높이' },
    { name: 'title', label: '화면 설명 (선택)', kind: 'text', max: 120, hint: '화면 읽기 프로그램용 이름' },
  ],
  spacer: [
    { name: 'size', label: '여백 크기', kind: 'select', options: [['sm', '작게'], ['md', '보통'], ['lg', '크게'], ['xl', '아주 크게']] },
    { name: 'divider', label: '가운데 구분선', kind: 'bool' },
  ],
};

/** 모든 블록 공통: 머리말 */
export const HEADER_FIELDS: BlockField[] = [
  { name: 'label', label: '작은 라벨 (선택)', kind: 'text', max: 80, hint: '예: Our Space' },
  { name: 'heading', label: '제목 (선택)', kind: 'text', max: 200 },
  { name: 'lead', label: '소개 문구 (선택)', kind: 'textarea', max: 1000 },
  { name: 'headerAlign', label: '제목 정렬', kind: 'select', options: ALIGN_OPTS },
];

/** 모든 블록 공통: 레이아웃 */
export const LAYOUT_FIELDS: BlockField[] = [
  { name: 'bg', label: '배경', kind: 'select', options: [['none', '없음 (흰색)'], ['light', '밝은 회색'], ['dark', '검정'], ['brand', '포인트 컬러']] },
  { name: 'width', label: '너비', kind: 'select', options: [['narrow', '좁게 (글 읽기용)'], ['normal', '보통'], ['wide', '넓게'], ['full', '화면 가득']] },
  { name: 'padding', label: '위아래 여백', kind: 'select', options: [['none', '없음'], ['sm', '작게'], ['md', '보통'], ['lg', '크게']] },
  { name: 'anchor', label: '앵커 ID (선택)', kind: 'text', max: 40, hint: '영문 소문자·숫자·하이픈. 링크에 #앵커 로 이 블록으로 바로 이동' },
];
