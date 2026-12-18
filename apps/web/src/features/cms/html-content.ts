/**
 * "직접 만든 화면(HTML)" 블록의 글자·링크를 코드 없이 고치기.
 * HTML 원본을 DOMParser 로 읽어(스크립트는 실행되지 않음) 화면에 보이는 글자 조각을 순서대로 뽑고,
 * 고친 값을 같은 순서로 되돌려 넣는다.
 */

export interface HtmlTextItem {
  /** 본문 안 글자 조각 순번 (같은 HTML 이면 항상 같은 순서) */
  index: number;
  text: string;
  /** 이 글자가 들어 있는 링크 주소 (없으면 '') */
  href: string;
}

export interface HtmlTextEdit { index: number; text?: string; href?: string }

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'TITLE', 'HEAD', 'TEXTAREA']);

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function textNodes(doc: Document): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3) {
        if ((c.nodeValue ?? '').trim()) out.push(c as Text);
      } else if (c.nodeType === 1 && !SKIP.has((c as Element).tagName.toUpperCase())) {
        walk(c);
      }
    }
  };
  if (doc.body) walk(doc.body);
  return out;
}

const linkOf = (t: Text): HTMLAnchorElement | null => (t.parentElement?.closest('a') as HTMLAnchorElement | null) ?? null;

/** 화면에 보이는 글자 조각 목록 */
export function extractHtmlTexts(html: string): HtmlTextItem[] {
  return textNodes(parse(html)).map((t, index) => ({ index, text: (t.nodeValue ?? '').trim(), href: linkOf(t)?.getAttribute('href') ?? '' }));
}

/** 링크 주소 검사: 사이트 경로(/…), #, https/http, mailto, tel 만 */
export function checkHtmlLink(href: string): string | null {
  const v = href.trim();
  if (!v) return null;
  if (/^(\/(?!\/)|#|https?:\/\/|mailto:|tel:)/i.test(v)) return null;
  return '링크는 /로 시작하는 사이트 주소, https:// 주소, mailto:, tel: 만 쓸 수 있습니다.';
}

/** 링크 대상: 사이트 안 이동은 같은 창(_top), 외부 사이트는 새 창 */
export function linkTarget(href: string): '_top' | '_blank' | null {
  if (href.startsWith('#')) return null;
  return /^https?:\/\//i.test(href) ? '_blank' : '_top';
}

function setLink(a: HTMLAnchorElement, href: string) {
  a.setAttribute('href', href);
  const target = linkTarget(href);
  if (target) a.setAttribute('target', target);
  else a.removeAttribute('target');
  if (target === '_blank') a.setAttribute('rel', 'noopener noreferrer');
  else a.removeAttribute('rel');
}

/** 링크가 없는 글자에 링크 달기: 글자만 담은 요소는 요소째 링크로, 아니면 글자만 감싼다 */
function addLink(doc: Document, t: Text, href: string) {
  const parent = t.parentElement;
  const soleText = parent && parent !== doc.body && parent.textContent?.trim() === (t.nodeValue ?? '').trim() && !parent.querySelector('a, button, input, select');
  const a = doc.createElement('a');
  if (soleText && parent) {
    for (const attr of Array.from(parent.attributes)) a.setAttribute(attr.name, attr.value);
    while (parent.firstChild) a.appendChild(parent.firstChild);
    parent.replaceWith(a);
  } else {
    t.replaceWith(a);
    a.appendChild(t);
    a.setAttribute('style', 'color:inherit');
  }
  const style = a.getAttribute('style') ?? '';
  if (!/text-decoration/i.test(style)) a.setAttribute('style', `${style}${style && !style.trim().endsWith(';') ? ';' : ''}text-decoration:none;cursor:pointer`);
  setLink(a, href);
}

/** 원래 문서의 doctype 을 살려 문자열로 */
function serialize(doc: Document, original: string): string {
  const doctype = original.match(/^\s*<!doctype[^>]*>/i)?.[0].trim();
  return `${doctype ? `${doctype}\n` : ''}${doc.documentElement.outerHTML}\n`;
}

/** 고친 글자·링크를 HTML 에 반영 */
export function applyHtmlTextEdits(html: string, edits: HtmlTextEdit[]): string {
  const doc = parse(html);
  const nodes = textNodes(doc);
  for (const e of edits) {
    const t = nodes[e.index];
    if (!t) continue;
    if (e.text !== undefined) {
      const raw = t.nodeValue ?? '';
      const lead = raw.match(/^\s*/)?.[0] ?? '';
      const trail = raw.match(/\s*$/)?.[0] ?? '';
      t.nodeValue = `${lead}${e.text}${trail}`;
    }
    if (e.href !== undefined) {
      const href = e.href.trim();
      if (checkHtmlLink(href)) continue;
      const a = linkOf(t);
      if (a) {
        if (href) setLink(a, href);
        else a.removeAttribute('href');
      } else if (href) {
        addLink(doc, t, href);
      }
    }
  }
  return serialize(doc, html);
}
