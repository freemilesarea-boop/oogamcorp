import { mergeAttributes, Node } from '@tiptap/react';
import { applyBlockDomAttrs } from './block-attrs';
import { EMBED_PROVIDER_LABELS, resolveEmbed } from './embed-providers';
import { createNodeInput, updateNodeAttrs } from './node-input';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    embed: {
      /** 임베드 블록 삽입 (url 이 없으면 입력 폼 표시) */
      insertEmbed: (url?: string) => ReturnType;
    };
  }
}

/**
 * 외부 서비스 임베드 (YouTube·Vimeo·Google 지도·Figma·Loom 만).
 * 저장 값은 사용자가 입력한 원래 주소(url)이고, iframe 주소는 렌더링할 때 허용 목록 규칙으로만 만든다.
 */
export const Embed = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      url: { default: null, parseHTML: (el) => el.getAttribute('data-url'), renderHTML: (a) => (a.url ? { 'data-url': a.url } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="embed"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    // 정적 HTML(내보내기 등)에는 iframe 대신 링크만 남긴다
    const url = typeof HTMLAttributes['data-url'] === 'string' ? HTMLAttributes['data-url'] : '';
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'embed' }), ['a', { href: resolveEmbed(url) ? url : '#', rel: 'noopener noreferrer nofollow', target: '_blank' }, url]];
  },
  addCommands() {
    return {
      insertEmbed:
        (url) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { url: url ?? null } }),
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'embed');
      dom.contentEditable = 'false';
      let inputRef: ReturnType<typeof createNodeInput> | null = null;

      const render = () => {
        applyBlockDomAttrs(dom, current.attrs);
        dom.replaceChildren();
        inputRef = null;
        const url = current.attrs.url as string | null;
        const resolved = resolveEmbed(url);
        if (!resolved) {
          if (!editor.isEditable) {
            const p = document.createElement('p');
            p.className = 'doc-embed-empty';
            p.textContent = url ? `지원하지 않는 임베드 주소: ${url}` : '빈 임베드';
            dom.appendChild(p);
            return;
          }
          const box = createNodeInput({
            placeholder: 'YouTube·Vimeo·Google 지도·Figma·Loom 주소를 붙여 넣으세요',
            buttonLabel: '임베드',
            ariaLabel: '임베드 주소',
            onSubmit: (v) => {
              if (!resolveEmbed(v)) {
                box.setError('지원하는 서비스(YouTube, Vimeo, Google 지도, Figma, Loom)의 주소만 넣을 수 있습니다.');
                return;
              }
              updateNodeAttrs(editor, getPos, { url: v });
            },
          });
          if (url) box.setError('지원하지 않는 주소입니다.');
          inputRef = box;
          dom.appendChild(box.el);
          return;
        }
        const frameWrap = document.createElement('div');
        frameWrap.className = 'doc-embed-frame';
        frameWrap.style.paddingTop = `${resolved.aspect}%`;
        const iframe = document.createElement('iframe');
        iframe.src = resolved.src;
        iframe.title = `${EMBED_PROVIDER_LABELS[resolved.provider]} 임베드`;
        iframe.loading = 'lazy';
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allow = 'fullscreen; picture-in-picture; encrypted-media; clipboard-write';
        iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation');
        iframe.setAttribute('allowfullscreen', 'true');
        frameWrap.appendChild(iframe);
        const caption = document.createElement('a');
        caption.className = 'doc-embed-caption';
        caption.href = url!;
        caption.target = '_blank';
        caption.rel = 'noopener noreferrer nofollow';
        caption.textContent = `${EMBED_PROVIDER_LABELS[resolved.provider]} · 새 창에서 열기`;
        dom.append(frameWrap, caption);
      };
      render();
      return {
        dom,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          const changed = updated.attrs.url !== current.attrs.url;
          current = updated;
          if (changed) render();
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
