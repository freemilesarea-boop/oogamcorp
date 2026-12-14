import { mergeAttributes, Node } from '@tiptap/react';
import { apiGet, type Paginated } from '@/lib/api';
import { applyBlockDomAttrs } from './block-attrs';
import { createNodeInput, updateNodeAttrs } from './node-input';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    pageLink: {
      /** 페이지 링크 블록 삽입 (pageId 가 없으면 검색 폼 표시) */
      insertPageLink: (attrs?: { pageId: string; title: string; icon?: string | null }) => ReturnType;
    };
  }
}

export interface PageLinkOptions {
  /** 카드 클릭 시 이동 (없으면 일반 링크 이동) */
  onOpenPage?: (id: string) => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface PageHit { id: string; title: string; icon: string | null; path: string[] }

/** 링크 페이지 블록: 다른 문서로 가는 카드 (아이콘 + 제목). 서버 백링크 계산에도 포함된다 */
export const PageLink = Node.create<PageLinkOptions>({
  name: 'pageLink',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addOptions() {
    return { onOpenPage: undefined };
  },
  addAttributes() {
    return {
      pageId: { default: null, parseHTML: (el) => el.getAttribute('data-page-id'), renderHTML: (a) => (a.pageId ? { 'data-page-id': a.pageId } : {}) },
      title: { default: null, parseHTML: (el) => el.getAttribute('data-title'), renderHTML: (a) => (a.title ? { 'data-title': a.title } : {}) },
      icon: { default: null, parseHTML: (el) => el.getAttribute('data-icon'), renderHTML: (a) => (a.icon ? { 'data-icon': a.icon } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="page-link"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const id = typeof node.attrs.pageId === 'string' && UUID_RE.test(node.attrs.pageId) ? node.attrs.pageId : null;
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'page-link' }), ['a', { href: id ? `/admin/docs/${id}` : '#' }, `${node.attrs.icon ?? '📄'} ${node.attrs.title ?? '제목 없음'}`]];
  },
  addCommands() {
    return {
      insertPageLink:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: attrs ?? {} }),
    };
  },
  addNodeView() {
    const onOpenPage = this.options.onOpenPage;
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'page-link');
      dom.contentEditable = 'false';
      let inputRef: ReturnType<typeof createNodeInput> | null = null;
      let results: HTMLUListElement | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let seq = 0;

      const choose = (hit: PageHit) => updateNodeAttrs(editor, getPos, { pageId: hit.id, title: hit.title || '제목 없음', icon: hit.icon });

      const search = (q: string) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const my = ++seq;
          apiGet<Paginated<PageHit>>('/documents', { q: q.trim() || undefined, pageSize: 8, templates: 'false', sort: 'updatedAt' })
            .then((res) => {
              if (my !== seq || !results) return;
              results.replaceChildren();
              if (!res.items.length) {
                const li = document.createElement('li');
                li.className = 'doc-page-link-empty';
                li.textContent = '일치하는 문서가 없습니다';
                results.appendChild(li);
              }
              for (const hit of res.items) {
                const li = document.createElement('li');
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'doc-page-link-option';
                b.textContent = `${hit.icon ?? '📄'} ${hit.title || '제목 없음'}`;
                if (hit.path?.length) b.title = hit.path.join(' / ');
                b.addEventListener('mousedown', (e) => e.preventDefault());
                b.addEventListener('click', () => choose(hit));
                li.appendChild(b);
                results.appendChild(li);
              }
            })
            .catch(() => {
              /* 검색 실패 시 목록 유지 */
            });
        }, 200);
      };

      const render = () => {
        applyBlockDomAttrs(dom, current.attrs);
        dom.replaceChildren();
        inputRef = null;
        results = null;
        const id = current.attrs.pageId as string | null;
        if (!id || !UUID_RE.test(id)) {
          if (!editor.isEditable) return;
          const box = createNodeInput({
            placeholder: '연결할 문서 제목으로 검색',
            buttonLabel: '검색',
            ariaLabel: '연결할 문서 검색',
            onSubmit: (v) => search(v),
            onInput: (v) => search(v),
          });
          inputRef = box;
          results = document.createElement('ul');
          results.className = 'doc-page-link-results';
          results.setAttribute('aria-label', '문서 검색 결과');
          dom.append(box.el, results);
          search('');
          return;
        }
        const a = document.createElement('a');
        a.className = 'doc-page-link';
        a.href = `/admin/docs/${id}`;
        const icon = document.createElement('span');
        icon.className = 'doc-page-link-icon';
        icon.textContent = (current.attrs.icon as string | null) || '📄';
        const title = document.createElement('span');
        title.className = 'doc-page-link-title';
        title.textContent = (current.attrs.title as string | null) || '제목 없음';
        a.append(icon, title);
        a.addEventListener('click', (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          if (onOpenPage) {
            e.preventDefault();
            onOpenPage(id);
          }
        });
        dom.appendChild(a);
      };
      render();
      return {
        dom,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          const prev = current;
          current = updated;
          if (['pageId', 'title', 'icon'].some((k) => prev.attrs[k] !== updated.attrs[k])) render();
          else applyBlockDomAttrs(dom, updated.attrs);
          return true;
        },
        selectNode: () => {
          dom.classList.add('ProseMirror-selectednode');
          inputRef?.input.focus();
        },
        deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
        stopEvent: (e) => (!!inputRef && dom.contains(e.target as globalThis.Node) && e.type !== 'dragstart') || (e.type === 'click' && (e.target as HTMLElement).closest?.('a') !== null),
        ignoreMutation: () => true,
        destroy: () => {
          if (timer) clearTimeout(timer);
        },
      };
    };
  },
});
