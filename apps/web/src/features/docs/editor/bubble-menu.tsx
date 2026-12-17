'use client';
import { BubbleMenu, type Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Baseline, Bold, ChevronDown, Code, Italic, Link2, Strikethrough, Underline as UnderlineIcon } from 'lucide-react';
import { useEffect, useReducer, useState } from 'react';
import { cn } from '@/lib/utils';
import { selectionUnit, turnInto, type TurnInto } from '../extensions/block-utils';
import type { DocColor } from '../extensions/colors';
import { ColorGrid, TURN_INTO_OPTIONS, TurnIntoList } from './block-options';
import { bubbleMenuExtras } from './bubble-menu-registry';

function Btn({ label, active, onClick, children, testId }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      data-testid={testId}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn('inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4', active && 'bg-muted text-foreground')}
    >
      {children}
    </button>
  );
}

/** 현재 블록 형식 (전환 버튼 표시용) */
function currentKind(editor: Editor): TurnInto {
  if (editor.isActive('heading', { level: 1 })) return 'h1';
  if (editor.isActive('heading', { level: 2 })) return 'h2';
  if (editor.isActive('heading', { level: 3 })) return 'h3';
  if (editor.isActive('taskList')) return 'task';
  if (editor.isActive('orderedList')) return 'ordered';
  if (editor.isActive('bulletList')) return 'bullet';
  for (const lv of [1, 2, 3] as const) if (editor.isActive('toggle', { level: lv })) return `toggle${lv}`;
  if (editor.isActive('toggle')) return 'toggle';
  if (editor.isActive('callout')) return 'callout';
  if (editor.isActive('blockquote')) return 'quote';
  if (editor.isActive('codeBlock')) return 'code';
  return 'text';
}

/**
 * 선택 영역 서식 메뉴 (노션식 플로팅 메뉴).
 * 굵게·기울임·밑줄·취소선·인라인 코드·링크·글자색/배경색·블록 전환 + 확장 버튼(bubbleMenuExtras).
 */
export function DocBubbleMenu({ editor, onLink }: { editor: Editor; onLink: () => void }) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [panel, setPanel] = useState<'turn' | 'color' | null>(null);
  useEffect(() => {
    const onSel = () => rerender();
    editor.on('selectionUpdate', onSel);
    editor.on('transaction', onSel);
    return () => {
      editor.off('selectionUpdate', onSel);
      editor.off('transaction', onSel);
    };
  }, [editor]);
  const c = () => editor.chain().focus();
  const kind = currentKind(editor);
  const kindLabel = TURN_INTO_OPTIONS.find((o) => o.key === kind)?.label ?? '텍스트';
  const textColor = (editor.getAttributes('textColor').color as DocColor | undefined) ?? null;
  const bgColor = (editor.getAttributes('bgColor').color as DocColor | undefined) ?? null;
  const extras = bubbleMenuExtras.filter((x) => x.isVisible?.(editor) ?? true).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));

  const applyTurn = (t: TurnInto) => {
    const unit = selectionUnit(editor.state);
    setPanel(null);
    if (!unit) return;
    const tr = turnInto(editor.state, unit, t);
    if (tr) editor.view.dispatch(tr);
    editor.view.focus();
  };

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="docBubbleMenu"
      updateDelay={120}
      tippyOptions={{ duration: 100, maxWidth: 'none', placement: 'top-start', onHidden: () => setPanel(null), zIndex: 60 }}
      shouldShow={({ editor: ed, state, from, to }) => {
        if (!ed.isEditable || from === to || !(state.selection instanceof TextSelection)) return false;
        if (ed.isActive('codeBlock')) return false;
        return state.doc.textBetween(from, to, ' ').trim().length > 0;
      }}
    >
      <div role="toolbar" aria-label="선택 영역 서식" data-testid="bubble-menu" className="relative flex items-center gap-0.5 rounded-lg border border-border bg-background p-1 shadow-xl">
        <Btn label="블록 전환" active={panel === 'turn'} onClick={() => setPanel(panel === 'turn' ? null : 'turn')} testId="bubble-turn-into">
          <span className="max-w-24 truncate text-xs">{kindLabel}</span>
          <ChevronDown className="!size-3" />
        </Btn>
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <Btn label="굵게 (Ctrl+B)" active={editor.isActive('bold')} onClick={() => c().toggleBold().run()}><Bold /></Btn>
        <Btn label="기울임 (Ctrl+I)" active={editor.isActive('italic')} onClick={() => c().toggleItalic().run()}><Italic /></Btn>
        <Btn label="밑줄 (Ctrl+U)" active={editor.isActive('underline')} onClick={() => c().toggleUnderline().run()}><UnderlineIcon /></Btn>
        <Btn label="취소선 (Ctrl+Shift+S)" active={editor.isActive('strike')} onClick={() => c().toggleStrike().run()}><Strikethrough /></Btn>
        <Btn label="인라인 코드 (Ctrl+E)" active={editor.isActive('code')} onClick={() => c().toggleCode().run()}><Code /></Btn>
        <Btn label="링크 (Ctrl+K)" active={editor.isActive('link')} onClick={onLink}><Link2 /></Btn>
        <Btn label="글자색·배경색" active={panel === 'color' || !!textColor || !!bgColor} onClick={() => setPanel(panel === 'color' ? null : 'color')} testId="bubble-color">
          <Baseline className="doc-swatch-icon" data-c={textColor ?? 'default'} />
          <ChevronDown className="!size-3" />
        </Btn>
        {extras.length > 0 && <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />}
        {extras.map((x) => (
          <Btn key={x.key} label={x.label} active={x.isActive?.(editor)} onClick={() => x.run(editor)} testId={`bubble-extra-${x.key}`}>
            <x.icon />
            {x.showLabel && <span className="text-xs">{x.label}</span>}
          </Btn>
        ))}
        {panel && (
          <div className="absolute left-0 top-full z-10 mt-1 max-h-80 w-56 overflow-y-auto rounded-lg border border-border bg-background p-1 shadow-xl">
            {panel === 'turn' ? (
              <TurnIntoList current={kind} onPick={applyTurn} />
            ) : (
              <>
                <ColorGrid kind="text" label="글자색" value={textColor} onPick={(col) => c().setTextColor(col).run()} />
                <ColorGrid kind="bg" label="배경색" value={bgColor} onPick={(col) => c().setBgColor(col).run()} />
              </>
            )}
          </div>
        )}
      </div>
    </BubbleMenu>
  );
}
