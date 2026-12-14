'use client';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';
import { useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, X } from 'lucide-react';
import { useCallback, useEffect, useReducer, useState } from 'react';
import { apiPost } from '@/lib/api';
import { Composer } from '../panels/comments-panel';
import { focusThread } from './store';

interface Pending { from: number; to: number; text: string; top: number; left: number }

/** 에디터 안에서 선택된 글자 범위 (편집 화면은 에디터 선택, 읽기 전용 화면은 브라우저 선택으로 계산) */
function currentSelection(editor: Editor): { from: number; to: number; text: string } | null {
  if (editor.isDestroyed) return null;
  // 블록 전체 선택(블록 핸들·드래그)은 글자 선택이 아니므로 댓글 버튼을 띄우지 않는다
  if (editor.isEditable && editor.state.selection instanceof NodeSelection) return null;
  let { from, to } = editor.state.selection;
  if (from === to || !editor.view.hasFocus()) {
    const ds = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!ds || ds.isCollapsed || !ds.rangeCount) return null;
    const r = ds.getRangeAt(0);
    if (!editor.view.dom.contains(r.commonAncestorContainer)) return null;
    try {
      from = editor.view.posAtDOM(r.startContainer, r.startOffset);
      to = editor.view.posAtDOM(r.endContainer, r.endOffset);
    } catch {
      return null;
    }
    if (from > to) [from, to] = [to, from];
  }
  if (from === to) return null;
  const text = editor.state.doc.textBetween(from, to, ' ', ' ').trim();
  return text ? { from, to, text } : null;
}

/** 화면 안에 들어오도록 고정 위치 보정 */
function place(editor: Editor, to: number) {
  const c = editor.view.coordsAtPos(to);
  const width = Math.min(340, window.innerWidth - 16);
  return { top: Math.min(c.bottom + 8, window.innerHeight - 60), left: Math.max(8, Math.min(c.left - 20, window.innerWidth - width - 8)) };
}

/**
 * 선택 영역 댓글 버튼 (13단계). 글자를 선택하면 선택 끝 아래에 '댓글' 버튼이 뜬다 (단축키 Ctrl/⌘+Shift+M).
 * 플로팅 서식 메뉴(버블 메뉴)와 겹치지 않도록 선택 영역 아래쪽에 별도로 띄우는 독립 모듈이다.
 *
 * canAnchor: 본문에 표시(마크)를 남길 수 있는지 — 편집 권한, 또는 API 동기화 방식에서 댓글 권한(서버가 마크만 바뀐 변경인지 검증).
 * 표시를 남길 수 없으면 인용문을 붙인 일반 댓글로 남긴다.
 */
export function InlineCommentButton({ editor, pageId, canComment, canAnchor }: { editor: Editor; pageId: string; canComment: boolean; canAnchor: boolean }) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [pending, setPending] = useState<Pending | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    const update = () => rerender();
    editor.on('selectionUpdate', update);
    editor.on('blur', update);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    // 읽기 전용(댓글 권한) 화면은 에디터 선택이 갱신되지 않을 수 있어 DOM 선택 변화도 본다
    document.addEventListener('selectionchange', update);
    return () => {
      document.removeEventListener('selectionchange', update);
      editor.off('selectionUpdate', update);
      editor.off('blur', update);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [editor]);

  const open = useCallback(() => {
    const sel = currentSelection(editor);
    if (sel) setPending({ ...sel, text: sel.text.slice(0, 500), ...place(editor, sel.to) });
  }, [editor]);

  // 단축키: Ctrl/⌘ + Shift + M
  useEffect(() => {
    if (!canComment) return;
    const dom = editor.view.dom;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        open();
      }
    };
    dom.addEventListener('keydown', onKey);
    return () => dom.removeEventListener('keydown', onKey);
  }, [editor, canComment, open]);

  if (!canComment || editor.isDestroyed) return null;

  const submit = async (body: string, mentions: string[]) => {
    if (!pending) return;
    const anchorId = crypto.randomUUID();
    const payload = canAnchor
      ? { targetType: 'PAGE', targetId: pageId, body, mentions, anchorId, anchorText: pending.text }
      : { targetType: 'PAGE', targetId: pageId, body: `> “${pending.text.slice(0, 300)}”\n\n${body}`, mentions };
    await apiPost('/comments', payload);
    if (canAnchor) {
      // 댓글 저장이 성공한 뒤에 본문에 표시 (실패 시 표시가 남지 않게)
      editor.chain().setTextSelection({ from: pending.from, to: pending.to }).setMark('inlineComment', { threadId: anchorId }).setTextSelection(pending.to).run();
    }
    setPending(null);
    await qc.invalidateQueries({ queryKey: ['comments', 'PAGE', pageId] });
    if (canAnchor) focusThread(anchorId);
  };

  if (pending) {
    return (
      <div
        role="dialog"
        aria-label="선택 영역에 댓글"
        className="fixed z-50 w-[min(340px,calc(100vw-16px))] rounded-lg border border-border bg-background p-3 shadow-xl"
        style={{ top: pending.top, left: pending.left }}
        onKeyDown={(e) => { if (e.key === 'Escape') setPending(null); }}
      >
        <div className="mb-2 flex items-start gap-2">
          <blockquote className="line-clamp-3 flex-1 border-l-2 border-amber-400 pl-2 text-xs text-muted-foreground">{pending.text}</blockquote>
          <button type="button" className="rounded p-0.5 hover:bg-muted" aria-label="닫기" onClick={() => setPending(null)}><X className="size-4" /></button>
        </div>
        <Composer autoFocus placeholder="댓글 남기기 — @로 멘션" submitLabel="댓글" onCancel={() => setPending(null)} onSubmit={submit} />
      </div>
    );
  }

  const sel = currentSelection(editor);
  if (!sel) return null;
  const pos = place(editor, sel.to);
  return (
    <button
      type="button"
      data-testid="inline-comment-button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={open}
      className="fixed z-40 inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium shadow-md hover:bg-muted"
      style={{ top: pos.top, left: pos.left }}
      title="선택 영역에 댓글 (Ctrl/⌘+Shift+M)"
    >
      <MessageSquarePlus className="size-3.5" /> 댓글
    </button>
  );
}
