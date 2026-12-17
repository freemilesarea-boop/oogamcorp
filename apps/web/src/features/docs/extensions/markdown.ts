import { marked, type Token, type Tokens } from 'marked';
import { normalizeLanguage } from './code-language';

/**
 * 마크다운 ↔ Tiptap JSON (DOM 없이 동작 — 붙여넣기 변환·블록 복사·테스트 공용).
 * 지원: 제목, 문단, 굵게/기울임/취소선/인라인 코드/링크, 글머리·번호·체크 목록(중첩),
 * 인용, 코드 블록(언어), 구분선, 표, 이미지, $$수식$$.
 */

export interface JSONNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: JSONNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

type Mark = NonNullable<JSONNode['marks']>[number];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const SAFE_HREF = /^(https?:|mailto:|tel:|\/|#)/i;

function inline(tokens: Token[] | undefined, marks: Mark[] = []): JSONNode[] {
  const out: JSONNode[] = [];
  const pushText = (text: string, ms: Mark[]) => {
    if (!text) return;
    const prev = out[out.length - 1];
    const node: JSONNode = { type: 'text', text, ...(ms.length ? { marks: ms } : {}) };
    // 같은 마크의 이웃 텍스트는 합친다
    if (prev?.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(node.marks ?? [])) prev.text += text;
    else out.push(node);
  };
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'text': {
        const tt = t as Tokens.Text;
        if (tt.tokens?.length) out.push(...inline(tt.tokens, marks));
        else pushText(decodeEntities(tt.text), marks);
        break;
      }
      case 'escape':
        pushText(decodeEntities((t as Tokens.Escape).text), marks);
        break;
      case 'strong':
        out.push(...inline((t as Tokens.Strong).tokens, [...marks, { type: 'bold' }]));
        break;
      case 'em':
        out.push(...inline((t as Tokens.Em).tokens, [...marks, { type: 'italic' }]));
        break;
      case 'del':
        out.push(...inline((t as Tokens.Del).tokens, [...marks, { type: 'strike' }]));
        break;
      case 'codespan':
        pushText(decodeEntities((t as Tokens.Codespan).text), [...marks.filter((m) => m.type === 'link'), { type: 'code' }]);
        break;
      case 'link': {
        const l = t as Tokens.Link;
        const href = l.href.trim();
        const ms = SAFE_HREF.test(href) ? [...marks, { type: 'link', attrs: { href } }] : marks;
        out.push(...inline(l.tokens, ms));
        break;
      }
      case 'br':
        out.push({ type: 'hardBreak' });
        break;
      case 'image': {
        // 인라인 이미지는 대체 텍스트로 (블록 이미지는 block() 에서 처리)
        const img = t as Tokens.Image;
        pushText(img.text || img.href, marks);
        break;
      }
      case 'html':
        pushText((t as Tokens.HTML).text.replace(/<[^>]+>/g, ''), marks);
        break;
      default:
        if ('text' in t && typeof t.text === 'string') pushText(decodeEntities(t.text), marks);
    }
  }
  return out;
}

const paragraph = (content: JSONNode[]): JSONNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });

