import { marked } from 'marked';
import { CODE_LANGUAGES, normalizeLanguage } from '../extensions/code-language';
import { resolveEmbed } from '../extensions/embed-providers';
import type { JSONNode } from '../extensions/markdown';
import { fileUrl, mediaKind } from '../media/file-types';
import { dirName, notionIdFromUrl, resolveHref } from './paths';

/**
 * 노션 페이지(Markdown 또는 HTML 내보내기) → Tiptap 문서 JSON.
 * 마크다운은 marked 로 HTML 을 만든 뒤, 두 형식 모두 같은 DOM 변환기를 거친다.
 * 노션 전용 구조: 콜아웃(<aside>, figure.callout), 토글(<details>, ul.toggle), 할 일, 코드(언어), 수식($$, figure.equation),
 * 표, 단(column-list), 북마크·임베드, 하위 페이지 링크(link-to-page), 인라인 데이터베이스, 이미지·첨부 파일.
 */

type Mark = NonNullable<JSONNode['marks']>[number];

export interface PageRefTarget { kind: 'page'; id: string; title: string; icon?: string | null }
export interface DbRefTarget { kind: 'db'; id: string; title: string; /** 이 페이지 소속 → 링크 자리에 인라인 데이터베이스 블록 */ inlineHere: boolean }
export interface FileRefTarget { kind: 'file'; id: string; name: string; size: number | null; mime: string }
export interface FailedFileTarget { kind: 'failed'; name: string; reason: string }
export type RefTarget = PageRefTarget | DbRefTarget | FileRefTarget | FailedFileTarget;

export interface ConvertContext {
  /** 이 페이지 파일의 내보내기 안 경로 (상대 링크 기준) */
  path: string;
  /** 내보내기 안 경로(풀린 상대 경로) → 대상 */
  target: (path: string) => RefTarget | null;
  /** notion.so 주소의 페이지 ID → 대상 */
  notionTarget?: (notionId: string) => PageRefTarget | DbRefTarget | null;
  /** HTML 내보내기의 페이지 안 n번째 인라인 데이터베이스 표 */
  inlineCollection?: (ordinal: number) => DbRefTarget | null;
  /** 문서 제목 (본문 첫 줄의 같은 제목 제거) */
  title?: string;
  /** 행 페이지: 맨 위 속성 줄(키: 값)의 키 목록 — 제거 */
  propertyKeys?: Set<string>;
}

export interface ConvertResult {
  doc: JSONNode;
  /** 쓰인 첨부 파일 경로 */
  usedFiles: Set<string>;
  /** 인라인 블록으로 들어간 데이터베이스 ID */
  placedDatabases: Set<string>;
  /** 찾지 못한 내부 링크 */
  brokenLinks: string[];
  icon?: string;
  coverPath?: string;
}

const EMOJI_START = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*|[\u{1F1E6}-\u{1F1FF}]{2})\s*/u;
const SAFE_HREF = /^(https?:|mailto:|tel:)/i;
const HEADING = /^H([1-6])$/;
const INLINE_TAGS = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'BR', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'I', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'DEL', 'INS', 'STRIKE', 'FONT', 'LABEL', 'INPUT', 'IMG', 'VIDEO', 'AUDIO', 'SOURCE', 'IFRAME']);
const MEDIA_TAGS = new Set(['IMG', 'VIDEO', 'AUDIO', 'IFRAME']);
const DOC_COLORS = new Set(['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']);
const LANGS = new Set(CODE_LANGUAGES.map((l) => l.value));

// ───────────── 마크다운 전처리 ─────────────

const encodeAttr = (s: string) => encodeURIComponent(s);

/** 코드 펜스 밖에서만 변환 */
function outsideFences(md: string, fn: (seg: string) => string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let buf: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (buf.length) out.push(fn(buf.join('\n')));
    buf = [];
  };
  for (const line of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) fence = null;
      continue;
    }
    if (m) {
      flush();
      fence = m[1];
      out.push(line);
      continue;
    }
    buf.push(line);
  }
  flush();
  return out.join('\n');
}

