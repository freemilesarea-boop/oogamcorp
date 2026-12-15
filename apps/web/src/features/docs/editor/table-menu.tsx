'use client';
import { BubbleMenu, findParentNodeClosestToPos, type Editor } from '@tiptap/react';
import {
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Columns2, Merge, PaintBucket, Rows2, Split, Table2, Trash2,
} from 'lucide-react';
import { useEffect, useReducer, useState } from 'react';
import { cn } from '@/lib/utils';
import type { DocColor } from '../extensions/colors';
import { ColorGrid } from './block-options';

function TBtn({ label, onClick, disabled, active, children }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn('inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 [&_svg]:size-4', active && 'bg-muted text-foreground')}
    >
      {children}
    </button>
  );
}

/** 표 안에 커서가 있을 때 표 위에 뜨는 메뉴: 행·열 추가/삭제, 머리글, 셀 병합/분할, 셀 배경색 */
export function TableMenu({ editor }: { editor: Editor }) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [colorOpen, setColorOpen] = useState(false);
  useEffect(() => {
    editor.on('selectionUpdate', rerender);
    return () => {
      editor.off('selectionUpdate', rerender);
    };
  }, [editor]);
  const c = () => editor.chain().focus();
  const can = editor.can();
  const cellBg = ((editor.getAttributes('tableCell').background ?? editor.getAttributes('tableHeader').background) as DocColor | undefined) ?? null;

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="docTableMenu"
      updateDelay={0}
      shouldShow={({ editor: ed }) => ed.isEditable && ed.isActive('table')}
      tippyOptions={{
        duration: 100,
        maxWidth: 'none',
        placement: 'top-start',
        zIndex: 55,
        onHidden: () => setColorOpen(false),
        getReferenceClientRect: () => {
          const { state, view } = editor;
          const found = findParentNodeClosestToPos(state.selection.$from, (n) => n.type.name === 'table');
          const dom = found ? (view.nodeDOM(found.pos) as HTMLElement | null) : null;
          return dom?.getBoundingClientRect() ?? new DOMRect();
        },
      }}
    >
      <div role="toolbar" aria-label="표 편집" data-testid="table-menu" className="relative flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-background p-1 shadow-lg">
        <TBtn label="위에 행 추가" onClick={() => c().addRowBefore().run()}><ArrowUpToLine /></TBtn>
        <TBtn label="아래에 행 추가" onClick={() => c().addRowAfter().run()}><ArrowDownToLine /></TBtn>
        <TBtn label="왼쪽에 열 추가" onClick={() => c().addColumnBefore().run()}><ArrowLeftToLine /></TBtn>
        <TBtn label="오른쪽에 열 추가" onClick={() => c().addColumnAfter().run()}><ArrowRightToLine /></TBtn>
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <TBtn label="행 삭제" onClick={() => c().deleteRow().run()}><Rows2 /></TBtn>
        <TBtn label="열 삭제" onClick={() => c().deleteColumn().run()}><Columns2 /></TBtn>
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <TBtn label="머리글 행 켜기/끄기" onClick={() => c().toggleHeaderRow().run()}><Table2 /></TBtn>
        <TBtn label="머리글 열 켜기/끄기" onClick={() => c().toggleHeaderColumn().run()}><span className="text-[10px] font-bold">H열</span></TBtn>
        <TBtn label="셀 병합" disabled={!can.mergeCells()} onClick={() => c().mergeCells().run()}><Merge /></TBtn>
        <TBtn label="셀 분할" disabled={!can.splitCell()} onClick={() => c().splitCell().run()}><Split /></TBtn>
        <TBtn label="셀 배경색" active={colorOpen || !!cellBg} onClick={() => setColorOpen((o) => !o)}><PaintBucket /></TBtn>
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <TBtn label="표 삭제" onClick={() => c().deleteTable().run()}><Trash2 /></TBtn>
        {colorOpen && (
          <div className="absolute left-0 top-full z-10 mt-1 w-56 rounded-lg border border-border bg-background p-1 shadow-xl">
            <ColorGrid kind="bg" label="셀 배경색" value={cellBg} onPick={(col) => { c().setCellAttribute('background', col).run(); setColorOpen(false); }} />
          </div>
        )}
      </div>
    </BubbleMenu>
  );
}
