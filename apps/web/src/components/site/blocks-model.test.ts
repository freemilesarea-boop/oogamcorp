import { describe, expect, it } from 'vitest';
import { blockImages, blocksAt, gridCols, homeOrder, visibleBlocks } from './blocks-model';
import { orderedSections } from './home-sections';

describe('blocks-model — 공개 렌더링 순서', () => {
  it('숨김·형식이 깨진 블록은 표시하지 않는다', () => {
    expect(visibleBlocks([{ id: 'a', type: 'text' }, { id: 'b', type: 'text', visible: false }, { id: 'c', type: 'unknown-widget' }, null, 'x']).map((b) => b.id)).toEqual(['a']);
    expect(visibleBlocks(undefined)).toEqual([]);
  });

  it('슬롯별 블록 (위치가 없거나 잘못되면 마지막 슬롯)', () => {
    const blocks = [{ id: 'a', type: 'text', placement: 'afterIntro' }, { id: 'b', type: 'text' }, { id: 'c', type: 'text', placement: 'afterBody' }];
    expect(blocksAt('brands', blocks, 'afterIntro').map((b) => b.id)).toEqual(['a']);
    expect(blocksAt('brands', blocks, 'afterList').map((b) => b.id)).toEqual(['b', 'c']);
    expect(blocksAt('about', blocks, 'afterBody').map((b) => b.id)).toEqual(['c']);
  });

  it('홈: sections 에 블록을 끼워 넣고, 빠진 섹션·블록은 뒤에 붙인다 (구형 콘텐츠 호환)', () => {
    const items = homeOrder(
      [{ key: 'hero', visible: true }, { key: 'block:p', visible: true }, { key: 'intro', visible: false }, { key: 'block:hidden', visible: true }],
      [{ id: 'p', type: 'stats' }, { id: 'hidden', type: 'text', visible: false }, { id: 'tail', type: 'text' }],
    );
    expect(items.map((x) => (x.kind === 'section' ? x.key : `block:${x.block.id}`))).toEqual(['hero', 'block:p', 'business', 'brands', 'featured', 'news', 'cta', 'block:tail']);
    // 블록이 없던 이전 형식
    expect(orderedSections([{ key: 'cta', visible: true }, { key: 'hero', visible: false }])).toEqual(['cta', 'intro', 'business', 'brands', 'featured', 'news']);
    expect(orderedSections(undefined)).toEqual(['hero', 'intro', 'business', 'brands', 'featured', 'news', 'cta']);
  });

  it('열 수 → 반응형 클래스 (범위 밖 값은 보정)', () => {
    expect(gridCols(4, 2)).toBe('grid-cols-2 sm:grid-cols-2 md:grid-cols-4');
    expect(gridCols(1, 1)).toBe('grid-cols-1 sm:grid-cols-1 md:grid-cols-1');
    expect(gridCols(99, 9)).toBe('grid-cols-3 sm:grid-cols-3 md:grid-cols-8');
    expect(gridCols(undefined, undefined)).toBe('grid-cols-1 sm:grid-cols-2 md:grid-cols-3');
  });

  it('주소 없는 이미지는 건너뛴다', () => {
    expect(blockImages([{ url: 'https://x/1.webp' }, { alt: 'x' }, { url: '' }]).length).toBe(1);
  });
});
