import { Extension } from '@tiptap/react';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { selectionUnit } from './block-utils';
import type { JSONNode } from './markdown';
import { looksLikeMarkdown } from './markdown-detect';

/** 마크다운 변환기(marked)는 필요할 때만 불러온다 */
const loadMarkdown = () => import('./markdown');

/** HTML 에 문서 구조(제목·목록·표 등)가 있으면 HTML 붙여넣기를 그대로 쓴다 */
const STRUCTURED_HTML = /<(h[1-6]|ul|ol|li|table|blockquote|pre|strong|b|em|i|a)\b/i;

/**
 * 붙여넣은 HTML 정리 (Google Docs·노션):
 * - Google Docs 의 바깥 <b style="font-weight:normal" id="docs-internal-guid-…"> 제거
 * - 인라인 style 의 굵게/기울임/취소선/밑줄 → 태그
 * - 노션 콜아웃(<aside>) → 콜아웃 블록
 */
export function cleanPastedHtml(html: string): string {
  let out = html;
  if (/docs-internal-guid/.test(out)) {
    out = out.replace(/<b[^>]*id="docs-internal-guid[^"]*"[^>]*>([\s\S]*)<\/b>/i, '$1');
    out = out.replace(/<span([^>]*)style="([^"]*)"([^>]*)>([\s\S]*?)<\/span>/gi, (m, a: string, style: string, b: string, inner: string) => {
      let s = inner;
      if (/font-weight:\s*(700|bold)/i.test(style)) s = `<strong>${s}</strong>`;
      if (/font-style:\s*italic/i.test(style)) s = `<em>${s}</em>`;
      if (/text-decoration[^;]*line-through/i.test(style)) s = `<s>${s}</s>`;
      if (/text-decoration[^;]*underline/i.test(style)) s = `<u>${s}</u>`;
      return `<span${a}${b}>${s}</span>`;
    });
  }
  out = out.replace(/<aside\b[^>]*>/gi, '<div data-type="callout">').replace(/<\/aside>/gi, '</div>');
  return out;
}

export const PasteMarkdown = Extension.create({
  name: 'pasteMarkdown',
  addKeyboardShortcuts() {
    return {
      // 선택 영역(없으면 현재 블록)을 마크다운으로 복사
      'Mod-Shift-c': () => {
        const { state } = this.editor;
        let nodes: JSONNode[];
        if (state.selection.empty) {
          const unit = selectionUnit(state);
          if (!unit) return false;
          nodes = [unit.node.toJSON() as JSONNode];
        } else {
          nodes = (state.selection.content().content.toJSON() ?? []) as JSONNode[];
        }
        void loadMarkdown().then((m) => navigator.clipboard?.writeText(m.docToMarkdown(nodes)));
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('pasteMarkdown'),
        props: {
          transformPastedHTML: (html) => cleanPastedHtml(html),
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (!data || data.files?.length) return false;
            const { $from } = view.state.selection;
            if ($from.parent.type.spec.code) return false;
            const text = data.getData('text/plain');
            const html = data.getData('text/html');
            if (html && STRUCTURED_HTML.test(html)) return false;
            if (!looksLikeMarkdown(text)) return false;
            event.preventDefault();
            void loadMarkdown().then((m) => {
              if (view.isDestroyed) return;
              let slice: Slice;
              try {
                slice = Slice.maxOpen(Fragment.from(view.state.schema.nodeFromJSON(m.markdownToDoc(text)).content));
              } catch {
                // 변환 실패 시 평문으로
                view.dispatch(view.state.tr.insertText(text).scrollIntoView());
                return;
              }
              view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('uiEvent', 'paste'));
            });
            return true;
          },
        },
      }),
    ];
  },
});
