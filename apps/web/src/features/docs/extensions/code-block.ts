import BaseCodeBlock from '@tiptap/extension-code-block';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { applyBlockDomAttrs } from './block-attrs';
import { CODE_LANGUAGES, normalizeLanguage } from './code-language';

export { CODE_LANGUAGES, normalizeLanguage };

type Lowlight = typeof import('./code-highlight-lib')['lowlight'];
interface HastNode { type: string; value?: string; children?: HastNode[]; properties?: { className?: string[] } }

let lib: Lowlight | null = null;
let libPromise: Promise<Lowlight> | null = null;
/** 강조 플러그인이 붙은 편집기들 (라이브러리 로딩 후 다시 계산) */
const views = new Set<EditorView>();
const highlightKey = new PluginKey<DecorationSet>('docCodeHighlight');

/** highlight.js 는 코드 블록이 처음 보일 때 불러온다 (문서 화면 첫 로딩 크기 절감) */
function loadLib(): Promise<Lowlight> {
  libPromise ??= import('./code-highlight-lib').then((m) => {
    lib = m.lowlight;
    // 기다리던 편집기들의 강조를 다시 계산
    // 장식 계산 중(트랜잭션 적용 중)에 불렸을 수 있으므로 다음 틱에 갱신
    setTimeout(() => {
      for (const v of views) if (!v.isDestroyed) v.dispatch(v.state.tr.setMeta(highlightKey, 'refresh'));
    }, 0);
    return lib;
  });
  return libPromise;
}

function flatten(nodes: HastNode[], classes: string[], out: { text: string; classes: string[] }[]) {
  for (const n of nodes) {
    const cls = n.properties?.className ? [...classes, ...n.properties.className] : classes;
    if (n.children) flatten(n.children, cls, out);
    else out.push({ text: n.value ?? '', classes: cls });
  }
}

/** 코드 블록 하나의 강조 장식 */
function blockDecorations(node: PMNode, pos: number): Decoration[] {
  const lang = normalizeLanguage(node.attrs.language);
  if (!lang || lang === 'plaintext') return [];
  if (!lib) {
    void loadLib();
    return [];
  }
  if (!lib.registered(lang)) return [];
  const text = node.textContent;
  // 아주 긴 코드는 강조 생략 (입력 지연 방지)
  if (!text || text.length > 50_000) return [];
  const parts: { text: string; classes: string[] }[] = [];
  flatten(lib.highlight(lang, text).children as HastNode[], [], parts);
  const out: Decoration[] = [];
  let from = pos + 1;
  for (const p of parts) {
    const to = from + p.text.length;
    if (p.classes.length) out.push(Decoration.inline(from, to, { class: p.classes.join(' ') }));
    from = to;
  }
  return out;
}

function eachCodeBlock(doc: PMNode, from: number, to: number, name: string, fn: (node: PMNode, pos: number) => void) {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === name) {
      fn(node, pos);
      return false;
    }
    // 텍스트 블록 안은 볼 필요 없음
    return !node.isTextblock;
  });
}

/**
 * 구문 강조 플러그인 (증분 계산): 바뀐 범위에 걸친 코드 블록만 다시 강조하고 나머지 장식은 위치만 옮긴다.
 * (기본 lowlight 확장은 입력마다 문서 전체를 두 번 훑어 큰 문서에서 느림)
 */