/** 이미지만 있는 문단 → 이미지 블록들 */
function imageBlocks(tokens: Token[] | undefined): JSONNode[] | null {
  const meaningful = (tokens ?? []).filter((t) => !(t.type === 'text' && !(t as Tokens.Text).text.trim()) && t.type !== 'br');
  if (!meaningful.length || !meaningful.every((t) => t.type === 'image')) return null;
  const out: JSONNode[] = [];
  for (const t of meaningful) {
    const img = t as Tokens.Image;
    if (/^https?:\/\//i.test(img.href) || img.href.startsWith('/')) out.push({ type: 'image', attrs: { src: img.href, alt: img.text || null, title: img.title || null } });
  }
  return out.length ? out : null;
}

function listItem(item: Tokens.ListItem, task: boolean): JSONNode {
  const content: JSONNode[] = [];
  for (const t of item.tokens) {
    if (t.type === 'text') content.push(paragraph(inline((t as Tokens.Text).tokens ?? [t])));
    else if (t.type === 'checkbox') continue;
    else content.push(...block([t]));
  }
  if (!content.length || content[0].type !== 'paragraph') content.unshift({ type: 'paragraph' });
  return task ? { type: 'taskItem', attrs: { checked: !!item.checked }, content } : { type: 'listItem', content };
}

function block(tokens: Token[]): JSONNode[] {
  const out: JSONNode[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'space':
        break;
      case 'heading': {
        const h = t as Tokens.Heading;
        out.push({ type: 'heading', attrs: { level: Math.min(3, Math.max(1, h.depth)) }, content: inline(h.tokens) });
        break;
      }
      case 'paragraph': {
        const p = t as Tokens.Paragraph;
        const math = p.text.trim().match(/^\$\$([\s\S]+)\$\$$/);
        if (math) {
          out.push({ type: 'mathBlock', attrs: { latex: math[1].trim() } });
          break;
        }
        const imgs = imageBlocks(p.tokens);
        if (imgs) out.push(...imgs);
        else out.push(paragraph(inline(p.tokens)));
        break;
      }
      case 'text': {
        const tt = t as Tokens.Text;
        out.push(paragraph(inline(tt.tokens ?? [tt])));
        break;
      }
      case 'blockquote': {
        const inner = block((t as Tokens.Blockquote).tokens);
        out.push({ type: 'blockquote', content: inner.length ? inner : [{ type: 'paragraph' }] });
        break;
      }
      case 'list': {
        const l = t as Tokens.List;
        const task = l.items.length > 0 && l.items.every((i) => i.task);
        const items = l.items.map((i) => listItem(i, task));
        if (task) out.push({ type: 'taskList', content: items });
        else if (l.ordered) out.push({ type: 'orderedList', attrs: { start: typeof l.start === 'number' ? l.start : 1 }, content: items });
        else out.push({ type: 'bulletList', content: items });
        break;
      }
      case 'code': {
        const c = t as Tokens.Code;
        const lang = (c.lang ?? '').trim().split(/\s+/)[0];
        if (lang === 'math' || lang === 'latex' || lang === 'tex') {
          out.push({ type: 'mathBlock', attrs: { latex: c.text } });
          break;
        }
        out.push({ type: 'codeBlock', attrs: { language: normalizeLanguage(lang) ?? 'plaintext' }, ...(c.text ? { content: [{ type: 'text', text: c.text }] } : {}) });
        break;
      }
      case 'hr':
        out.push({ type: 'horizontalRule' });
        break;
      case 'table': {
        const tb = t as Tokens.Table;
        const cell = (type: 'tableHeader' | 'tableCell', c: Tokens.TableCell): JSONNode => ({ type, content: [paragraph(inline(c.tokens))] });
        const rows: JSONNode[] = [{ type: 'tableRow', content: tb.header.map((h) => cell('tableHeader', h)) }];
        for (const r of tb.rows) rows.push({ type: 'tableRow', content: r.map((c) => cell('tableCell', c)) });
        out.push({ type: 'table', content: rows });
        break;
      }
      case 'html': {
        const text = (t as Tokens.HTML).text.replace(/<[^>]+>/g, '').trim();
        if (text) out.push(paragraph([{ type: 'text', text: decodeEntities(text) }]));
        break;
      }
      default:
        if ('text' in t && typeof t.text === 'string' && t.text.trim()) out.push(paragraph([{ type: 'text', text: t.text }]));
    }
  }
  return out;
}

