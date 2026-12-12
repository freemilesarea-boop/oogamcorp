import { marked, type Token, type Tokens } from 'marked';
import { Fragment, type ReactNode } from 'react';
import { safeHref as siteSafeHref } from '@/components/site/markdown';

/** http(s)·mailto·사이트 내부 경로만 링크로 만든다 (javascript: 등은 일반 텍스트) — 홈페이지 렌더러와 같은 규칙 */
export function safeHref(href: string | undefined | null): string | null {
  return href ? siteSafeHref(href) : null;
}

function inline(tokens: Token[] | undefined, key = 'i'): ReactNode {
  if (!tokens) return null;
  return tokens.map((t, i) => <Fragment key={`${key}-${i}`}>{inlineToken(t, `${key}-${i}`)}</Fragment>);
}

function inlineToken(t: Token, key: string): ReactNode {
  switch (t.type) {
    case 'strong':
      return <strong className="font-semibold">{inline((t as Tokens.Strong).tokens, key)}</strong>;
    case 'em':
      return <em>{inline((t as Tokens.Em).tokens, key)}</em>;
    case 'del':
      return <del>{inline((t as Tokens.Del).tokens, key)}</del>;
    case 'codespan':
      return <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{(t as Tokens.Codespan).text}</code>;
    case 'br':
      return <br />;
    case 'link': {
      const l = t as Tokens.Link;
      const href = safeHref(l.href);
      if (!href) return inline(l.tokens, key);
      const external = /^https?:/i.test(href);
      return (
        <a href={href} className="break-all text-primary underline underline-offset-2" {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
          {inline(l.tokens, key)}
        </a>
      );
    }
    case 'image': {
      // 외부 이미지는 불러오지 않고 대체 텍스트·주소만 표시
      const im = t as Tokens.Image;
      const href = safeHref(im.href);
      return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline">{im.text || '이미지'}</a> : im.text;
    }
    case 'text': {
      const tx = t as Tokens.Text;
      return tx.tokens ? inline(tx.tokens, key) : tx.text;
    }
    case 'escape':
    case 'html':
    default:
      // HTML 은 실행·해석하지 않고 글자 그대로 보여 준다
      return 'text' in t ? String(t.text) : '';
  }
}

function block(tokens: Token[], key = 'b'): ReactNode {
  return tokens.map((t, i) => <Fragment key={`${key}-${i}`}>{blockToken(t, `${key}-${i}`)}</Fragment>);
}

const HEADING = ['text-lg font-semibold', 'text-base font-semibold', 'text-[15px] font-semibold', 'text-sm font-semibold', 'text-sm font-semibold', 'text-sm font-semibold'];

function blockToken(t: Token, key: string): ReactNode {
  switch (t.type) {
    case 'space':
    case 'def':
      return null;
    case 'heading': {
      const h = t as Tokens.Heading;
      const Tag = `h${Math.min(6, Math.max(1, h.depth))}` as 'h1';
      return <Tag className={`mt-4 first:mt-0 ${HEADING[h.depth - 1] ?? HEADING[5]}`}>{inline(h.tokens, key)}</Tag>;
    }
    case 'paragraph':
      return <p className="my-2 whitespace-pre-wrap">{inline((t as Tokens.Paragraph).tokens, key)}</p>;
    case 'text': {
      const tx = t as Tokens.Text;
      return <span className="whitespace-pre-wrap">{tx.tokens ? inline(tx.tokens, key) : tx.text}</span>;
    }
    case 'code':
      return <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-5"><code>{(t as Tokens.Code).text}</code></pre>;
    case 'blockquote':
      return <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground">{block((t as Tokens.Blockquote).tokens, key)}</blockquote>;
    case 'hr':
      return <hr className="my-4 border-border" />;
    case 'list': {
      const l = t as Tokens.List;
      const items = l.items.map((it, i) => (
        <li key={`${key}-li-${i}`} className={it.task ? 'list-none' : undefined}>
          {it.task && <input type="checkbox" checked={!!it.checked} readOnly disabled className="mr-1.5 align-middle" aria-label={it.checked ? '완료' : '미완료'} />}
          {block(it.tokens, `${key}-li-${i}`)}
        </li>
      ));
      return l.ordered
        ? <ol start={typeof l.start === 'number' ? l.start : undefined} className="my-2 list-decimal space-y-1 pl-5">{items}</ol>
        : <ul className="my-2 list-disc space-y-1 pl-5">{items}</ul>;
    }
    case 'table': {
      const tb = t as Tokens.Table;
      const align = (a: string | null) => (a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : 'text-left');
      return (
        <div className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>{tb.header.map((c, i) => <th key={i} className={`border border-border bg-muted px-2 py-1 font-semibold ${align(c.align)}`}>{inline(c.tokens, `${key}-h${i}`)}</th>)}</tr>
            </thead>
            <tbody>
              {tb.rows.map((row, r) => (
                <tr key={r}>{row.map((c, i) => <td key={i} className={`border border-border px-2 py-1 align-top ${align(c.align)}`}>{inline(c.tokens, `${key}-${r}-${i}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'html':
      return <pre className="my-2 whitespace-pre-wrap font-mono text-xs text-muted-foreground">{(t as Tokens.HTML).text}</pre>;
    default:
      return 'text' in t ? <p className="my-2 whitespace-pre-wrap">{String(t.text)}</p> : null;
  }
}

/**
 * 리포트용 마크다운 렌더러 (표·코드 블록·체크리스트·자동 링크 지원 — 홈페이지용 최소 렌더러보다 넓다).
 * 마크다운 본문을 React 요소로 그린다. HTML 문자열을 주입하지 않으므로(dangerouslySetInnerHTML 미사용)
 * 본문에 섞인 태그·스크립트는 글자 그대로 보인다.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  let tokens: Token[];
  try {
    tokens = marked.lexer(source, { gfm: true, breaks: true });
  } catch {
    return <div className={`whitespace-pre-wrap break-words text-sm ${className ?? ''}`}>{source}</div>;
  }
  return <div className={`break-words text-sm leading-6 ${className ?? ''}`}>{block(tokens)}</div>;
}
