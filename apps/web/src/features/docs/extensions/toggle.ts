import { mergeAttributes, Node } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { applyBlockDomAttrs } from './block-attrs';
import { turnInto } from './block-utils';

/** 0 = 일반 토글, 1·2·3 = 토글 제목 1(크게)·2(중간)·3(작게) */
export type ToggleLevel = 0 | 1 | 2 | 3;
export const toToggleLevel = (v: unknown): ToggleLevel => (v === 1 || v === 2 || v === 3 ? v : 0);

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    toggle: {
      /** 토글 블록 삽입 (제목 + 접히는 본문). level 1·2·3 = 토글 제목 크게·중간·작게 */
      setToggle: (level?: ToggleLevel) => ReturnType;
    };
  }
}

/** 토글 제목 (인라인 내용) */
export const ToggleSummary = Node.create({
  name: 'toggleSummary',
  content: 'inline*',
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: 'div[data-type="toggle-summary"]' }, { tag: 'summary' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'toggle-summary' }), 0];
  },
  addKeyboardShortcuts() {
    const toText = () => {
      // 토글을 일반 글로 (제목 → 문단, 본문 줄들은 그 아래로)
      const { state } = this.editor;
      const { $from } = state.selection;
      const togglePos = $from.before($from.depth - 1);
      const toggle = state.doc.nodeAt(togglePos);
      if (!toggle) return false;
      const body = toggle.lastChild;
      if (body && body.childCount === 1 && body.firstChild!.type.name === 'paragraph' && body.firstChild!.content.size === 0) {
        // 본문이 비어 있으면 빈 줄 없이 제목만 문단으로
        const tr = state.tr.replaceWith(togglePos, togglePos + toggle.nodeSize, state.schema.nodes.paragraph.create({ blockColor: toggle.attrs.blockColor ?? null }, toggle.firstChild!.content));
        tr.setSelection(TextSelection.create(tr.doc, togglePos + 1 + $from.parentOffset));
        this.editor.view.dispatch(tr.scrollIntoView());
        return true;
      }
      const tr = turnInto(state, { pos: togglePos, node: toggle, depth: $from.depth - 1 }, 'text');
      if (!tr) return false;
      this.editor.view.dispatch(tr.scrollIntoView());
      return true;
    };
    return {
      // 노션처럼: 빈 토글 제목에서 Enter → 일반 글로, 접힌 토글에서 Enter → 아래에 새 토글, 펼친 토글 → 본문 첫 줄로
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.name !== this.name) return false;
        if ($from.parent.content.size === 0) return toText();
        const togglePos = $from.before($from.depth - 1);
        const toggle = state.doc.nodeAt(togglePos);
        if (!toggle) return false;
        const tr = state.tr;
        if (!toggle.attrs.open && $from.parentOffset === $from.parent.content.size) {
          const after = togglePos + toggle.nodeSize;
          const { toggle: tType, toggleSummary, toggleContent, paragraph } = state.schema.nodes;
          tr.insert(after, tType.create({ open: false, level: toggle.attrs.level ?? 0 }, [toggleSummary.create(), toggleContent.create(null, paragraph.create())]));
          tr.setSelection(TextSelection.create(tr.doc, after + 2));
          editor.view.dispatch(tr.scrollIntoView());
          return true;
        }
        if (!toggle.attrs.open) tr.setNodeMarkup(togglePos, undefined, { ...toggle.attrs, open: true });
        const target = $from.after() + 2; // toggleContent 진입 + 첫 블록 진입
        if (target <= tr.doc.content.size) tr.setSelection(TextSelection.near(tr.doc.resolve(target)));
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      // 제목 맨 앞에서 Backspace → 일반 글로 (본문은 아래로 펼쳐진다)
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parent.type.name !== this.name || $from.parentOffset !== 0) return false;
        return toText();
      },
    };
  },
});

/** 토글 본문 (블록 내용) */
export const ToggleContent = Node.create({
  name: 'toggleContent',
  content: 'block+',
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: 'div[data-type="toggle-content"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'toggle-content' }), 0];
  },
});

/**
 * 토글 블록 (details/summary). open 속성으로 펼침 상태를 저장한다.
 * 읽기 전용 모드에서는 문서를 바꾸지 않고 화면에서만 펼치고 접는다.
 */
export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'toggleSummary toggleContent',
  defining: true,
  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-open') !== 'false' && (el.tagName !== 'DETAILS' || el.hasAttribute('open')),
        renderHTML: (attrs) => ({ 'data-open': attrs.open ? 'true' : 'false' }),
      },
      level: {
        default: 0,
        parseHTML: (el) => toToggleLevel(Number(el.getAttribute('data-level'))),
        renderHTML: (attrs) => (toToggleLevel(attrs.level) ? { 'data-level': String(attrs.level) } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }, { tag: 'details' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'toggle' }), 0];
  },
  addCommands() {
    return {
      setToggle:
        (level = 0) =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              attrs: { open: true, level: toToggleLevel(level) },
              content: [{ type: 'toggleSummary' }, { type: 'toggleContent', content: [{ type: 'paragraph' }] }],
            })
            // 넣은 직후 커서는 본문 빈 줄에 있다 → 노션처럼 제목부터 쓰도록 제목으로 옮긴다
            .command(({ tr }) => {
              const { $from } = tr.selection;
              for (let d = $from.depth; d > 0; d--) {
                if ($from.node(d).type.name === this.name) {
                  tr.setSelection(TextSelection.create(tr.doc, $from.before(d) + 2));
                  return true;
                }
              }
              return true;
            })
            .run(),
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'toggle');
      dom.setAttribute('data-open', node.attrs.open ? 'true' : 'false');
      const syncLevel = (lv: unknown) => {
        if (toToggleLevel(lv)) dom.setAttribute('data-level', String(lv));
        else dom.removeAttribute('data-level');
      };
      syncLevel(node.attrs.level);
      applyBlockDomAttrs(dom, node.attrs);
      const button = document.createElement('button');
      button.type = 'button';
      button.contentEditable = 'false';
      button.className = 'toggle-button';
      const syncLabel = () => {
        const open = dom.getAttribute('data-open') === 'true';
        button.setAttribute('aria-expanded', String(open));
        button.setAttribute('aria-label', open ? '토글 접기' : '토글 펼치기');
      };
      syncLabel();
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', () => {
        const open = dom.getAttribute('data-open') !== 'true';
        if (editor.isEditable && typeof getPos === 'function') {
          const pos = getPos();
          if (typeof pos === 'number') {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, open }));
            return;
          }
        }
        dom.setAttribute('data-open', open ? 'true' : 'false');
        syncLabel();
      });
      const contentDOM = document.createElement('div');
      contentDOM.className = 'toggle-body';
      dom.append(button, contentDOM);
      return {
        dom,
        contentDOM,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          dom.setAttribute('data-open', updated.attrs.open ? 'true' : 'false');
          syncLevel(updated.attrs.level);
          applyBlockDomAttrs(dom, updated.attrs);
          syncLabel();
          return true;
        },
        ignoreMutation: (m) => m.type === 'attributes' && m.target === dom,
      };
    };
  },
});