/** 노션 마크다운 → marked 가 이해하는 형태 (수식·콜아웃·토글 정리) */
export function preprocessMarkdown(md: string): string {
  return outsideFences(md, (seg) => {
    let s = seg;
    // $$ 수식 블록 (여러 줄 또는 한 줄)
    s = s.replace(/(^|\n)[ \t]*\$\$([\s\S]+?)\$\$[ \t]*(?=\n|$)/g, (_m, pre: string, tex: string) => `${pre}\n<div data-math-block="${encodeAttr(tex.trim())}"></div>\n`);
    // 인라인 $수식$ (인라인 코드 안은 그대로). "$5 and $10" 같은 금액은 피한다
    s = s.replace(/(`+)[\s\S]*?\1|\$(?=[^\s$])((?:\\\$|[^$\n])+?)(?<=[^\s\\])\$(?!\d)/g, (m, tick: string | undefined, tex: string | undefined) =>
      tick || tex === undefined ? m : `<span data-math-inline="${encodeAttr(tex)}"></span>`,
    );
    // <aside>/<details> 안의 마크다운이 해석되도록 빈 줄로 띄운다
    s = s.replace(/^[ \t]*(<\/?(?:aside|details)(?:\s[^>]*)?>)[ \t]*$/gim, '\n$1\n');
    s = s.replace(/^[ \t]*<summary>([\s\S]*?)<\/summary>[ \t]*$/gim, (_m, inner: string) => `\n<summary>${marked.parseInline(inner, { async: false }) as string}</summary>\n`);
    return s;
  });
}

/** 맨 위 "# 제목"(문서 제목과 같으면) 과 행 페이지 속성 줄 제거. 제목 앞 이모지는 아이콘으로 */
export function stripMarkdownHeader(md: string, title?: string, propertyKeys?: Set<string>): { md: string; icon?: string } {
  let s = md.replace(/\r\n?/g, '\n');
  let icon: string | undefined;
  const h = /^\s*#[ \t]+(.+)\n?/.exec(s);
  if (h) {
    let t = h[1].trim();
    const e = EMOJI_START.exec(t);
    if (e && title && t.slice(e[0].length).trim() === title) {
      icon = e[1];
      t = t.slice(e[0].length).trim();
    }
    if (!title || t === title || t.replace(/\s+/g, ' ') === title.replace(/\s+/g, ' ')) s = s.slice(h[0].length);
  }
  if (propertyKeys?.size) {
    const m = /^\s*\n?((?:[^\n:]{1,100}:[^\n]*\n?)+)/.exec(s);
    if (m) {
      const lines = m[1].split('\n').filter((l) => l.trim());
      if (lines.length && lines.every((l) => propertyKeys.has(l.slice(0, l.indexOf(':')).trim()))) s = s.slice(m[0].length);
    }
  }
  return { md: s, icon };
}

// ───────────── DOM 준비 ─────────────

export interface PageDom {
  root: Element;
  icon?: string;
  coverSrc?: string;
  title?: string;
}

export function markdownDom(markdown: string, title?: string, propertyKeys?: Set<string>): PageDom {
  const { md, icon } = stripMarkdownHeader(markdown, title, propertyKeys);
  const html = marked.parse(preprocessMarkdown(md), { gfm: true, breaks: true, async: false }) as string;
  const dom = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  return { root: dom.body, icon };
}

/** 노션 HTML 내보내기 페이지: 머리글(아이콘·커버·제목·속성 표)을 떼고 본문만 */
export function htmlDom(html: string): PageDom {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const article = dom.querySelector('article') ?? dom.body;
  const header = article.querySelector('header');
  const iconEl = header?.querySelector('.page-header-icon');
  const iconText = iconEl?.querySelector('.icon')?.textContent?.trim() || iconEl?.textContent?.trim();
  const icon = iconText && EMOJI_START.test(iconText) ? EMOJI_START.exec(iconText)![1] : undefined;
  const coverSrc = header?.querySelector('img.page-cover-image')?.getAttribute('src') ?? undefined;
  const title = (header?.querySelector('.page-title') ?? dom.querySelector('title'))?.textContent?.trim() || undefined;
  header?.remove();
  const body = article.querySelector('.page-body') ?? article;
  return { root: body, icon, coverSrc, title };
}

/** 본문이 참조하는 로컬 파일·페이지 경로 (업로드 대상 수집) */
export function localRefs(root: Element, path: string): string[] {
  const dir = dirName(path);
  const out = new Set<string>();
  root.querySelectorAll('img[src], video[src], audio[src], source[src], a[href]').forEach((el) => {
    const raw = el.getAttribute(el.tagName === 'A' ? 'href' : 'src') ?? '';
    const p = resolveHref(dir, raw);
    if (p) out.add(p);
  });
  return [...out];
}

// ───────────── DOM → Tiptap JSON ─────────────

type Seg = { inline: JSONNode } | { block: JSONNode };

class Converter {
  private dir: string;
  private links = new WeakMap<JSONNode, RefTarget | { kind: 'external'; href: string }>();
  readonly usedFiles = new Set<string>();
  readonly placedDatabases = new Set<string>();
  readonly brokenLinks: string[] = [];
  private collectionOrdinal = 0;

  constructor(private ctx: ConvertContext) {
    this.dir = dirName(ctx.path);
  }

  private resolve(raw: string): RefTarget | { kind: 'external'; href: string } | null {
    const href = raw.trim();
    if (!href) return null;
    const nid = notionIdFromUrl(href);
    if (nid) {
      const t = this.ctx.notionTarget?.(nid);
      if (t) return t;
    }
    if (SAFE_HREF.test(href)) return { kind: 'external', href };
    const p = resolveHref(this.dir, href);
    if (!p) return null;
    const t = this.ctx.target(p);
    if (t) {
      if (t.kind === 'file' || t.kind === 'failed') this.usedFiles.add(p);
      return t;
    }
    this.brokenLinks.push(href);
    return null;
  }

  // ── 미디어 ──
  private mediaNode(t: FileRefTarget, caption?: string | null, alt?: string | null): JSONNode {
    const kind = mediaKind(t.mime);
    const cap = caption?.trim() || null;
    if (kind === 'image') return { type: 'image', attrs: { src: fileUrl(t.id), alt: alt || t.name, title: null, fileId: t.id, caption: cap } };
    const base = { fileId: t.id, name: t.name, size: t.size, mime: t.mime, caption: cap };
    if (kind === 'video') return { type: 'videoBlock', attrs: base };
    if (kind === 'audio') return { type: 'audioBlock', attrs: base };
    if (kind === 'pdf') return { type: 'pdfBlock', attrs: base };
    return { type: 'fileAttachment', attrs: { href: fileUrl(t.id), name: t.name, size: t.size, mime: t.mime, fileId: t.id } };
  }

  private failedNode(t: FailedFileTarget): JSONNode {
    return { type: 'paragraph', content: [{ type: 'text', text: `⚠️ 첨부 파일을 가져오지 못했습니다: ${t.name} (${t.reason})`, marks: [{ type: 'italic' }] }] };
  }

  /** 웹 주소 → 임베드(허용 서비스) 또는 북마크 */
  private webBlock(url: string, title?: string | null, description?: string | null): JSONNode {
    if (resolveEmbed(url)) return { type: 'embed', attrs: { url } };
    return { type: 'bookmark', attrs: { url, title: title?.trim() || null, description: description?.trim() || null, image: null, siteName: null } };
  }

  private mediaFromElement(el: Element, caption?: string | null): JSONNode | null {
    const src = el.getAttribute('src') ?? el.querySelector('source[src]')?.getAttribute('src') ?? '';
    const alt = el.getAttribute('alt');
    if (el.tagName === 'IMG' && (el.getAttribute('width') === '40px' || /^\/?icons\//.test(alt ?? ''))) return null; // 노션 콜아웃 아이콘
    if (el.tagName === 'IFRAME') return /^https?:/i.test(src) ? this.webBlock(src) : null;
    const t = this.resolve(src);
    if (!t) return null;
    if (t.kind === 'file') return this.mediaNode(t, caption, alt);
    if (t.kind === 'failed') return this.failedNode(t);
    if (t.kind === 'external' && el.tagName === 'IMG' && /^https:/i.test(t.href)) return { type: 'image', attrs: { src: t.href, alt: alt || null, title: null, caption: caption?.trim() || null } };
    if (t.kind === 'external') return this.webBlock(t.href);
    return null;
  }

  // ── 인라인 ──
  private text(text: string, marks: Mark[]): JSONNode | null {
    if (!text) return null;
    let ms = marks;
    if (ms.some((m) => m.type === 'code')) ms = ms.filter((m) => m.type === 'code' || m.type === 'link');
    // 같은 종류 마크 중복 제거
    const seen = new Set<string>();
    ms = ms.filter((m) => (seen.has(m.type) ? false : (seen.add(m.type), true)));
    return { type: 'text', text, ...(ms.length ? { marks: ms } : {}) };
  }

  private colorMarks(el: Element): Mark[] {
    const out: Mark[] = [];
    for (const cls of [...el.classList]) {
      const m = /^highlight-([a-z]+?)(_background)?$/.exec(cls);
      if (!m || !DOC_COLORS.has(m[1])) continue;
      out.push(m[2] ? { type: 'bgColor', attrs: { color: m[1] } } : { type: 'textColor', attrs: { color: m[1] } });
    }
    return out;
  }

  private walkInline(node: Node, marks: Mark[], out: Seg[], pre = false) {
    if (node.nodeType === 3) {
      const raw = node.textContent ?? '';
      const t = this.text(pre ? raw : raw.replace(/[ \t\n\r\f]+/g, ' '), marks);
      if (t) out.push({ inline: t });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName;
    if (el.hasAttribute('data-math-inline')) {
      out.push({ inline: { type: 'mathInline', attrs: { latex: safeDecode(el.getAttribute('data-math-inline') ?? '') } } });
      return;
    }
    if (el.classList.contains('notion-text-equation-token') || (tag === 'SPAN' && [...el.children].some((c) => c.classList.contains('katex') || c.tagName === 'MATH'))) {
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? el.textContent ?? '';
      out.push({ inline: { type: 'mathInline', attrs: { latex: tex.trim() } } });
      return;
    }
    if (MEDIA_TAGS.has(tag)) {
      const n = this.mediaFromElement(el);
      if (n) out.push({ block: n });
      else if (tag === 'IMG' && el.getAttribute('alt') && !(el.getAttribute('width') === '40px')) {
        const t = this.text(`[${el.getAttribute('alt')}]`, marks);
        if (t) out.push({ inline: t });
      }
      return;
    }
    if (tag === 'BR') {
      out.push({ inline: { type: 'hardBreak' } });
      return;
    }
    if (tag === 'INPUT' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') return;
    if (tag === 'DIV' && (el.classList.contains('checkbox'))) return;
    let ms = [...marks, ...this.colorMarks(el)];
    if (tag === 'STRONG' || tag === 'B') ms.push({ type: 'bold' });
    else if (tag === 'EM' || tag === 'I') ms.push({ type: 'italic' });
    else if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') ms.push({ type: 'strike' });
    else if (tag === 'U' || tag === 'INS') ms.push({ type: 'underline' });
    else if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') ms.push({ type: 'code' });
    else if (tag === 'A') {
      const href = el.getAttribute('href') ?? '';
      const t = this.resolve(href);
      // 첨부 파일 링크 안에 이미지가 들어 있으면 (노션 HTML: <a href=img><img></a>) 이미지 하나로
      if (t && (t.kind === 'file' || t.kind === 'failed') && el.querySelector('img')) {
        out.push({ block: t.kind === 'file' ? this.mediaNode(t, null, el.querySelector('img')?.getAttribute('alt')) : this.failedNode(t) });
        return;
      }
      const linkHref = !t ? null : t.kind === 'page' ? `/admin/docs/${t.id}` : t.kind === 'db' ? `/admin/docs/db/${t.id}` : t.kind === 'file' ? fileUrl(t.id) : t.kind === 'external' ? t.href : null;
      if (linkHref) ms = [...ms.filter((m) => m.type !== 'link'), { type: 'link', attrs: { href: linkHref } }];
      const start = out.length;
      el.childNodes.forEach((c) => this.walkInline(c, ms, out, pre));
      if (t) for (let i = start; i < out.length; i++) { const s = out[i]; if ('inline' in s) this.links.set(s.inline, t); }
      return;
    }
    if (!INLINE_TAGS.has(tag)) {
      // 인라인 문맥 속 블록 요소 (예: 목록 안 <div>) — 블록으로 꺼낸다
      for (const b of this.blockOf(el)) out.push({ block: b });
      return;
    }
    el.childNodes.forEach((c) => this.walkInline(c, ms, out, pre));
  }

  /** 문단 하나로 만들 인라인 노드 정리 (앞뒤 공백·줄바꿈) */
  private tidy(nodes: JSONNode[]): JSONNode[] {
    const out = [...nodes];
    while (out.length && (out[0].type === 'hardBreak' || (out[0].type === 'text' && !out[0].text!.trim()))) out.shift();
    while (out.length && (out[out.length - 1].type === 'hardBreak' || (out[out.length - 1].type === 'text' && !out[out.length - 1].text!.trim()))) out.pop();
    const retext = (n: JSONNode, text: string): JSONNode => {
      const copy = { ...n, text };
      const lt = this.links.get(n);
      if (lt) this.links.set(copy, lt);
      return copy;
    };
    if (out[0]?.type === 'text') out[0] = retext(out[0], out[0].text!.replace(/^\s+/, ''));
    const last = out.length - 1;
    if (out[last]?.type === 'text') out[last] = retext(out[last], out[last].text!.replace(/\s+$/, ''));
    // 이웃한 같은 마크 텍스트 합치기
    const merged: JSONNode[] = [];
    for (const n of out) {
      const prev = merged[merged.length - 1];
      if (n.type === 'text' && prev?.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(n.marks ?? []) && this.links.get(prev) === this.links.get(n)) {
        merged[merged.length - 1] = retext(prev, prev.text! + n.text!);
      } else merged.push(n);
    }
    return merged.filter((n) => n.type !== 'text' || n.text);
  }

  /** 링크 하나만 있는 문단 → 페이지 링크·인라인 DB·첨부·북마크 블록 */
  private paragraph(inlines: JSONNode[]): JSONNode[] {
    const content = this.tidy(inlines);
    if (!content.length) return [];
    if (content.length === 1 && content[0].type === 'text') {
      const t = this.links.get(content[0]);
      const label = content[0].text!.trim();
      if (t?.kind === 'page') return [{ type: 'pageLink', attrs: { pageId: t.id, title: t.title || label, icon: t.icon ?? null } }];
      if (t?.kind === 'db' && t.inlineHere && !this.placedDatabases.has(t.id)) {
        this.placedDatabases.add(t.id);
        return [{ type: 'inlineDatabase', attrs: { databaseId: t.id, blockId: null, linked: false } }];
      }
      if (t?.kind === 'file') return [this.mediaNode(t)];
      if (t?.kind === 'failed') return [this.failedNode(t)];
      if (t?.kind === 'external' && /^https?:/i.test(t.href) && sameUrl(label, t.href)) return [this.webBlock(t.href)];
    }
    return [{ type: 'paragraph', content }];
  }

  private segsToBlocks(segs: Seg[]): JSONNode[] {
    const out: JSONNode[] = [];
    let run: JSONNode[] = [];
    const flush = () => {
      if (run.length) out.push(...this.paragraph(run));
      run = [];
    };
    for (const s of segs) {
      if ('inline' in s) run.push(s.inline);
      else {
        flush();
        out.push(s.block);
      }
    }
    flush();
    return out;
  }

  /** 컨테이너의 자식들 → 블록 목록 */
  blocks(parent: Element): JSONNode[] {
    const out: JSONNode[] = [];
    let pending: Seg[] = [];
    const flush = () => {
      if (pending.length) out.push(...this.segsToBlocks(pending));
      pending = [];
    };
    parent.childNodes.forEach((c) => {
      if (c.nodeType === 3 || (c.nodeType === 1 && INLINE_TAGS.has((c as Element).tagName) && !(c as Element).hasAttribute('data-math-block'))) {
        this.walkInline(c, [], pending);
        return;
      }
      if (c.nodeType !== 1) return;
      flush();
      out.push(...this.blockOf(c as Element));
    });
    flush();
    return mergeLists(out);
  }

  private nonEmpty(blocks: JSONNode[]): JSONNode[] {
    return blocks.length ? blocks : [{ type: 'paragraph' }];
  }

  private inlineOnly(el: Element): { inline: JSONNode[]; after: JSONNode[] } {
    const segs: Seg[] = [];
    el.childNodes.forEach((c) => this.walkInline(c, [], segs));
    const inline: JSONNode[] = [];
    const after: JSONNode[] = [];
    for (const s of segs) {
      if ('inline' in s) inline.push(s.inline);
      else after.push(s.block);
    }
    return { inline: this.tidy(inline), after };
  }

  private listItem(li: Element, task: boolean): { item: JSONNode; checked: boolean } {
    let checked = false;
    // 마크다운 체크박스(<input>) 또는 노션 HTML(div.checkbox)
    const box = checkboxOf(li);
    if (box) {
      checked = box.tagName === 'INPUT' ? (box as HTMLInputElement).checked || box.hasAttribute('checked') : box.classList.contains('checkbox-on');
      box.remove();
    }
    let content = this.blocks(li);
    if (content[0]?.type !== 'paragraph') content = [{ type: 'paragraph' }, ...content];
    return { item: task ? { type: 'taskItem', attrs: { checked }, content } : { type: 'listItem', content }, checked };
  }

  private list(el: Element): JSONNode[] {
    const items = [...el.children].filter((c) => c.tagName === 'LI');
    if (!items.length) return this.blocks(el);
    // 노션 HTML 토글 목록: ul.toggle > li > details
    if (el.classList.contains('toggle') || items.every((li) => li.children.length === 1 && li.firstElementChild?.tagName === 'DETAILS' && !li.textContent?.replace(li.firstElementChild.textContent ?? '', '').trim())) {
      return items.flatMap((li) => (li.firstElementChild?.tagName === 'DETAILS' ? this.blockOf(li.firstElementChild) : this.blocks(li)));
    }
    const isTask = el.classList.contains('to-do-list') || items.every((li) => checkboxOf(li));
    const nodes = items.map((li) => this.listItem(li, isTask).item);
    if (isTask) return [{ type: 'taskList', content: nodes }];
    if (el.tagName === 'OL') {
      const start = Number(el.getAttribute('start')) || 1;
      return [{ type: 'orderedList', attrs: { start }, content: nodes }];
    }
    return [{ type: 'bulletList', content: nodes }];
  }

  private table(el: Element): JSONNode[] {
    if (el.classList.contains('collection-content')) {
      const db = this.ctx.inlineCollection?.(this.collectionOrdinal++) ?? null;
      if (db) {
        this.placedDatabases.add(db.id);
        return [{ type: 'inlineDatabase', attrs: { databaseId: db.id, blockId: null, linked: false } }];
      }
    }
    const trs: Element[] = [];
    const walk = (p: Element) => {
      for (const c of [...p.children]) {
        if (c.tagName === 'TR') trs.push(c);
        else if (c.tagName === 'THEAD' || c.tagName === 'TBODY' || c.tagName === 'TFOOT') walk(c);
      }
    };
    walk(el);
    const rows = trs.map((tr) => [...tr.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH').map((c) => ({
      type: c.tagName === 'TH' ? 'tableHeader' : 'tableCell',
      content: this.nonEmpty(this.blocks(c)),
    })));
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (!width) return [];
    const content = rows.filter((r) => r.length).map((r) => ({
      type: 'tableRow',
      content: [...r, ...Array.from({ length: width - r.length }, () => ({ type: 'tableCell', content: [{ type: 'paragraph' }] }))],
    }));
    return [{ type: 'table', content }];
  }

  private callout(el: Element, iconEl?: Element | null, bodyEl?: Element | null): JSONNode {
    let emoji = '💡';
    const iconText = iconEl?.textContent?.trim();
    if (iconText && EMOJI_START.test(iconText)) emoji = EMOJI_START.exec(iconText)![1];
    iconEl?.remove();
    const body = bodyEl ?? el;
    // 마크다운: 첫 글자가 이모지면 아이콘으로
    if (!iconEl) {
      const first = firstText(body);
      if (first) {
        const m = EMOJI_START.exec(first.textContent ?? '');
        if (m) {
          emoji = m[1];
          first.nodeValue = (first.nodeValue ?? '').slice(m[0].length);
        }
      }
    }
    return { type: 'callout', attrs: { emoji }, content: this.nonEmpty(this.blocks(body)) };
  }

  private toggle(details: Element): JSONNode {
    const summary = [...details.children].find((c) => c.tagName === 'SUMMARY');
    // 노션 "토글 제목 1·2·3": <summary><h1>…</h1></summary> 또는 글자 크기 스타일
    let level = 0;
    if (summary) {
      const only = summary.children.length === 1 && !summary.textContent?.replace(summary.children[0].textContent ?? '', '').trim() ? summary.children[0] : null;
      const hm = only ? /^H([1-6])$/.exec(only.tagName) : null;
      if (only && hm) {
        level = Math.min(3, Number(hm[1]));
        only.replaceWith(...Array.from(only.childNodes));
      } else {
        const fs = /font-size:\s*([\d.]+)em/i.exec(summary.getAttribute('style') ?? '');
        const size = fs ? Number(fs[1]) : 0;
        level = size >= 1.7 ? 1 : size >= 1.4 ? 2 : size >= 1.15 ? 3 : 0;
      }
    }
    const head = summary ? this.inlineOnly(summary) : { inline: [], after: [] };
    summary?.remove();
    const body = this.blocks(details);
    return {
      type: 'toggle',
      attrs: { open: details.hasAttribute('open'), ...(level ? { level } : {}) },
      content: [
        { type: 'toggleSummary', ...(head.inline.length ? { content: head.inline } : {}) },
        { type: 'toggleContent', content: this.nonEmpty([...head.after, ...body]) },
      ],
    };
  }

  private code(el: Element): JSONNode[] {
    const codeEl = el.querySelector('code') ?? el;
    const cls = [...codeEl.classList, ...el.classList].find((c) => c.startsWith('language-'));
    const rawLang = cls ? cls.slice('language-'.length) : '';
    const lang = rawLang.toLowerCase();
    const text = (codeEl.textContent ?? '').replace(/\n$/, '');
    if (lang === 'math' || lang === 'latex' || lang === 'tex') return [{ type: 'mathBlock', attrs: { latex: text } }];
    const norm = normalizeLanguage(lang.replace(/[\s_]+/g, ''));
    const language = norm && LANGS.has(norm) ? norm : 'plaintext';
    return [{ type: 'codeBlock', attrs: { language }, ...(text ? { content: [{ type: 'text', text }] } : {}) }];
  }

  private figure(el: Element): JSONNode[] {
    const cls = el.classList;
    if (cls.contains('callout')) {
      const kids = [...el.children];
      const iconHolder = kids.find((k) => k.querySelector('.icon') || EMOJI_START.test(k.textContent?.trim() ?? '')) ?? null;
      const body = kids.find((k) => k !== iconHolder) ?? null;
      return [this.callout(el, iconHolder, body)];
    }
    if (cls.contains('equation')) {
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? el.textContent ?? '';
      return [{ type: 'mathBlock', attrs: { latex: tex.trim() } }];
    }
    if (cls.contains('link-to-page')) {
      const a = el.querySelector('a');
      const t = a ? this.resolve(a.getAttribute('href') ?? '') : null;
      if (t?.kind === 'page') return [{ type: 'pageLink', attrs: { pageId: t.id, title: t.title, icon: t.icon ?? null } }];
      if (t?.kind === 'db') {
        if (t.inlineHere && !this.placedDatabases.has(t.id)) {
          this.placedDatabases.add(t.id);
          return [{ type: 'inlineDatabase', attrs: { databaseId: t.id, blockId: null, linked: false } }];
        }
        return [{ type: 'paragraph', content: [{ type: 'text', text: t.title, marks: [{ type: 'link', attrs: { href: `/admin/docs/db/${t.id}` } }] }] }];
      }
      return this.blocks(el);
    }
    if (cls.contains('bookmark')) {
      const a = el.querySelector('a[href]');
      const href = a?.getAttribute('href') ?? '';
      if (/^https?:/i.test(href)) return [this.webBlock(href, el.querySelector('.bookmark-title')?.textContent, el.querySelector('.bookmark-description')?.textContent)];
    }
    const caption = el.querySelector('figcaption')?.textContent ?? null;
    const media = el.querySelector('img, video, audio, iframe');
    if (media) {
      const n = this.mediaFromElement(media, caption);
      if (n) return [n];
    }
    // 노션 HTML 첨부 파일·임베드: <figure><div class="source"><a href="…">
    const source = el.querySelector('.source a[href], a[href]');
    if (source && !el.querySelector('p, ul, ol, table')) {
      const t = this.resolve(source.getAttribute('href') ?? '');
      if (t?.kind === 'file') return [this.mediaNode(t, caption)];
      if (t?.kind === 'failed') return [this.failedNode(t)];
      if (t?.kind === 'external' && /^https?:/i.test(t.href)) return [this.webBlock(t.href)];
    }
    el.querySelector('figcaption')?.remove();
    return this.blocks(el);
  }

  blockOf(el: Element): JSONNode[] {
    const tag = el.tagName;
    const h = HEADING.exec(tag);
    if (h) {
      const { inline, after } = this.inlineOnly(el);
      return [...(inline.length ? [{ type: 'heading', attrs: { level: Math.min(3, Number(h[1])) }, content: inline }] : []), ...after];
    }
    if (el.hasAttribute('data-math-block')) return [{ type: 'mathBlock', attrs: { latex: safeDecode(el.getAttribute('data-math-block') ?? '') } }];
    switch (tag) {
      case 'P': {
        const segs: Seg[] = [];
        el.childNodes.forEach((c) => this.walkInline(c, this.colorMarks(el), segs));
        return this.segsToBlocks(segs);
      }
      case 'UL':
      case 'OL':
        return this.list(el);
      case 'PRE':
        return this.code(el);
      case 'BLOCKQUOTE':
        return [{ type: 'blockquote', content: this.nonEmpty(this.blocks(el)) }];
      case 'HR':
        return [{ type: 'horizontalRule' }];
      case 'TABLE':
        return this.table(el);
      case 'ASIDE':
        return [this.callout(el)];
      case 'DETAILS':
        return [this.toggle(el)];
      case 'FIGURE':
        return this.figure(el);
      case 'NAV':
        return el.classList.contains('table_of_contents') ? [{ type: 'tableOfContents' }] : this.blocks(el);
      case 'HEADER':
      case 'SCRIPT':
      case 'STYLE':
      case 'TEMPLATE':
      case 'SUMMARY':
        return [];
      case 'DIV': {
        if (el.classList.contains('column-list')) {
          const cols = [...el.children].filter((c) => c.classList.contains('column'));
          if (cols.length > 1) return [{ type: 'columns', content: cols.map((c) => ({ type: 'column', content: this.nonEmpty(this.blocks(c)) })) }];
        }
        if (el.classList.contains('equation-container')) {
          const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '';
          if (tex) return [{ type: 'mathBlock', attrs: { latex: tex.trim() } }];
        }
        if (el.classList.contains('collection-content')) {
          const table = el.querySelector('table.collection-content');
          if (table) return this.table(table);
        }
        return this.blocks(el);
      }
      default:
        if (MEDIA_TAGS.has(tag)) {
          const n = this.mediaFromElement(el);
          return n ? [n] : [];
        }
        return this.blocks(el);
    }
  }
}

/** 목록 항목 맨 앞 체크박스 (마크다운 <input>, 노션 HTML div.checkbox) */
function checkboxOf(li: Element): Element | null {
  for (const c of [...li.children]) {
    if ((c.tagName === 'INPUT' && c.getAttribute('type') === 'checkbox') || c.classList.contains('checkbox')) return c;
    if (c.tagName === 'P') {
      const inner = [...c.children].find((x) => x.tagName === 'INPUT' && x.getAttribute('type') === 'checkbox');
      if (inner) return inner;
    }
  }
  return null;
}

function firstText(el: Node): Node | null {
  for (const c of [...el.childNodes]) {
    if (c.nodeType === 3 && (c.textContent ?? '').trim()) return c;
    if (c.nodeType === 1) {
      const t = firstText(c);
      if (t) return t;
    }
  }
  return null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function sameUrl(a: string, b: string): boolean {
  const n = (s: string) => s.trim().replace(/\/+$/, '').replace(/^https?:\/\//i, '').toLowerCase();
  return n(a) === n(b);
}

/** 노션 HTML 은 목록 항목마다 <ul> 을 따로 만든다 → 이웃한 같은 종류 목록을 합친다 */
export function mergeLists(blocks: JSONNode[]): JSONNode[] {
  const out: JSONNode[] = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    if (prev && (b.type === 'bulletList' || b.type === 'taskList' || b.type === 'orderedList') && prev.type === b.type) {
      out[out.length - 1] = { ...prev, content: [...(prev.content ?? []), ...(b.content ?? [])] };
    } else out.push(b);
  }
  return out;
}

/** DOM → Tiptap 문서 */
export function convertDom(page: PageDom, ctx: ConvertContext): ConvertResult {
  const c = new Converter(ctx);
  const content = c.blocks(page.root);
  return {
    doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] },
    usedFiles: c.usedFiles,
    placedDatabases: c.placedDatabases,
    brokenLinks: c.brokenLinks,
    icon: page.icon,
    coverPath: page.coverSrc ? (resolveHref(dirName(ctx.path), page.coverSrc) ?? undefined) : undefined,
  };
}

/** 페이지 원본(.md 또는 .html) → DOM */
export function pageDom(source: string, format: 'md' | 'html', title?: string, propertyKeys?: Set<string>): PageDom {
  if (format === 'html') {
    const d = htmlDom(source);
    // 행 페이지의 속성 표는 머리글 안에 있어 이미 빠졌다
    return d;
  }
  return markdownDom(source, title, propertyKeys);
}
