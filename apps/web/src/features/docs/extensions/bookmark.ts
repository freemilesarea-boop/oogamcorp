import { mergeAttributes, Node } from '@tiptap/react';
import { apiGet } from '@/lib/api';
import { applyBlockDomAttrs } from './block-attrs';
import { createNodeInput, updateNodeAttrs } from './node-input';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    bookmark: {
      /** 웹 북마크(링크 미리보기) 블록 삽입 */
      insertBookmark: (url?: string) => ReturnType;
    };
  }
}

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

const HTTP_URL = /^https?:\/\//i;

/** 입력값 → http(s) 주소 (스킴 생략 시 https) */
export function normalizeBookmarkUrl(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  const withScheme = HTTP_URL.test(t) ? t : /^[a-z][a-z0-9+.-]*:/i.test(t) ? null : `https://${t}`;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** 미리보기 정보는 서버(안전한 가져오기, /link-preview)에서 받아 노드 속성에 저장한다 → 다시 열 때는 요청하지 않음 */
export const Bookmark = Node.create({
  name: 'bookmark',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    const attr = (name: string) => ({ default: null, parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`), renderHTML: (a: Record<string, unknown>) => (a[name] ? { [`data-${name}`]: a[name] } : {}) });
    return { url: attr('url'), title: attr('title'), description: attr('description'), image: attr('image'), siteName: attr('site') };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="bookmark"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const url = typeof node.attrs.url === 'string' && HTTP_URL.test(node.attrs.url) ? node.attrs.url : '#';
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'bookmark' }), ['a', { href: url, rel: 'noopener noreferrer nofollow', target: '_blank' }, String(node.attrs.title || node.attrs.url || '')]];
  },
  addCommands() {
    return {
      insertBookmark:
        (url) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { url: url ? normalizeBookmarkUrl(url) : null } }),
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      let loadingFor: string | null = null;
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'bookmark');
      dom.contentEditable = 'false';
      let inputRef: ReturnType<typeof createNodeInput> | null = null;

      const fetchPreview = (url: string) => {
        if (loadingFor === url) return;
        loadingFor = url;
        apiGet<LinkPreview>('/link-preview', { url })
          .then((p) => {
            if (current.attrs.url !== url) return;
            updateNodeAttrs(editor, getPos, { title: p.title || new URL(url).hostname, description: p.description, image: p.image, siteName: p.siteName });
          })
          .catch(() => {
            if (current.attrs.url !== url) return;
            // 가져오지 못해도 주소 카드로 표시 (다시 요청하지 않도록 제목 채움)
            updateNodeAttrs(editor, getPos, { title: new URL(url).hostname });
          });
      };

      const render = () => {
        applyBlockDomAttrs(dom, current.attrs);
        dom.replaceChildren();
        inputRef = null;
        const url = current.attrs.url as string | null;
        if (!url || !HTTP_URL.test(url)) {
          if (!editor.isEditable) return;
          const box = createNodeInput({
            placeholder: '링크를 붙여 넣으세요 (https://…)',
            buttonLabel: '북마크 만들기',
            ariaLabel: '북마크 주소',
            onSubmit: (v) => {
              const u = normalizeBookmarkUrl(v);
              if (!u) {
                box.setError('http(s) 주소만 사용할 수 있습니다.');
                return;
              }
              updateNodeAttrs(editor, getPos, { url: u, title: null, description: null, image: null, siteName: null });
            },
          });
          inputRef = box;
          dom.appendChild(box.el);
          return;
        }
        const a = document.createElement('a');
        a.className = 'doc-bookmark';
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        const text = document.createElement('div');
        text.className = 'doc-bookmark-text';
        const title = document.createElement('div');
        title.className = 'doc-bookmark-title';
        title.textContent = (current.attrs.title as string | null) ?? '미리보기를 불러오는 중…';
        text.appendChild(title);
        if (current.attrs.description) {
          const d = document.createElement('div');
          d.className = 'doc-bookmark-desc';
          d.textContent = current.attrs.description as string;
          text.appendChild(d);
        }
        const link = document.createElement('div');
        link.className = 'doc-bookmark-url';
        link.textContent = url;
        text.appendChild(link);
        a.appendChild(text);
        const image = current.attrs.image as string | null;
        if (image && /^https:\/\//i.test(image)) {
          const img = document.createElement('img');
          img.className = 'doc-bookmark-image';
          img.src = image;
          img.alt = '';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.remove());
          a.appendChild(img);
        }
        // 편집 중에는 클릭이 블록 선택이 되도록, 이동은 Ctrl/⌘+클릭 또는 읽기 모드에서
        a.addEventListener('click', (e) => {
          if (editor.isEditable && !(e.metaKey || e.ctrlKey)) e.preventDefault();
        });
        dom.appendChild(a);
        if (!current.attrs.title && editor.isEditable) fetchPreview(url);
      };
      render();
      return {
        dom,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          const prev = current;
          current = updated;
          if (['url', 'title', 'description', 'image'].some((k) => prev.attrs[k] !== updated.attrs[k])) render();
          else applyBlockDomAttrs(dom, updated.attrs);
          return true;
        },
        selectNode: () => {
          dom.classList.add('ProseMirror-selectednode');
          inputRef?.input.focus();
        },
        deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
        stopEvent: (e) => !!inputRef && inputRef.el.contains(e.target as globalThis.Node),
        ignoreMutation: () => true,
      };
    };
  },
});
