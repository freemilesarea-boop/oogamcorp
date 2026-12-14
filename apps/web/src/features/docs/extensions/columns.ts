import { mergeAttributes, Node } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { applyBlockDomAttrs } from './block-attrs';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    columns: {
      /** n 단(2~5) 레이아웃 삽입 */
      setColumns: (count: number) => ReturnType;
    };
  }
}

export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 5;
/** 열 최소 비율(전체 대비) */
const MIN_RATIO = 0.1;

const widthOf = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
};

/** 한 단(열). width = 상대 비율(합이 100 이 되도록 저장, null = 균등) */
export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  defining: true,
  selectable: false,
  addAttributes() {
    return {
      width: {
        default: null,
        parseHTML: (el) => widthOf(el.getAttribute('data-width')),
        renderHTML: (attrs) => (widthOf(attrs.width) ? { 'data-width': attrs.width, style: `flex: ${attrs.width} 1 0` } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'column' }), 0];
  },
});

/** 단 나누기 컨테이너 */
export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column+',
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: 'div[data-type="columns"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'columns' }), 0];
  },
  addCommands() {
    return {
      setColumns:
        (count) =>
        ({ state, dispatch }) => {
          const n = Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.round(count)));
          const { schema } = state;
          const cols = Array.from({ length: n }, () => schema.nodes.column.create(null, [schema.nodes.paragraph.create()]));
          const node = schema.nodes.columns.create(null, cols);
          const { $from } = state.selection;
          // 단 안에 단을 다시 만들지 않는다 (노션과 같음)
          for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'column') return false;
          if (!dispatch) return true;
          const tr = state.tr;
          // 빈 문단에서 실행하면 그 문단을 대체
          let at: number;
          if ($from.parent.type.name === 'paragraph' && $from.parent.content.size === 0 && $from.depth >= 1) {
            at = $from.before();
            tr.replaceWith(at, $from.after(), node);
          } else {
            at = $from.depth >= 1 ? $from.after(1) : $from.pos;
            tr.insert(at, node);
          }
          tr.setSelection(TextSelection.near(tr.doc.resolve(at + 3)));
          dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'columns');
      applyBlockDomAttrs(dom, node.attrs);
      const contentDOM = document.createElement('div');
      contentDOM.className = 'doc-columns-inner';
      dom.appendChild(contentDOM);
      const resizers: HTMLElement[] = [];

      const syncResizers = () => {
        resizers.splice(0).forEach((r) => r.remove());
        if (!editor.isEditable) return;
        // 열 사이 경계마다 크기 조절 손잡이 (열 DOM 은 ProseMirror 가 그리므로 절대 위치로 겹친다)
        requestAnimationFrame(() => {
          const cols = Array.from(contentDOM.children).filter((c) => (c as HTMLElement).dataset.type === 'column') as HTMLElement[];
          for (let i = 0; i < cols.length - 1; i++) {
            const r = document.createElement('div');
            r.className = 'doc-column-resizer';
            r.contentEditable = 'false';
            r.setAttribute('aria-hidden', 'true');
            const domRect = dom.getBoundingClientRect();
            const a = cols[i].getBoundingClientRect();
            const b = cols[i + 1].getBoundingClientRect();
            r.style.left = `${(a.right + b.left) / 2 - domRect.left - 4}px`;
            r.addEventListener('mousedown', (e) => startResize(e, i, cols));
            dom.appendChild(r);
            resizers.push(r);
          }
        });
      };

      const startResize = (e: MouseEvent, i: number, cols: HTMLElement[]) => {
        e.preventDefault();
        e.stopPropagation();
        const total = dom.getBoundingClientRect().width;
        const widths = cols.map((c) => c.getBoundingClientRect().width / total);
        const startX = e.clientX;
        const pair = widths[i] + widths[i + 1];
        let next = [...widths];
        const onMove = (ev: MouseEvent) => {
          const delta = (ev.clientX - startX) / total;
          const left = Math.min(pair - MIN_RATIO, Math.max(MIN_RATIO, widths[i] + delta));
          next = [...widths];
          next[i] = left;
          next[i + 1] = pair - left;
          cols.forEach((c, k) => (c.style.flex = `${next[k] * 100} 1 0`));
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (typeof getPos !== 'function') return;
          const pos = getPos();
          if (typeof pos !== 'number') return;
          const tr = editor.state.tr;
          let offset = pos + 1;
          current.forEach((col, _o, k) => {
            tr.setNodeMarkup(offset, undefined, { ...col.attrs, width: Math.round(next[k] * 1000) / 10 });
            offset += col.nodeSize;
          });
          editor.view.dispatch(tr);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      };

      syncResizers();
      return {
        dom,
        contentDOM,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          applyBlockDomAttrs(dom, updated.attrs);
          syncResizers();
          return true;
        },
        // 열 DOM(contentDOM) 밖의 손잡이·속성 변경은 ProseMirror 가 무시
        ignoreMutation: (m) => (m.type !== 'selection' && !contentDOM.contains(m.target)) || (m.type === 'attributes' && m.target !== contentDOM && (m.target as HTMLElement).dataset?.type === 'column' && m.attributeName === 'style'),
        destroy: () => resizers.forEach((r) => r.remove()),
      };
    };
  },
  addProseMirrorPlugins() {
    return [columnsNormalizer()];
  },
});

