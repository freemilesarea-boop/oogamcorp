import { Extension } from '@tiptap/react';
import { isBlockColor } from './colors';

/** 블록 색상(글자/배경)을 지정할 수 있는 블록 */
export const COLORABLE_BLOCKS = ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'callout', 'toggle'];

/** 블록 링크(앵커) id 를 가질 수 있는 블록 — 링크 복사 시에만 id 를 부여한다(문서 크기·동시 편집 부담 최소화) */
export const ANCHORABLE_BLOCKS = [
  ...COLORABLE_BLOCKS, 'codeBlock', 'horizontalRule', 'image', 'table', 'fileAttachment',
  'columns', 'mathBlock', 'bookmark', 'embed', 'pageLink', 'tableOfContents',
];

export const BLOCK_ANCHOR_PREFIX = 'blk-';
const ID_RE = /^[a-z0-9]{6,16}$/;

export function newBlockId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

/**
 * 공통 블록 속성:
 * - blockColor: 'red' | 'red_background' … (노션 블록 색상)
 * - blockId: 블록 링크용 앵커 (#blk-xxxx)
 */
export const BlockAttributes = Extension.create({
  name: 'blockAttributes',
  addGlobalAttributes() {
    return [
      {
        types: COLORABLE_BLOCKS,
        attributes: {
          blockColor: {
            default: null,
            parseHTML: (el) => {
              const v = el.getAttribute('data-block-color');
              return isBlockColor(v) ? v : null;
            },
            renderHTML: (attrs) => (isBlockColor(attrs.blockColor) ? { 'data-block-color': attrs.blockColor } : {}),
          },
        },
      },
      {
        types: ANCHORABLE_BLOCKS,
        attributes: {
          blockId: {
            default: null,
            // 붙여넣기한 HTML 의 id 는 가져오지 않는다 (중복 앵커 방지)
            parseHTML: () => null,
            renderHTML: (attrs) => (typeof attrs.blockId === 'string' && ID_RE.test(attrs.blockId) ? { id: `${BLOCK_ANCHOR_PREFIX}${attrs.blockId}` } : {}),
          },
        },
      },
    ];
  },
});

/** 커스텀 NodeView 는 renderHTML 을 거치지 않으므로 공통 블록 속성을 직접 반영한다 */
export function applyBlockDomAttrs(dom: HTMLElement, attrs: Record<string, unknown>): void {
  if (isBlockColor(attrs.blockColor)) dom.setAttribute('data-block-color', attrs.blockColor);
  else dom.removeAttribute('data-block-color');
  if (typeof attrs.blockId === 'string' && ID_RE.test(attrs.blockId)) dom.id = `${BLOCK_ANCHOR_PREFIX}${attrs.blockId}`;
  else dom.removeAttribute('id');
}
