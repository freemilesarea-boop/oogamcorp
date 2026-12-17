import { Extension } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * 노션처럼 자유롭게 쓰기:
 * - 마지막 블록(토글·콜아웃·표·코드·단 등) 아래 빈 곳을 누르면 새 줄이 생긴다
 * - 문서 맨 끝의 토글·콜아웃 안에서 ↓/→ 를 누르면 그 아래 새 줄로 나간다
 * - 토글 본문의 마지막 빈 줄에서 Enter, 또는 Shift+Tab → 토글 밖(아래)으로 꺼낸다
 * - 토글 바로 아래 줄에서 Tab → 그 토글 안으로 넣는다
 */
export const blockFlowKey = new PluginKey('blockFlow');

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);

function isEmptyParagraph(n: PMNode | null | undefined): boolean {
  return !!n && n.type.name === 'paragraph' && n.content.size === 0;
}

/** 문서 끝에 빈 문단(이미 있으면 그 줄)으로 커서 이동 */
export function focusEndParagraph(state: EditorState): Transaction {
  const tr = state.tr;
  const end = state.doc.content.size;
  if (isEmptyParagraph(state.doc.lastChild)) return tr.setSelection(TextSelection.create(tr.doc, end - 1));
  tr.insert(end, state.schema.nodes.paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, end + 1));
}

/** 커서가 있는 문단·제목이 토글 본문의 직접 자식이면 그 위치 정보 */
function inToggleBody(state: EditorState) {
  const { $from } = state.selection;
  const d = $from.depth;
  if (d < 3 || !TEXT_BLOCKS.has($from.parent.type.name)) return null;
  const body = $from.node(d - 1);
  if (body.type.name !== 'toggleContent') return null;
  const toggle = $from.node(d - 2);
  return { block: $from.parent, blockPos: $from.before(d), index: $from.index(d - 1), body, toggle, togglePos: $from.before(d - 2) };
}

/** 토글 본문의 블록을 토글 바로 아래로 꺼낸다 (본문이 비면 빈 줄 하나를 남긴다) */
export function liftOutOfToggle(state: EditorState): Transaction | null {
  const t = inToggleBody(state);
  if (!t) return null;
  const offset = state.selection.from - t.blockPos;
  const tr = state.tr;
  const toggleEnd = t.togglePos + t.toggle.nodeSize;
  if (t.body.childCount === 1) {
    // 본문의 유일한 줄: 토글 아래로 옮기고 본문엔 빈 줄을 남긴다
    tr.insert(toggleEnd, t.block);
    tr.replaceWith(t.blockPos, t.blockPos + t.block.nodeSize, state.schema.nodes.paragraph.create());
    const newStart = toggleEnd + (2 - t.block.nodeSize);
    return tr.setSelection(TextSelection.create(tr.doc, newStart + offset));
  }
  tr.delete(t.blockPos, t.blockPos + t.block.nodeSize);
  const insertAt = toggleEnd - t.block.nodeSize;
  tr.insert(insertAt, t.block);
  return tr.setSelection(TextSelection.create(tr.doc, insertAt + offset));
}

/** 토글 바로 다음 블록을 그 토글 본문 끝으로 넣는다 */
export function indentIntoToggle(state: EditorState): Transaction | null {
  const { $from } = state.selection;
  const d = $from.depth;
  if (d < 1 || !TEXT_BLOCKS.has($from.parent.type.name)) return null;
  const container = $from.node(d - 1);
  if (!['doc', 'column', 'toggleContent', 'callout'].includes(container.type.name)) return null;
  const index = $from.index(d - 1);
  if (index === 0) return null;
  const prev = container.child(index - 1);
  if (prev.type.name !== 'toggle') return null;
  const block = $from.parent;
  const blockPos = $from.before(d);
  const offset = state.selection.from - blockPos;
  const prevPos = blockPos - prev.nodeSize;
  const tr = state.tr;
  tr.delete(blockPos, blockPos + block.nodeSize);
  // 토글 본문 끝 = 토글 끝 - 2 (toggleContent 닫힘 + toggle 닫힘)
  const bodyEnd = prevPos + prev.nodeSize - 2;
  const body = prev.lastChild!;
  // 본문이 빈 줄 하나뿐이면 그 줄을 대신한다
  if (body.childCount === 1 && isEmptyParagraph(body.firstChild)) {
    tr.replaceWith(bodyEnd - 2, bodyEnd, block);
    if (!prev.attrs.open) tr.setNodeMarkup(prevPos, undefined, { ...prev.attrs, open: true });
    tr.setSelection(TextSelection.create(tr.doc, bodyEnd - 2 + Math.min(offset, block.nodeSize - 1)));
    return tr;
  }
  tr.insert(bodyEnd, block);
  if (!prev.attrs.open) tr.setNodeMarkup(prevPos, undefined, { ...prev.attrs, open: true });
  tr.setSelection(TextSelection.create(tr.doc, bodyEnd + Math.min(offset, block.nodeSize - 1)));
  return tr;
}

/** 커서가 문서 맨 끝(마지막 최상위 블록 안 마지막 글자 뒤)이고 그 블록이 문단이 아니면 아래에 새 줄 */
function exitAtDocEnd(state: EditorState): Transaction | null {
  const sel = state.selection;
  if (!sel.empty) return null;
  const { $from } = sel;
  if ($from.depth < 2 && TEXT_BLOCKS.has($from.parent.type.name)) return null; // 최상위 문단·제목은 기본 동작
  const last = state.doc.lastChild;
  if (!last || isEmptyParagraph(last)) return null;
  if ($from.index(0) !== state.doc.childCount - 1) return null;
  // 커서 뒤에 더 갈 텍스트 자리가 없을 때만
  if (TextSelection.findFrom(state.doc.resolve($from.after()), 1, true)) return null;
  if ($from.parentOffset !== $from.parent.content.size) return null;
  return focusEndParagraph(state);
}

export const BlockFlow = Extension.create({
  name: 'blockFlow',
  // 목록 Tab(들여쓰기)보다 먼저 보되, 해당하지 않으면 false 로 넘긴다
  priority: 120,
  addKeyboardShortcuts() {
    const run = (make: (s: EditorState) => Transaction | null) => () => {
      if (!this.editor.isEditable) return false;
      const tr = make(this.editor.state);
      if (!tr) return false;
      this.editor.view.dispatch(tr.scrollIntoView());
      return true;
    };
    return {
      ArrowDown: run(exitAtDocEnd),
      ArrowRight: run(exitAtDocEnd),
      Tab: run(indentIntoToggle),
      'Shift-Tab': run(liftOutOfToggle),
      Enter: run((s) => {
        // 토글 본문의 마지막 빈 줄에서 Enter → 토글 밖으로 (본문에 다른 줄이 있을 때)
        const t = inToggleBody(s);
        if (!t || !s.selection.empty || !isEmptyParagraph(t.block) || t.index !== t.body.childCount - 1 || t.body.childCount < 2) return null;
        return liftOutOfToggle(s);
      }),
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockFlowKey,
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => {
              if (!view.editable || event.button !== 0 || event.target !== view.dom) return false;
              const last = view.state.doc.lastChild;
              if (!last) return false;
              const dom = view.nodeDOM(view.state.doc.content.size - last.nodeSize);
              if (!(dom instanceof HTMLElement) || event.clientY <= dom.getBoundingClientRect().bottom) return false;
              event.preventDefault();
              view.dispatch(focusEndParagraph(view.state).scrollIntoView());
              view.focus();
              return true;
            },
          },
        },
      }),
    ];
  },
});
