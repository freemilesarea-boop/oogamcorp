'use client';
import type { Editor } from '@tiptap/react';
import { ArrowDown, ArrowUp, ChevronRight, Copy, Link as LinkIcon, Palette, Repeat2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { BLOCK_ANCHOR_PREFIX } from '../extensions/block-attrs';
import { blockUnitAt, deleteBlock, duplicateBlock, ensureBlockId, moveBlock, setBlockColor, turnInto, type BlockUnit, type TurnInto } from '../extensions/block-utils';
import type { DocColor } from '../extensions/colors';
import { ColorGrid, TurnIntoList } from './block-options';

export interface BlockMenuState {
  pos: number;
  anchor: { left: number; top: number; bottom: number };
}

const TEXT_TYPES = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote', 'callout', 'toggle', 'codeBlock']);

/** 블록 핸들(⋮⋮) 클릭 시 메뉴: 삭제·복제·전환·색상·링크 복사·위/아래로 이동 */
export function BlockMenu({ editor, state, onClose }: { editor: Editor; state: BlockMenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<'turn' | 'color' | null>(null);
  const unit: BlockUnit | null = blockUnitAt(editor.state.doc, state.pos, true);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        editor.commands.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [editor, onClose]);

  if (!unit) return null;
  const run = (fn: (u: BlockUnit) => void) => () => {
    fn(unit);
    onClose();
    editor.view.focus();
  };
  const canText = TEXT_TYPES.has(unit.node.type.name);
  const canColor = 'blockColor' in unit.node.attrs;
  const blockColor = (unit.node.attrs.blockColor as string | null) ?? null;
  const textColor = blockColor && !blockColor.endsWith('_background') ? (blockColor as DocColor) : null;
  const bgColor = blockColor?.endsWith('_background') ? (blockColor.replace('_background', '') as DocColor) : null;

  const top = Math.min(state.anchor.bottom + 4, window.innerHeight - 380);
  const left = Math.min(state.anchor.left, window.innerWidth - 248);

  const item = (label: string, icon: React.ReactNode, onClick: () => void, opts: { hint?: string; danger?: boolean; testId?: string; sub?: boolean } = {}) => (
    <button
      type="button"
      role="menuitem"
      data-testid={opts.testId}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none [&_svg]:size-4', opts.danger && 'text-red-600 dark:text-red-400')}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {opts.hint && <span className="text-[11px] text-muted-foreground">{opts.hint}</span>}
      {opts.sub && <ChevronRight className="!size-3.5 text-muted-foreground" />}
    </button>
  );

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="블록 메뉴"
      data-testid="block-menu"
      className="fixed z-[80] w-60 rounded-lg border border-border bg-background p-1 shadow-xl"
      style={{ top: Math.max(8, top), left: Math.max(8, left) }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      {panel === 'turn' ? (
        <TurnIntoList
          onPick={(t: TurnInto) => {
            const tr = turnInto(editor.state, unit, t);
            if (tr) editor.view.dispatch(tr);
            else toast.error('이 블록은 바꿀 수 없습니다.');
            onClose();
            editor.view.focus();
          }}
        />
      ) : panel === 'color' ? (
        <>
          <ColorGrid kind="text" label="글자색" value={textColor} onPick={(c) => { editor.view.dispatch(setBlockColor(editor.state.tr, unit, c)); onClose(); }} />
          <ColorGrid kind="bg" label="배경색" value={bgColor} onPick={(c) => { editor.view.dispatch(setBlockColor(editor.state.tr, unit, c ? `${c}_background` : null)); onClose(); }} />
        </>
      ) : (
        <>
          {canText && item('전환', <Repeat2 />, () => setPanel('turn'), { sub: true, testId: 'block-menu-turn' })}
          {canColor && item('색상', <Palette />, () => setPanel('color'), { sub: true, testId: 'block-menu-color' })}
          {item('복제', <Copy />, run((u) => editor.view.dispatch(duplicateBlock(editor.state.tr, u))), { hint: 'Ctrl+D', testId: 'block-menu-duplicate' })}
          {item('위로 이동', <ArrowUp />, run((u) => {
            const tr = editor.state.tr;
            if (moveBlock(tr, u, -1) !== null) editor.view.dispatch(tr.scrollIntoView());
          }), { hint: 'Alt+Shift+↑' })}
          {item('아래로 이동', <ArrowDown />, run((u) => {
            const tr = editor.state.tr;
            if (moveBlock(tr, u, 1) !== null) editor.view.dispatch(tr.scrollIntoView());
          }), { hint: 'Alt+Shift+↓' })}
          {item('블록 링크 복사', <LinkIcon />, run((u) => {
            const id = ensureBlockId(editor, u);
            const url = `${window.location.origin}${window.location.pathname}${id ? `#${BLOCK_ANCHOR_PREFIX}${id}` : ''}`;
            void navigator.clipboard?.writeText(url).then(() => toast.success('블록 링크를 복사했습니다.'), () => toast.error('복사하지 못했습니다.'));
          }), { testId: 'block-menu-link' })}
          <div className="my-1 h-px bg-border" />
          {item('삭제', <Trash2 />, run((u) => editor.view.dispatch(deleteBlock(editor.state.tr, u))), { danger: true, hint: 'Del', testId: 'block-menu-delete' })}
        </>
      )}
    </div>
  );
}
