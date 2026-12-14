import { mergeAttributes, Node } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { applyBlockDomAttrs } from './block-attrs';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    tableOfContents: {
      /** 목차 블록 삽입 */
      insertTableOfContents: () => ReturnType;
    };
  }
}

export interface TocEntry {
  level: number;
  text: string;
  pos: number;
}

/** 문서의 제목(H1~H3) 목록 — 최상위·단·토글 안 제목까지 (표·코드 안은 제외) */
export function collectHeadings(doc: PMNode, limit = 300): TocEntry[] {
  const out: TocEntry[] = [];
  doc.descendants((node, pos) => {
    if (out.length >= limit) return false;
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text) out.push({ level: Number(node.attrs.level) || 1, text, pos });
      return false;
    }
    // 텍스트 블록·표 안으로는 들어가지 않는다 (큰 문서에서 순회 비용 절감)
    return !node.isTextblock && node.type.name !== 'table';
  });
  return out;
}

const TOC_DEBOUNCE_MS = 300;

/** 목차: 문서의 제목을 자동으로 모아 보여 주고, 누르면 해당 제목으로 스크롤 */
export const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML() {
    return [{ tag: 'nav[data-type="table-of-contents"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes(HTMLAttributes, { 'data-type': 'table-of-contents' })];
  },
  addCommands() {
    return {
      insertTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('nav');
      dom.setAttribute('data-type', 'table-of-contents');
      dom.setAttribute('aria-label', '목차');
      dom.contentEditable = 'false';
      applyBlockDomAttrs(dom, node.attrs);
      let lastKey = '';
      const render = () => {
        const items = collectHeadings(editor.state.doc);
        const key = items.map((i) => `${i.level}:${i.text}`).join('\n');
        if (key === lastKey && dom.childElementCount) return;
        lastKey = key;
        dom.replaceChildren();
        if (!items.length) {
          const p = document.createElement('p');
          p.className = 'toc-empty';
          p.textContent = '제목을 추가하면 목차가 여기에 표시됩니다.';
          dom.appendChild(p);
          return;
        }
        const minLevel = Math.min(...items.map((i) => i.level));
        items.forEach((item, idx) => {
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'toc-item';
          a.style.paddingLeft = `${(item.level - minLevel) * 1.25}em`;
          a.textContent = item.text;
          a.addEventListener('mousedown', (e) => e.preventDefault());
          a.addEventListener('click', (e) => {
            e.preventDefault();
            // 렌더 이후 문서가 바뀌었을 수 있으므로 같은 순번의 제목을 다시 찾는다
            const fresh = collectHeadings(editor.state.doc)[idx];
            const target = fresh ? editor.view.nodeDOM(fresh.pos) : null;
            if (target instanceof HTMLElement) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          dom.appendChild(a);
        });
      };
      let timer: ReturnType<typeof setTimeout> | null = null;
      const onUpdate = () => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          render();
        }, TOC_DEBOUNCE_MS);
      };
      render();
      editor.on('update', onUpdate);
      return {
        dom,
        update: (updated) => {
          if (updated.type.name !== 'tableOfContents') return false;
          applyBlockDomAttrs(dom, updated.attrs);
          return true;
        },
        ignoreMutation: () => true,
        stopEvent: (e) => e.type === 'click' || e.type === 'mousedown',
        destroy: () => {
          editor.off('update', onUpdate);
          if (timer) clearTimeout(timer);
        },
      };
    };
  },
});
