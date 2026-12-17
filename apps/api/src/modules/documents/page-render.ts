/**
 * 문서(Tiptap/ProseMirror JSON) → HTML / Markdown 변환 (서버 전용, 스키마 비의존).
 *
 * 사용처: 공개 웹 공유 보기(/s/:token), 내보내기(.md/.html/.zip), 인쇄(PDF) 보기.
 * - 모든 텍스트·속성은 이스케이프한다. 허용 목록에 없는 노드는 "자리표시자"로 바꾼다
 *   (공개 보기에서 인라인 데이터베이스·내부 임베드 같은 사내 데이터가 새지 않게).
 * - 링크는 http(s)/mailto/tel 만 허용한다. 내부 파일 주소(/api/v1/files/:id/download)는 호출자가 넘긴
 *   fileUrl 로 바꾼다(공개 보기: 토큰 범위 서명 URL, 내보내기: zip 안 상대 경로).
 * - @사람 멘션은 이름만, @문서 멘션은 제목 텍스트만(호출자가 pageHref 를 주면 링크).
 * - 선택 영역 댓글 마크(inlineComment)는 출력하지 않는다.
 */

export interface PmNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: PmNode[];
}

export interface RenderOptions {
  /** 내부 파일 ID → 출력할 주소. null 이면 링크 없이 이름만 */
  fileUrl?: (fileId: string, kind: 'image' | 'file') => string | null;
  /** 문서 멘션 → 링크 주소 (null 이면 텍스트만) */
  pageHref?: (pageId: string) => string | null;
  /** 외부(https) 이미지 표시 여부 (기본 true) */
  externalImages?: boolean;
}

/** 선택 영역 댓글 마크 이름 (웹 extensions/inline-comment.ts 와 같아야 함) */
export const INLINE_COMMENT_MARK = 'inlineComment';

