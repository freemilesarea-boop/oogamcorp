import { CMS_BLOCK_ID_RE, CMS_BLOCK_TYPES, CMS_PAGE_PLACEMENTS, resolveCmsVideo } from '@oogam/shared';
import { describe, expect, it } from 'vitest';
import {
  BLOCK_FIELDS, blockSummary, canMove, createBlock, duplicateBlock, fromRows, moveItem, moveRow, moveRowTo, newBlockId, pageParts, supportsBlocks, toRows, type Row,
} from './block-defs';
import { cleanContent, HOME_SECTIONS } from './page-fields';

const labels = (rows: Row[]) => rows.map((r) => (r.kind === 'part' ? `#${r.key}` : String(r.block.id)));

describe('block-defs — 블록 생성', () => {
  it('모든 블록 종류에 편집 필드와 기본값이 있다', () => {
    for (const t of CMS_BLOCK_TYPES) {
      expect(BLOCK_FIELDS[t]).toBeDefined();
      const b = createBlock(t, 'about', []);
      expect(b.type).toBe(t);
      expect(b.visible).toBe(true);
      expect(CMS_BLOCK_ID_RE.test(b.id as string)).toBe(true);
      expect(b.placement).toBe('afterValues'); // 마지막 슬롯
    }
  });

  it('홈 블록에는 placement 를 넣지 않는다 (sections 로 배치)', () => {
    expect(createBlock('text', 'home', [])).not.toHaveProperty('placement');
  });

  it('ID 가 겹치지 않고, 복제하면 새 ID·같은 내용', () => {
    let n = 0;
    const seq = [0.1, 0.1, 0.2];
    const id = newBlockId([newBlockId([], () => 0.1)], () => seq[n++]);
    expect(id).not.toBe(newBlockId([], () => 0.1));
    const g = createBlock('gallery', 'about', []);
    (g.images as unknown[]).push({ url: 'https://x/1.webp' });
    const d = duplicateBlock(g, [g.id as string]);
    expect(d.id).not.toBe(g.id);
    expect(d.images).toEqual(g.images);
    expect(d.images).not.toBe(g.images); // 깊은 복사
  });

  it('요약 문구', () => {
    expect(blockSummary({ type: 'gallery', heading: '사무실', images: [{}, {}], columns: 4 })).toBe('사무실 · 사진 2장 · 4열');
    expect(blockSummary({ type: 'cards', items: [{}] })).toBe('카드 1개');
  });
});