/** 마크다운 문자열 → Tiptap 문서 JSON */
export function markdownToDoc(md: string): JSONNode {
  const tokens = marked.lexer(md.replace(/\r\n?/g, '\n'), { gfm: true });
  const content = block(tokens);
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

export { looksLikeMarkdown } from './markdown-detect';

// ───── JSON → 마크다운 (블록 복사) ─────

function escapeMd(s: string): string {
  return s.replace(/([\\`*_[\]#|])/g, '\\$1');
}

function inlineToMd(nodes: JSONNode[] | undefined): string {
  let s = '';
  for (const n of nodes ?? []) {
    if (n.type === 'text') {
      let t = n.marks?.some((m) => m.type === 'code') ? `\`${n.text ?? ''}\`` : escapeMd(n.text ?? '');
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') t = `**${t}**`;
        else if (m.type === 'italic') t = `*${t}*`;
        else if (m.type === 'strike') t = `~~${t}~~`;
      }
      const link = n.marks?.find((m) => m.type === 'link');
      if (link) t = `[${t}](${String(link.attrs?.href ?? '')})`;
      s += t;
    } else if (n.type === 'hardBreak') s += '  \n';
    else if (n.type === 'mention') s += `@${String(n.attrs?.label ?? '')}`;
    else if (n.type === 'mathInline') s += `$${String(n.attrs?.latex ?? '')}$`;
    else if (n.content) s += inlineToMd(n.content);
  }
  return s;
}

function blocksToMd(nodes: JSONNode[] | undefined, indent = ''): string[] {
  const out: string[] = [];
  for (const n of nodes ?? []) {
    const c = n.content;
    switch (n.type) {
      case 'paragraph':
        out.push(indent + inlineToMd(c));
        break;
      case 'heading':
        out.push(`${indent}${'#'.repeat(Number(n.attrs?.level) || 1)} ${inlineToMd(c)}`);
        break;
      case 'blockquote':
        out.push(blocksToMd(c).map((l) => `${indent}> ${l}`).join('\n'));
        break;
      case 'bulletList':
      case 'orderedList':
      case 'taskList': {
        let i = Number(n.attrs?.start) || 1;
        const lines: string[] = [];
        for (const item of c ?? []) {
          const marker = n.type === 'orderedList' ? `${i++}.` : n.type === 'taskList' ? `- [${item.attrs?.checked ? 'x' : ' '}]` : '-';
          const [first, ...rest] = item.content ?? [];
          lines.push(`${indent}${marker} ${first ? inlineToMd(first.content) : ''}`);
          const sub = blocksToMd(rest, `${indent}${' '.repeat(marker.length + 1)}`);
          if (sub.length) lines.push(sub.join('\n'));
        }
        out.push(lines.join('\n'));
        break;
      }
      case 'codeBlock': {
        const lang = n.attrs?.language && n.attrs.language !== 'plaintext' ? String(n.attrs.language) : '';
        out.push(`${indent}\`\`\`${lang}\n${(c ?? []).map((t) => t.text ?? '').join('')}\n${indent}\`\`\``);
        break;
      }
      case 'horizontalRule':
        out.push(`${indent}---`);
        break;
      case 'image':
        out.push(`${indent}![${String(n.attrs?.alt ?? '')}](${String(n.attrs?.src ?? '')})`);
        break;
      case 'mathBlock':
        out.push(`${indent}$$\n${String(n.attrs?.latex ?? '')}\n$$`);
        break;
      case 'bookmark':
      case 'embed':
        if (n.attrs?.url) out.push(`${indent}[${String(n.attrs.title ?? n.attrs.url)}](${String(n.attrs.url)})`);
        break;
      case 'pageLink':
        if (n.attrs?.pageId) out.push(`${indent}[${String(n.attrs.title ?? '문서')}](/admin/docs/${String(n.attrs.pageId)})`);
        break;
      case 'table': {
        const rows = (c ?? []).map((r) => (r.content ?? []).map((cell) => blocksToMd(cell.content).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')));
        if (!rows.length) break;
        const width = Math.max(...rows.map((r) => r.length));
        const fmt = (r: string[]) => `${indent}| ${Array.from({ length: width }, (_, k) => r[k] ?? '').join(' | ')} |`;
        out.push([fmt(rows[0]), `${indent}|${' --- |'.repeat(width)}`, ...rows.slice(1).map(fmt)].join('\n'));
        break;
      }
      case 'toggle': {
        const [summary, body] = c ?? [];
        const lv = Number(n.attrs?.level) || 0;
        out.push(`${indent}- ${lv >= 1 && lv <= 3 ? `${'#'.repeat(lv)} ` : ''}${inlineToMd(summary?.content)}`);
        const sub = blocksToMd(body?.content, `${indent}  `);
        if (sub.length) out.push(sub.join('\n'));
        break;
      }
      case 'callout':
        out.push(blocksToMd(c).map((l, k) => `${indent}> ${k === 0 ? `${String(n.attrs?.emoji ?? '💡')} ` : ''}${l}`).join('\n'));
        break;
      default:
        // 단·토글 본문 등 컨테이너는 안의 블록을 그대로 펼친다
        if (c) out.push(...blocksToMd(c, indent));
    }
  }
  return out;
}

/** Tiptap JSON(문서 또는 블록 배열) → 마크다운 */
export function docToMarkdown(doc: JSONNode | JSONNode[]): string {
  const nodes = Array.isArray(doc) ? doc : doc.type === 'doc' ? (doc.content ?? []) : [doc];
  return blocksToMd(nodes).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