/** 여러 트랜잭션의 변경 범위를 최종 문서 좌표로 */
function changedRanges(trs: readonly Transaction[], size: number): [number, number][] {
  const ranges: [number, number][] = [];
  trs.forEach((tr, t) => {
    tr.mapping.maps.forEach((map, i) => {
      map.forEach((_os, _oe, ns, ne) => {
        let a = tr.mapping.slice(i + 1).map(ns, -1);
        let b = tr.mapping.slice(i + 1).map(ne, 1);
        for (const later of trs.slice(t + 1)) {
          a = later.mapping.map(a, -1);
          b = later.mapping.map(b, 1);
        }
        ranges.push([Math.max(0, Math.min(a, size)), Math.max(0, Math.min(b, size))]);
      });
    });
  });
  return ranges;
}

const isEmptyColumn = (col: PMNode) => col.childCount === 1 && col.firstChild!.type.name === 'paragraph' && col.firstChild!.content.size === 0;

/**
 * 정리 규칙:
 * - 블록을 끌어서 옮긴 뒤(드롭) 비게 된 열은 지운다.
 * - 열이 하나만 남은 단 나누기는 풀어서 일반 블록으로 만든다.
 */
function columnsNormalizer() {
  return new Plugin({
    key: new PluginKey('columnsNormalizer'),
    appendTransaction(trs, _old, state) {
      if (!trs.some((t) => t.docChanged)) return null;
      const dropped = trs.some((t) => t.getMeta('uiEvent') === 'drop');
      // 바뀐 범위에 걸친 단 나누기만 검사 (큰 문서에서 입력마다 전체를 훑지 않도록)
      const targets: { pos: number; node: PMNode }[] = [];
      const seen = new Set<number>();
      for (const [from, to] of changedRanges(trs, state.doc.content.size)) {
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name === 'columns' && !seen.has(pos)) {
            seen.add(pos);
            targets.push({ pos, node });
          }
          return !node.isTextblock;
        });
      }
      targets.sort((a, b) => a.pos - b.pos);
      if (!targets.length) return null;
      let tr: Transaction | null = null;
      for (const { pos, node } of targets.reverse()) {
        let cols: PMNode[] = [];
        node.forEach((c) => cols.push(c));
        if (dropped && cols.length > 1) {
          const kept = cols.filter((c) => !isEmptyColumn(c));
          cols = kept.length ? kept : [cols[0]];
        }
        if (cols.length === node.childCount && cols.length > 1) continue;
        tr = tr ?? state.tr;
        if (cols.length === 1) {
          tr.replaceWith(pos, pos + node.nodeSize, cols[0].content);
        } else {
          // 남은 열 비율은 균등으로 초기화
          const reset = cols.map((c) => c.type.create({ ...c.attrs, width: null }, c.content));
          tr.replaceWith(pos, pos + node.nodeSize, node.type.create(node.attrs, reset));
        }
      }
      return tr;
    },
  });
}