function codeHighlightPlugin(name: string) {
  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, { doc }) => {
        const decos: Decoration[] = [];
        eachCodeBlock(doc, 0, doc.content.size, name, (n, p) => decos.push(...blockDecorations(n, p)));
        return DecorationSet.create(doc, decos);
      },
      apply: (tr: Transaction, set: DecorationSet) => {
        if (tr.getMeta(highlightKey) === 'refresh') {
          const decos: Decoration[] = [];
          eachCodeBlock(tr.doc, 0, tr.doc.content.size, name, (n, p) => decos.push(...blockDecorations(n, p)));
          return DecorationSet.create(tr.doc, decos);
        }
        if (!tr.docChanged) return set;
        let next = set.map(tr.mapping, tr.doc);
        // 바뀐 범위(최종 문서 좌표)
        const ranges: [number, number][] = [];
        tr.mapping.maps.forEach((map, i) => {
          map.forEach((_os, _oe, ns, ne) => {
            const rest = tr.mapping.slice(i + 1);
            ranges.push([rest.map(ns, -1), rest.map(ne, 1)]);
          });
        });
        const seen = new Set<number>();
        for (const [from, to] of ranges) {
          const a = Math.max(0, Math.min(from, tr.doc.content.size));
          const b = Math.max(a, Math.min(to, tr.doc.content.size));
          eachCodeBlock(tr.doc, a, b, name, (node, pos) => {
            if (seen.has(pos)) return;
            seen.add(pos);
            next = next.remove(next.find(pos, pos + node.nodeSize)).add(tr.doc, blockDecorations(node, pos));
          });
        }
        return next;
      },
    },
    props: {
      decorations: (state) => highlightKey.getState(state),
    },
    view: (view) => {
      views.add(view);
      return { destroy: () => views.delete(view) };
    },
  });
}

/**
 * 코드 블록: 구문 강조(lowlight/highlight.js, 번들·지연 로딩) + 언어 선택 + 복사 버튼.
 * 노드 이름은 기존과 같은 'codeBlock' 이라 저장된 문서와 호환된다.
 */
export const CodeBlock = BaseCodeBlock.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), codeHighlightPlugin(this.name)];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'doc-code-block';
      applyBlockDomAttrs(dom, node.attrs);
      const header = document.createElement('div');
      header.className = 'doc-code-header';
      header.contentEditable = 'false';

      const select = document.createElement('select');
      select.className = 'doc-code-lang';
      select.setAttribute('aria-label', '코드 언어');
      const fill = (lang: string | null) => {
        select.replaceChildren();
        const opts = [...CODE_LANGUAGES];
        if (lang && !opts.some((o) => o.value === lang)) opts.push({ value: lang, label: lang });
        for (const o of opts) {
          const el = document.createElement('option');
          el.value = o.value;
          el.textContent = o.label;
          select.appendChild(el);
        }
        select.value = lang ?? 'plaintext';
      };
      fill(normalizeLanguage(node.attrs.language));
      select.disabled = !editor.isEditable;
      select.addEventListener('change', () => {
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, language: select.value === 'plaintext' ? 'plaintext' : select.value }));
      });

      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'doc-code-copy';
      copy.textContent = '복사';
      copy.setAttribute('aria-label', '코드 복사');
      copy.addEventListener('mousedown', (e) => e.preventDefault());
      copy.addEventListener('click', () => {
        void navigator.clipboard?.writeText(current.textContent).then(
          () => {
            copy.textContent = '복사됨';
            setTimeout(() => (copy.textContent = '복사'), 1500);
          },
          () => {
            copy.textContent = '복사 실패';
          },
        );
      });
      header.append(select, copy);

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      const setLangClass = (lang: string | null) => {
        code.className = lang ? `language-${lang}` : '';
      };
      setLangClass(normalizeLanguage(node.attrs.language));
      pre.appendChild(code);
      dom.append(header, pre);
      return {
        dom,
        contentDOM: code,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          const lang = normalizeLanguage(updated.attrs.language);
          if (lang !== normalizeLanguage(current.attrs.language)) {
            fill(lang);
            setLangClass(lang);
          }
          current = updated;
          applyBlockDomAttrs(dom, updated.attrs);
          return true;
        },
        stopEvent: (e) => header.contains(e.target as globalThis.Node),
        ignoreMutation: (m) => m.type !== 'selection' && (header.contains(m.target) || m.target === dom),
      };
    };
  },
}).configure({ defaultLanguage: 'plaintext', HTMLAttributes: {} });