const FILE_URL_RE = /^\/api\/v1\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/download(?:[?#].*)?$/i;
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i;

/** renderHtml 이 내용을 그대로 표시하는 노드 */
const RENDERED_TYPES = new Set([
  'doc', 'text', 'paragraph', 'heading', 'hardBreak', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'blockquote', 'codeBlock',
  'horizontalRule', 'image', 'table', 'tableRow', 'tableHeader', 'tableCell', 'toggle', 'toggleSummary', 'toggleContent', 'callout', 'fileAttachment', 'mention',
]);

export const PLACEHOLDER_TEXT = '이 블록은 여기에서 표시할 수 없습니다.';

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** 내부 파일 주소면 파일 ID */
export function internalFileId(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = FILE_URL_RE.exec(url.trim());
  return m ? m[1].toLowerCase() : null;
}

function walk(node: PmNode | null | undefined, fn: (n: PmNode) => void) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  if (Array.isArray(node.content)) for (const c of node.content) walk(c, fn);
}

/** 본문이 참조하는 내부 파일 ID (이미지·파일 첨부·링크·그 밖의 src/href 속성) */
export function collectFileIds(doc: unknown): string[] {
  const out = new Set<string>();
  walk(doc as PmNode, (n) => {
    for (const v of Object.values(n.attrs ?? {})) {
      const id = internalFileId(v);
      if (id) out.add(id);
    }
    for (const m of n.marks ?? []) {
      const id = internalFileId(m.attrs?.href);
      if (id) out.add(id);
    }
  });
  return [...out];
}

/** 본문에 남아 있는 선택 영역 댓글 스레드 ID */
export function collectCommentAnchors(doc: unknown): Set<string> {
  const out = new Set<string>();
  walk(doc as PmNode, (n) => {
    for (const m of n.marks ?? []) {
      if (m.type === INLINE_COMMENT_MARK && typeof m.attrs?.threadId === 'string') out.add(m.attrs.threadId);
    }
  });
  return out;
}

const marksKey = (marks: PmNode['marks']) => JSON.stringify((marks ?? []).map((m) => [m.type, sortObj(m.attrs ?? {})]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
function sortObj(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * 선택 영역 댓글 마크를 제거하고 같은 서식의 이웃 텍스트를 합친 정규형.
 * "댓글 마크만 바뀐 변경"인지 판단할 때 앞뒤 문서를 이 형태로 비교한다.
 */
export function stripInlineComments(doc: unknown): unknown {
  const norm = (n: PmNode): PmNode => {
    const out: PmNode = { type: n.type };
    if (n.attrs && Object.keys(n.attrs).length) out.attrs = sortObj(n.attrs);
    if (typeof n.text === 'string') out.text = n.text;
    const marks = (n.marks ?? []).filter((m) => m.type !== INLINE_COMMENT_MARK).map((m) => ({ type: m.type, ...(m.attrs && Object.keys(sortObj(m.attrs)).length ? { attrs: sortObj(m.attrs) } : {}) }));
    if (marks.length) out.marks = marks.sort((a, b) => a.type.localeCompare(b.type));
    if (Array.isArray(n.content)) {
      const merged: PmNode[] = [];
      for (const c of n.content.map(norm)) {
        const prev = merged[merged.length - 1];
        if (prev && prev.type === 'text' && c.type === 'text' && marksKey(prev.marks) === marksKey(c.marks)) prev.text = (prev.text ?? '') + (c.text ?? '');
        else merged.push(c);
      }
      out.content = merged.filter((c) => c.type !== 'text' || (c.text ?? '').length > 0);
    }
    return out;
  };
  return norm((doc ?? { type: 'doc', content: [] }) as PmNode);
}

/** 문서의 평문 앞부분 (공개 보기 설명 등) */
export function plainExcerpt(doc: unknown, max = 160): string {
  const parts: string[] = [];
  let len = 0;
  // 공개 보기에서 표시하는 블록의 글자만 (자리표시자로 바뀌는 블록의 내용은 넣지 않는다)
  const visit = (n: PmNode | undefined) => {
    if (!n || typeof n !== 'object' || len > max) return;
    if (n.type && !RENDERED_TYPES.has(n.type)) return;
    if (typeof n.text === 'string') {
      parts.push(n.text);
      len += n.text.length;
    }
    for (const c of n.content ?? []) visit(c);
  };
  visit(doc as PmNode);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// ───────────────────────── HTML ─────────────────────────

function safeHref(href: unknown, opts: RenderOptions): string | null {
  if (typeof href !== 'string') return null;
  const fileId = internalFileId(href);
  if (fileId) return opts.fileUrl ? opts.fileUrl(fileId, 'file') : null;
  const v = href.trim();
  return SAFE_LINK.test(v) ? v : null;
}

function renderMarksHtml(text: string, marks: PmNode['marks'], opts: RenderOptions): string {
  let html = escapeHtml(text).replace(/\n/g, '<br>');
  for (const m of marks ?? []) {
    switch (m.type) {
      case 'bold': html = `<strong>${html}</strong>`; break;
      case 'italic': html = `<em>${html}</em>`; break;
      case 'strike': html = `<s>${html}</s>`; break;
      case 'underline': html = `<u>${html}</u>`; break;
      case 'code': html = `<code>${html}</code>`; break;
      case 'subscript': html = `<sub>${html}</sub>`; break;
      case 'superscript': html = `<sup>${html}</sup>`; break;
      case 'highlight': {
        const c = typeof m.attrs?.color === 'string' && COLOR_RE.test(m.attrs.color) ? ` style="background-color:${escapeHtml(m.attrs.color)}"` : '';
        html = `<mark${c}>${html}</mark>`;
        break;
      }
      case 'textStyle': {
        const c = typeof m.attrs?.color === 'string' && COLOR_RE.test(m.attrs.color) ? m.attrs.color : null;
        if (c) html = `<span style="color:${escapeHtml(c)}">${html}</span>`;
        break;
      }
      case 'link': {
        const href = safeHref(m.attrs?.href, opts);
        if (href) html = `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow" target="_blank">${html}</a>`;
        break;
      }
      default:
        // inlineComment 등 표시하지 않는 마크
        break;
    }
  }
  return html;
}

function placeholderHtml(): string {
  return `<div class="doc-placeholder" role="note">${escapeHtml(PLACEHOLDER_TEXT)}</div>`;
}

export function renderHtml(doc: unknown, opts: RenderOptions = {}): string {
  const children = (n: PmNode) => (n.content ?? []).map(node).join('');
  const node = (n: PmNode): string => {
    if (!n || typeof n !== 'object') return '';
    const a = n.attrs ?? {};
    switch (n.type) {
      case 'doc': return children(n);
      case 'text': return renderMarksHtml(n.text ?? '', n.marks, opts);
      case 'paragraph': return `<p>${children(n) || '<br>'}</p>`;
      case 'heading': {
        const lv = Math.min(6, Math.max(1, Number(a.level) || 1));
        return `<h${lv}>${children(n)}</h${lv}>`;
      }
      case 'hardBreak': return '<br>';
      case 'bulletList': return `<ul>${children(n)}</ul>`;
      case 'orderedList': {
        const start = Number(a.start);
        return `<ol${Number.isInteger(start) && start !== 1 ? ` start="${start}"` : ''}>${children(n)}</ol>`;
      }
      case 'listItem': return `<li>${children(n)}</li>`;
      case 'taskList': return `<ul class="task-list">${children(n)}</ul>`;
      case 'taskItem': return `<li class="task-item" data-checked="${a.checked ? 'true' : 'false'}"><input type="checkbox" disabled${a.checked ? ' checked' : ''} aria-label="${a.checked ? '완료' : '미완료'}"><div>${children(n)}</div></li>`;
      case 'blockquote': return `<blockquote>${children(n)}</blockquote>`;
      case 'codeBlock': {
        const lang = typeof a.language === 'string' && /^[\w+#-]{1,30}$/.test(a.language) ? ` class="language-${escapeHtml(a.language)}"` : '';
        return `<pre><code${lang}>${(n.content ?? []).map((c) => escapeHtml(c.text ?? '')).join('')}</code></pre>`;
      }
      case 'horizontalRule': return '<hr>';
      case 'image': {
        const fileId = internalFileId(a.src);
        let src: string | null = null;
        if (fileId) src = opts.fileUrl ? opts.fileUrl(fileId, 'image') : null;
        else if (typeof a.src === 'string' && /^https:/i.test(a.src.trim()) && opts.externalImages !== false) src = a.src.trim();
        if (!src) return placeholderHtml();
        const title = typeof a.title === 'string' && a.title ? ` title="${escapeHtml(a.title)}"` : '';
        return `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(a.alt ?? '')}"${title} loading="lazy"></figure>`;
      }
      case 'table': return `<div class="table-wrap"><table>${children(n)}</table></div>`;
      case 'tableRow': return `<tr>${children(n)}</tr>`;
      case 'tableHeader':
      case 'tableCell': {
        const tag = n.type === 'tableHeader' ? 'th' : 'td';
        const cs = Number(a.colspan) > 1 ? ` colspan="${Number(a.colspan)}"` : '';
        const rs = Number(a.rowspan) > 1 ? ` rowspan="${Number(a.rowspan)}"` : '';
        return `<${tag}${cs}${rs}>${children(n)}</${tag}>`;
      }
      case 'toggle': {
        const lv = a.level === 1 || a.level === 2 || a.level === 3 ? ` toggle-h${a.level}` : '';
        return `<details class="toggle${lv}"${a.open === false ? '' : ' open'}>${children(n)}</details>`;
      }
      case 'toggleSummary': return `<summary>${children(n)}</summary>`;
      case 'toggleContent': return `<div class="toggle-content">${children(n)}</div>`;
      case 'callout': return `<div class="callout"><span class="callout-emoji" aria-hidden="true">${escapeHtml(typeof a.emoji === 'string' ? a.emoji.slice(0, 8) : '💡')}</span><div>${children(n)}</div></div>`;
      case 'fileAttachment': {
        const href = safeHref(a.href, opts);
        const name = escapeHtml(a.name ?? '파일');
        const size = Number(a.size) > 0 ? ` <span class="file-size">(${escapeHtml(formatBytes(Number(a.size)))})</span>` : '';
        return href ? `<p class="file-attachment">📎 <a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow" target="_blank">${name}</a>${size}</p>` : `<p class="file-attachment">📎 ${name}${size}</p>`;
      }
      case 'mention': {
        const label = escapeHtml(a.label ?? '');
        if (a.kind === 'page') {
          const href = typeof a.id === 'string' && opts.pageHref ? opts.pageHref(a.id) : null;
          return href ? `<a class="mention" href="${escapeHtml(href)}">📄 ${label}</a>` : `<span class="mention">📄 ${label}</span>`;
        }
        return `<span class="mention">@${label}</span>`;
      }
      // 15단계: 날짜 멘션은 표기만, 버튼 블록은 편집기 전용이라 내보내지 않는다
      case 'dateMention': return `<time class="date-mention">${escapeHtml(typeof a.label === 'string' ? a.label : typeof a.date === 'string' ? a.date : '')}</time>`;
      case 'buttonBlock': return '';
      default:
        // 허용 목록에 없는 블록(인라인 데이터베이스·임베드 등)은 공개·내보내기에서 내용을 노출하지 않는다
        return placeholderHtml();
    }
  };
  return node((doc ?? { type: 'doc', content: [] }) as PmNode);
}

// ───────────────────────── Markdown ─────────────────────────

const mdEscape = (s: string) => s.replace(/([\\`*_[\]#<>|~])/g, '\\$1');

function renderMarksMd(text: string, marks: PmNode['marks'], opts: RenderOptions): string {
  const isCode = (marks ?? []).some((m) => m.type === 'code');
  let out = isCode ? `\`${text.replace(/`/g, 'ˋ')}\`` : mdEscape(text);
  for (const m of marks ?? []) {
    switch (m.type) {
      case 'bold': out = `**${out}**`; break;
      case 'italic': out = `*${out}*`; break;
      case 'strike': out = `~~${out}~~`; break;
      case 'highlight': out = `==${out}==`; break;
      case 'link': {
        const href = safeHref(m.attrs?.href, opts);
        if (href) out = `[${out}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
        break;
      }
      default: break;
    }
  }
  return out;
}

export function renderMarkdown(doc: unknown, opts: RenderOptions = {}): string {
  const inline = (n: PmNode): string =>
    (n.content ?? [])
      .map((c) => {
        if (c.type === 'text') return renderMarksMd(c.text ?? '', c.marks, opts);
        if (c.type === 'hardBreak') return '  \n';
        if (c.type === 'mention') {
          const label = mdEscape(String(c.attrs?.label ?? ''));
          if (c.attrs?.kind !== 'page') return `@${label}`;
          const href = typeof c.attrs?.id === 'string' && opts.pageHref ? opts.pageHref(c.attrs.id) : null;
          return href ? `[📄 ${label}](${href})` : `📄 ${label}`;
        }
        if (c.type === 'image') return block(c, '').trim();
        if (c.type === 'dateMention') return String(c.attrs?.label ?? c.attrs?.date ?? '');
        return inline(c);
      })
      .join('');
  const indentLines = (s: string, pad: string) => s.split('\n').map((l, i) => (i === 0 || !l ? l : pad + l)).join('\n');
  const listItems = (n: PmNode, indent: string, marker: (i: number) => string): string =>
    (n.content ?? [])
      .map((li, i) => {
        const m = marker(i);
        const body = (li.content ?? []).map((c) => block(c, '')).join('').trim();
        return `${indent}${m}${indentLines(body, indent + ' '.repeat(m.length))}\n`;
      })
      .join('');
  const block = (n: PmNode, indent: string): string => {
    const a = n.attrs ?? {};
    switch (n.type) {
      case 'doc': return (n.content ?? []).map((c) => block(c, indent)).join('');
      case 'paragraph': return `${inline(n)}\n\n`;
      case 'heading': return `${'#'.repeat(Math.min(6, Math.max(1, Number(a.level) || 1)))} ${inline(n)}\n\n`;
      case 'bulletList': return `${listItems(n, indent, () => '- ')}\n`;
      case 'orderedList': {
        const start = Number.isInteger(Number(a.start)) ? Number(a.start) : 1;
        return `${listItems(n, indent, (i) => `${start + i}. `)}\n`;
      }
      case 'taskList': return `${(n.content ?? []).map((li) => `${indent}- [${li.attrs?.checked ? 'x' : ' '}] ${indentLines((li.content ?? []).map((c) => block(c, '')).join('').trim(), indent + '  ')}\n`).join('')}\n`;
      case 'blockquote': return `${(n.content ?? []).map((c) => block(c, '')).join('').trim().split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;
      case 'codeBlock': {
        const lang = typeof a.language === 'string' && /^[\w+#-]{1,30}$/.test(a.language) ? a.language : '';
        const code = (n.content ?? []).map((c) => c.text ?? '').join('');
        const fence = code.includes('```') ? '~~~~' : '```';
        return `${fence}${lang}\n${code}\n${fence}\n\n`;
      }
      case 'horizontalRule': return '---\n\n';
      case 'image': {
        const fileId = internalFileId(a.src);
        const src = fileId ? (opts.fileUrl ? opts.fileUrl(fileId, 'image') : null) : typeof a.src === 'string' && /^https?:/i.test(a.src) ? a.src : null;
        if (!src) return `*(${PLACEHOLDER_TEXT})*\n\n`;
        return `![${mdEscape(String(a.alt ?? ''))}](${src.replace(/[()\s]/g, encodeURIComponent)})\n\n`;
      }
      case 'table': {
        const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => (c.content ?? []).map((p) => inline(p)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')));
        if (!rows.length) return '';
        const cols = Math.max(...rows.map((r) => r.length));
        const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`;
        return `${line(rows[0])}\n| ${Array.from({ length: cols }, () => '---').join(' | ')} |\n${rows.slice(1).map(line).join('\n')}\n\n`;
      }
      case 'toggle': {
        const summary = (n.content ?? []).find((c) => c.type === 'toggleSummary');
        const body = (n.content ?? []).find((c) => c.type === 'toggleContent');
        return `<details>\n<summary>${escapeHtml(summary ? inline(summary) : '')}</summary>\n\n${body ? block(body, '') : ''}</details>\n\n`;
      }
      case 'toggleContent': return (n.content ?? []).map((c) => block(c, indent)).join('');
      case 'callout': {
        const body = (n.content ?? []).map((c) => block(c, '')).join('').trim();
        const emoji = typeof a.emoji === 'string' ? a.emoji.slice(0, 8) : '💡';
        return `${`${emoji} ${body}`.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;
      }
      case 'fileAttachment': {
        const href = safeHref(a.href, opts);
        const name = mdEscape(String(a.name ?? '파일'));
        return href ? `📎 [${name}](${href.replace(/[()\s]/g, encodeURIComponent)})\n\n` : `📎 ${name}\n\n`;
      }
      case 'buttonBlock': return '';
      default:
        if (n.type === 'text' || n.type === 'mention' || n.type === 'dateMention') return inline({ content: [n] });
        return `*(${PLACEHOLDER_TEXT})*\n\n`;
    }
  };
  return block((doc ?? { type: 'doc', content: [] }) as PmNode, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 내보내기·인쇄용 독립 HTML 문서의 기본 스타일 (외부 리소스 없음) */
export const EXPORT_CSS = `
body{font-family:-apple-system,BlinkMacSystemFont,"Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif;line-height:1.7;color:#111;max-width:780px;margin:40px auto;padding:0 20px}
h1.page-title{font-size:2.2em;margin:.2em 0 .6em}
img{max-width:100%;height:auto}
pre{background:#f5f5f5;padding:12px;border-radius:6px;overflow:auto}
code{background:#f3f3f3;padding:0 4px;border-radius:3px}
pre code{background:none;padding:0}
blockquote{border-left:3px solid #ccc;margin:0;padding-left:14px;color:#444}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
.callout{display:flex;gap:10px;background:#f7f7f5;border-radius:6px;padding:12px}
.task-list{list-style:none;padding-left:4px}.task-item{display:flex;gap:8px}
.doc-placeholder{border:1px dashed #bbb;color:#777;padding:10px;border-radius:6px;font-size:.9em}
.mention{background:#f0f0f0;border-radius:4px;padding:0 3px}
.toggle summary{cursor:pointer;font-weight:500}.toggle-h1>summary,.toggle-h2>summary,.toggle-h3>summary{font-weight:700;line-height:1.3}.toggle-h1>summary{font-size:1.875em}.toggle-h2>summary{font-size:1.5em}.toggle-h3>summary{font-size:1.25em}
`;

export function standaloneHtml(title: string, bodyHtml: string, opts: { icon?: string | null; noindex?: boolean } = {}): string {
  const t = escapeHtml(title || '제목 없음');
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${opts.noindex === false ? '' : '<meta name="robots" content="noindex,nofollow">'}
<title>${t}</title><style>${EXPORT_CSS}</style></head>
<body><h1 class="page-title">${opts.icon ? `${escapeHtml(opts.icon)} ` : ''}${t}</h1>
${bodyHtml}
</body></html>
`;
}
