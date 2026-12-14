import { InputRule, mergeAttributes, Node, nodeInputRule, type Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { applyBlockDomAttrs } from './block-attrs';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    math: {
      /** 수식 블록 삽입 */
      insertMathBlock: (latex?: string) => ReturnType;
      /** 인라인 수식 삽입 */
      insertMathInline: (latex?: string) => ReturnType;
    };
  }
}

type Katex = { render: (tex: string, el: HTMLElement, opts?: Record<string, unknown>) => void };
let katexPromise: Promise<Katex> | null = null;
/** KaTeX 는 수식이 있을 때만 불러온다 (npm 번들, CDN 미사용) */
export function loadKatex(): Promise<Katex> {
  katexPromise ??= import('./math-katex').then((m) => m.default as Katex);
  return katexPromise;
}

function renderInto(el: HTMLElement, latex: string, display: boolean) {
  if (!latex.trim()) {
    el.textContent = display ? '수식을 입력하세요 (TeX)' : '수식';
    el.classList.add('math-empty');
    return;
  }
  el.classList.remove('math-empty');
  el.textContent = latex;
  void loadKatex().then((katex) => {
    try {
      katex.render(latex, el, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, maxSize: 50, maxExpand: 500 });
    } catch {
      el.textContent = latex;
    }
  });
}

/** 수식 NodeView 공통: 표시 영역 + 편집 입력창 */
function mathView(display: boolean) {
  return ({ node, editor, getPos }: { node: PMNode; editor: Editor; getPos: (() => number | undefined) | boolean }) => {
    let current = node;
    const dom = document.createElement(display ? 'div' : 'span');
    dom.setAttribute('data-type', display ? 'math-block' : 'math-inline');
    dom.contentEditable = 'false';
    if (display) applyBlockDomAttrs(dom, node.attrs);
    const view = document.createElement(display ? 'div' : 'span');
    view.className = 'math-render';
    dom.appendChild(view);
    let editorEl: HTMLTextAreaElement | HTMLInputElement | null = null;
    renderInto(view, node.attrs.latex ?? '', display);

    const pos = () => (typeof getPos === 'function' ? getPos() : undefined);
    const commit = (value: string, move: boolean) => {
      const p = pos();
      if (typeof p !== 'number') return;
      const tr = editor.state.tr.setNodeMarkup(p, undefined, { ...current.attrs, latex: value });
      if (move) {
        const after = p + current.nodeSize;
        // 문서 끝의 수식 블록이면 아래에 빈 문단을 만들어 이어서 쓸 수 있게
        if (display && !tr.doc.resolve(after).nodeAfter && tr.doc.resolve(after).parent.type.contentMatch.matchType(editor.schema.nodes.paragraph)) {
          tr.insert(after, editor.schema.nodes.paragraph.create());
        }
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(display ? after + 1 : after, tr.doc.content.size))));
      }
      editor.view.dispatch(tr);
      if (move) editor.view.focus();
    };
    const close = () => {
      editorEl?.remove();
      editorEl = null;
      dom.classList.remove('is-editing');
    };
    const open = () => {
      if (!editor.isEditable || editorEl) return;
      const input = display ? document.createElement('textarea') : document.createElement('input');
      input.className = 'math-input';
      input.value = current.attrs.latex ?? '';
      input.setAttribute('aria-label', '수식 (TeX)');
      input.spellcheck = false;
      if (input instanceof HTMLTextAreaElement) input.rows = Math.min(8, Math.max(2, input.value.split('\n').length));
      input.addEventListener('input', () => renderInto(view, input.value, display));
      input.addEventListener('keydown', (e) => {
        const ke = e as KeyboardEvent;
        if (ke.key === 'Escape' || (ke.key === 'Enter' && (!display || ke.metaKey || ke.ctrlKey))) {
          ke.preventDefault();
          commit(input.value, true);
          close();
        }
      });
      input.addEventListener('blur', () => {
        if (!editorEl) return;
        commit(input.value, false);
        close();
      });
      editorEl = input;
      dom.classList.add('is-editing');
      dom.appendChild(input);
      requestAnimationFrame(() => input.focus());
    };
    dom.addEventListener('click', (e) => {
      if (editorEl && editorEl.contains(e.target as globalThis.Node)) return;
      open();
    });
    return {
      dom,
      update: (updated: PMNode) => {
        if (updated.type !== current.type) return false;
        const changed = updated.attrs.latex !== current.attrs.latex;
        current = updated;
        if (display) applyBlockDomAttrs(dom, updated.attrs);
        if (changed && !editorEl) renderInto(view, updated.attrs.latex ?? '', display);
        return true;
      },
      selectNode: () => {
        dom.classList.add('ProseMirror-selectednode');
        // 새로 삽입한 빈 수식은 바로 편집
        if (!current.attrs.latex) open();
      },
      deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
      stopEvent: (e: Event) => !!editorEl && editorEl.contains(e.target as globalThis.Node),
      ignoreMutation: () => true,
      destroy: close,
    };
  };
}

const latexAttr = {
  latex: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute('data-latex') ?? el.textContent ?? '',
    renderHTML: (attrs: Record<string, unknown>) => ({ 'data-latex': String(attrs.latex ?? '') }),
  },
};

/** 수식 블록 ($$ … $$) */
export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return latexAttr;
  },
  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'math-block' }), String(node.attrs.latex ?? '')];
  },
  addCommands() {
    return {
      insertMathBlock:
        (latex = '') =>
        ({ state, dispatch }) => {
          const node = state.schema.nodes.mathBlock.create({ latex });
          if (!dispatch) return true;
          const { $from } = state.selection;
          const tr = state.tr;
          let at: number;
          if ($from.parent.type.name === 'paragraph' && $from.parent.content.size === 0 && $from.depth >= 1) {
            at = $from.before();
            tr.replaceWith(at, $from.after(), node);
          } else {
            at = $from.after();
            tr.insert(at, node);
          }
          tr.setSelection(NodeSelection.create(tr.doc, at));
          dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },
  addInputRules() {
    // 빈 줄에서 "$$ " 입력 → 수식 블록
    return [nodeInputRule({ find: /^\$\$\s$/, type: this.type })];
  },
  addNodeView() {
    return mathView(true);
  },
});

/** 인라인 수식 ($ … $) */
export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return latexAttr;
  },
  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'math-inline' }), String(node.attrs.latex ?? '')];
  },
  renderText({ node }) {
    return `$${node.attrs.latex ?? ''}$`;
  },
  addCommands() {
    return {
      insertMathInline:
        (latex = '') =>
        ({ state, dispatch }) => {
          if (!dispatch) return true;
          const node = state.schema.nodes.mathInline.create({ latex });
          const tr = state.tr.replaceSelectionWith(node);
          const at = tr.selection.from - node.nodeSize;
          if (at >= 0) tr.setSelection(NodeSelection.create(tr.doc, at));
          dispatch(tr);
          return true;
        },
    };
  },
  addInputRules() {
    // "$x^2$" 처럼 공백 없이 감싼 경우만 (가격 표기 "$5 와 $10" 오인 방지)
    return [
      new InputRule({
        find: /(?:^|[\s(])\$([^$\s](?:[^$]*[^$\s])?)\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1];
          const start = range.from + (match[0].length - latex.length - 2);
          state.tr.replaceWith(start, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },
  addNodeView() {
    return mathView(false);
  },
});
