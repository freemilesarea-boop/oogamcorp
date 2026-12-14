import Underline from '@tiptap/extension-underline';
import type { Extensions } from '@tiptap/react';
import { BlockAttributes } from './block-attrs';
import { BlockHandle, type BlockHandleOptions } from './block-handle';
import { Bookmark } from './bookmark';
import { CodeBlock } from './code-block';
import { BgColor, TextColor } from './colors';
import { Column, Columns } from './columns';
import { Embed } from './embed';
import { MathBlock, MathInline } from './math';
import { PageLink } from './page-link';
import { PasteMarkdown } from './paste-markdown';
import { TableOfContents } from './table-of-contents';

export interface EditorBlockOptions {
  /** 블록 핸들(⋮⋮) 클릭 시 블록 메뉴 (편집 모드에서만) */
  blockMenu?: BlockHandleOptions['onOpenMenu'];
  /** 링크 페이지 카드 클릭 시 이동 */
  onOpenPage?: (id: string) => void;
}

/**
 * 편집기 고도화 확장 묶음 (서식 마크·블록 색상·단·목차·수식·코드 강조·북마크·임베드·링크 페이지·마크다운 붙여넣기).
 * 서버는 스키마 비의존 변환(apps/api/src/modules/documents/ydoc.ts)이라 별도 등록 없이 저장·동시 편집이 된다.
 */
export function editorBlockExtensions(opts: EditorBlockOptions = {}): Extensions {
  const exts: Extensions = [
    Underline,
    TextColor,
    BgColor,
    BlockAttributes,
    CodeBlock,
    Columns,
    Column,
    TableOfContents,
    MathBlock,
    MathInline,
    Bookmark,
    Embed,
    PageLink.configure({ onOpenPage: opts.onOpenPage }),
    PasteMarkdown,
  ];
  if (opts.blockMenu) exts.push(BlockHandle.configure({ onOpenMenu: opts.blockMenu }));
  return exts;
}