describe('block-defs — 페이지 구성 (위치)', () => {
  it('페이지 기본 요소의 슬롯이 공유 위치 정의와 같다', () => {
    for (const [key, slots] of Object.entries(CMS_PAGE_PLACEMENTS)) {
      expect(pageParts(key).map((p) => p.slot)).toEqual(slots);
    }
  });

  it('toRows/fromRows: 블록은 기본 요소 사이 위치를 유지한다', () => {
    const content = {
      heading: '회사 소개',
      blocks: [
        { id: 'a', type: 'text', placement: 'afterBody' },
        { id: 'b', type: 'gallery', placement: 'afterIntro' },
        { id: 'c', type: 'spacer' }, // 위치 없음 → 마지막
        { id: 'd', type: 'text', placement: 'nowhere' },
      ],
    };
    const rows = toRows('about', content);
    expect(labels(rows)).toEqual(['#intro', 'b', '#body', 'a', '#values', 'c', 'd']);
    const back = fromRows('about', rows, content);
    expect((back.blocks as { id: string; placement: string }[]).map((b) => `${b.id}@${b.placement}`)).toEqual(['b@afterIntro', 'a@afterBody', 'c@afterValues', 'd@afterValues']);
    expect(back.heading).toBe('회사 소개');
  });

  it('블록을 기본 요소 너머로 옮기면 위치가 바뀐다. 기본 요소·맨 위는 고정', () => {
    const content = { blocks: [{ id: 'a', type: 'text', placement: 'afterIntro' }] };
    let rows = toRows('brands', content);
    expect(labels(rows)).toEqual(['#intro', 'a', '#list']);
    expect(canMove('brands', rows, 1, -1)).toBe(false); // 상단 소개 위로는 못 감
    expect(canMove('brands', rows, 0, 1)).toBe(false); // 기본 요소는 고정
    rows = moveRow('brands', rows, 1, 1);
    expect(labels(rows)).toEqual(['#intro', '#list', 'a']);
    expect((fromRows('brands', rows, content).blocks as { placement: string }[])[0].placement).toBe('afterList');
    // 끌어서 맨 위로 놓아도 첫 기본 요소 아래
    expect(labels(moveRowTo('brands', rows, 2, 0))).toEqual(['#intro', 'a', '#list']);
    expect(moveRowTo('brands', rows, 0, 2)).toBe(rows);
  });

  it('홈: 기본 섹션과 블록이 한 목록에서 순서·표시를 가진다', () => {
    const content = {
      blocks: [{ id: 'promo', type: 'stats' }, { id: 'orphan', type: 'text', visible: false }],
      sections: [{ key: 'hero', visible: true }, { key: 'block:promo', visible: true }, { key: 'brands', visible: false }, { key: 'block:missing', visible: true }],
    };
    const rows = toRows('home', content);
    expect(labels(rows)).toEqual(['#hero', 'promo', '#brands', ...HOME_SECTIONS.map((h) => `#${h.key}`).filter((k) => !['#hero', '#brands'].includes(k)), 'orphan']);
    expect(rows.find((r) => r.kind === 'part' && r.key === 'brands')).toMatchObject({ visible: false, movable: true });
    // 섹션도 이동 가능 (맨 위 포함)
    const moved = moveRow('home', rows, 1, -1);
    expect(labels(moved).slice(0, 2)).toEqual(['promo', '#hero']);
    const back = fromRows('home', moved, content);
    expect((back.sections as { key: string }[]).slice(0, 3).map((s) => s.key)).toEqual(['block:promo', 'hero', 'brands']);
    expect((back.sections as { key: string; visible: boolean }[]).find((s) => s.key === 'block:orphan')?.visible).toBe(false);
    expect((back.blocks as { id: string }[]).map((b) => b.id)).toEqual(['promo', 'orphan']);
  });

  it('cleanContent 후에도 블록 구조(빈 배열·숫자·false)가 유지된다', () => {
    const g = { ...createBlock('gallery', 'about', []), heading: '', lightbox: false };
    const cleaned = cleanContent({ blocks: [g] }) as { blocks: Record<string, unknown>[] };
    expect(cleaned.blocks[0]).not.toHaveProperty('heading');
    expect(cleaned.blocks[0].images).toEqual([]);
    expect(cleaned.blocks[0].columns).toBe(3);
    expect(cleaned.blocks[0].lightbox).toBe(false);
  });

  it('moveItem: 갤러리 이미지 순서 변경', () => {
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});

describe('block-defs — 기본 구성 숨기기', () => {
  it('toRows 는 hiddenParts 를 읽고 fromRows 는 숨긴 요소만 저장한다', () => {
    const content = { heading: 'x', hiddenParts: ['body'], blocks: [] };
    const rows = toRows('about', content);
    expect(rows.map((r) => (r.kind === 'part' ? `${r.key}:${r.visible}` : 'block'))).toEqual(['intro:true', 'body:false', 'values:true']);
    const toggled = rows.map((r) => (r.kind === 'part' && r.key === 'values' ? { ...r, visible: false } : r));
    expect(fromRows('about', toggled, content).hiddenParts).toEqual(['body', 'values']);
    const shown = rows.map((r) => (r.kind === 'part' ? { ...r, visible: true } : r));
    expect(fromRows('about', shown, content)).not.toHaveProperty('hiddenParts');
  });
});

describe('resolveCmsVideo — 영상 허용 목록', () => {
  it('YouTube·Vimeo 만 허용 임베드 주소로 바꾼다', () => {
    expect(resolveCmsVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(resolveCmsVideo('https://youtu.be/dQw4w9WgXcQ?t=42')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42');
    expect(resolveCmsVideo('https://vimeo.com/123456789')?.src).toBe('https://player.vimeo.com/video/123456789');
    expect(resolveCmsVideo('https://evil.example.com/embed/x')).toBeNull();
    expect(resolveCmsVideo('javascript:alert(1)')).toBeNull();
    expect(resolveCmsVideo('https://www.youtube.com/watch?v=<script>')).toBeNull();
  });
});

describe('사업 영역 상세 페이지 구성', () => {
  it('기본 구성 요소마다 블록 위치(슬롯)가 있다', () => {
    const parts = pageParts('businessDetail');
    expect(parts.map((p) => p.key)).toEqual(['intro', 'image', 'body', 'gallery', 'cta', 'others']);
    expect(parts.every((p) => !!p.slot)).toBe(true);
    expect(supportsBlocks('businessDetail')).toBe(true);
  });
});

describe('게시물 상세 페이지 구성', () => {
  it('채용·뉴스 상세의 기본 구성 요소마다 블록 위치가 있다', () => {
    expect(pageParts('careerDetail').map((p) => p.key)).toEqual(['header', 'body', 'gallery']);
    expect(pageParts('newsDetail').map((p) => p.key)).toEqual(['header', 'cover', 'body', 'gallery']);
    expect([...pageParts('careerDetail'), ...pageParts('newsDetail')].every((p) => !!p.slot)).toBe(true);
  });
});
