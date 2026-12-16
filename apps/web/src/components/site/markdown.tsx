import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { CmsImage } from './cms-image';

/**
 * 최소 안전 마크다운 렌더러.
 * - HTML 을 절대 해석하지 않는다 (dangerouslySetInnerHTML 미사용, 모든 텍스트는 React 가 이스케이프)
 * - 지원: 제목(#, ##, ###), 문단, 줄바꿈, 순서/비순서 목록, 인용(>), 굵게(**), 링크([텍스트](url))
 * - 링크는 http(s)://, mailto:, 내부 경로(/...)만 허용. 그 외(javascript: 등)는 텍스트로 표시
 * - 그림: 한 줄에 `![설명](https://...)` (+ 선택: ` {왼쪽|가운데|오른쪽|꽉 차게}`). 주소는 http(s):// 또는 내부 경로만
 * - 정렬: `::: 가운데` ~ `:::` 사이 내용을 가운데(왼쪽·오른쪽·양쪽) 정렬
 */

export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export type ImagePos = 'left' | 'center' | 'right' | 'full';

type Block =
  | { kind: 'h'; level: 1 | 2 | 3; text: string }
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'img'; alt: string; src: string; pos: ImagePos }
  | { kind: 'align'; align: TextAlign; blocks: Block[] };

/** 편집 화면·문서에서 쓰는 한국어 이름 ↔ 값 */
export const ALIGN_WORDS: Record<string, TextAlign> = { 왼쪽: 'left', 가운데: 'center', 오른쪽: 'right', 양쪽: 'justify', left: 'left', center: 'center', right: 'right', justify: 'justify' };
export const IMAGE_POS_WORDS: Record<string, ImagePos> = { 왼쪽: 'left', 가운데: 'center', 오른쪽: 'right', '꽉 차게': 'full', 꽉차게: 'full', left: 'left', center: 'center', right: 'right', full: 'full' };

const SAFE_IMG = /^(https?:\/\/|\/(?!\/))[^\s()<>"']+$/i;
const IMG_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*(?:\{\s*([^}]+?)\s*\})?$/;
const ALIGN_OPEN = /^:::\s*(\S+)\s*$/;
const ALIGN_CLOSE = /^:::\s*$/;

export function parseBlocks(src: string, depth = 0): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  // 객체 속성으로 보관 (클로저 내 변경에 대한 타입 좁히기 문제 회피)
  const st: { cur: Block | null } = { cur: null };
  const flush = () => {
    if (st.cur) blocks.push(st.cur);
    st.cur = null;
  };
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    // 정렬 구역 ::: 가운데 … ::: (한 단계만 — 안쪽의 ::: 는 닫기로 본다)
    const open = depth === 0 ? ALIGN_OPEN.exec(line.trim()) : null;
    if (open && ALIGN_WORDS[open[1]]) {
      flush();
      const inner: string[] = [];
      li++;
      while (li < lines.length && !ALIGN_CLOSE.test(lines[li].trim())) inner.push(lines[li++]);
      blocks.push({ kind: 'align', align: ALIGN_WORDS[open[1]], blocks: parseBlocks(inner.join('\n'), depth + 1) });
      continue;
    }
    if (ALIGN_CLOSE.test(line.trim())) {
      flush();
      continue;
    }
    const img = IMG_LINE.exec(line.trim());
    if (img && SAFE_IMG.test(img[2])) {
      flush();
      blocks.push({ kind: 'img', alt: img[1].trim(), src: img[2], pos: IMAGE_POS_WORDS[img[3] ?? ''] ?? 'center' });
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ kind: 'h', level: h[1].length as 1 | 2 | 3, text: h[2] });
      continue;
    }
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const q = /^>\s?(.*)$/.exec(line);
    const cur = st.cur;
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      const text = (ul ?? ol)![1];
      if (cur && cur.kind === kind) cur.items.push(text);
      else {
        flush();
        st.cur = { kind, items: [text] };
      }
      continue;
    }
    if (q) {
      if (cur && cur.kind === 'quote') cur.lines.push(q[1]);
      else {
        flush();
        st.cur = { kind: 'quote', lines: [q[1]] };
      }
      continue;
    }
    if (cur && cur.kind === 'p') cur.lines.push(line.trim());
    else {
      flush();
      st.cur = { kind: 'p', lines: [line.trim()] };
    }
  }
  flush();
  return blocks;
}

const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/))/i;

export function safeHref(href: string): string | null {
  const h = href.trim();
  return SAFE_HREF.test(h) ? h : null;
}

function renderBold(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<strong key={`${keyPrefix}-b${i++}`} className="font-semibold">{m[1]}</strong>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderInline(text: string, keyPrefix = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(...renderBold(text.slice(last, m.index), `${keyPrefix}-t${i}`));
    const href = safeHref(m[2]);
    if (href) {
      const external = /^https?:/i.test(href);
      out.push(
        <a
          key={`${keyPrefix}-a${i}`}
          href={href}
          className="underline decoration-1 underline-offset-4 transition-colors hover:text-gray-500"
          {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}
        >
          {renderBold(m[1], `${keyPrefix}-al${i}`)}
        </a>,
      );
    } else {
      // 허용되지 않은 스킴: 원문 그대로 텍스트로 표시
      out.push(m[0]);
    }
    i += 1;
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(...renderBold(text.slice(last), `${keyPrefix}-end`));
  return out;
}

const ALIGN_CLS: Record<TextAlign, string> = { left: 'text-left', center: 'text-center', right: 'text-right', justify: 'text-justify' };
const IMG_CLS: Record<ImagePos, string> = {
  left: 'md:float-left md:mr-8 md:w-1/2 md:mt-1.5 md:mb-4',
  right: 'md:float-right md:ml-8 md:w-1/2 md:mt-1.5 md:mb-4',
  center: 'mx-auto w-full max-w-2xl',
  full: 'w-full',
};

function renderBlock(b: Block, k: string, invert?: boolean): ReactNode {
  switch (b.kind) {
    case 'h': {
      // 글씨 크기 배율(--ts, 본문 단위로 CMS 에서 조절)을 곱한다. 기본 1
      const cls = b.level === 1
        ? 'text-[length:calc(1.875rem*var(--ts,1))] md:text-[length:calc(2.25rem*var(--ts,1))]'
        : b.level === 2
          ? 'text-[length:calc(1.5rem*var(--ts,1))] md:text-[length:calc(1.875rem*var(--ts,1))]'
          : 'text-[length:calc(1.25rem*var(--ts,1))] md:text-[length:calc(1.5rem*var(--ts,1))]';
      const Tag = (`h${b.level + 1}`) as 'h2' | 'h3' | 'h4';
      return <Tag key={k} className={cn('pt-6 font-semibold tracking-tight', invert ? 'text-white' : 'text-ink', cls)}>{renderInline(b.text, k)}</Tag>;
    }
    case 'ul':
      return <ul key={k} className="list-disc space-y-2 pl-6 marker:text-gray-400">{b.items.map((t, j) => <li key={j}>{renderInline(t, `${k}-${j}`)}</li>)}</ul>;
    case 'ol':
      return <ol key={k} className="list-decimal space-y-2 pl-6 marker:text-gray-400">{b.items.map((t, j) => <li key={j}>{renderInline(t, `${k}-${j}`)}</li>)}</ol>;
    case 'quote':
      return (
        <blockquote key={k} className={cn('border-l-2 pl-5', invert ? 'border-white text-white/70' : 'border-ink text-gray-600')}>
          {b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{renderInline(l, `${k}-${j}`)}</Fragment>)}
        </blockquote>
      );
    case 'img':
      return (
        <figure key={k} data-md-image={b.pos} className={cn('my-2', IMG_CLS[b.pos])}>
          <CmsImage src={b.src} alt={b.alt} preferAlt sizes={b.pos === 'left' || b.pos === 'right' ? '(min-width: 768px) 50vw, 100vw' : '(min-width: 1024px) 900px, 100vw'} className="h-auto w-full bg-gray-100" />
          {b.alt && <figcaption className={cn('mt-2 text-sm', invert ? 'text-white/60' : 'text-gray-500')}>{b.alt}</figcaption>}
        </figure>
      );
    case 'align':
      return (
        <div key={k} data-md-align={b.align} className={cn('space-y-5', ALIGN_CLS[b.align])}>
          {b.blocks.map((c, j) => renderBlock(c, `${k}-${j}`, invert))}
        </div>
      );
    default:
      return <p key={k}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{renderInline(l, `${k}-${j}`)}</Fragment>)}</p>;
  }
}

export function Markdown({
  source, className, size = 'base', invert, align, slot, style,
}: {
  source: string | null | undefined; className?: string; size?: 'base' | 'lg'; invert?: boolean; align?: TextAlign;
  /** 글씨 크기 조절 위치 (CMS 미리보기) */
  slot?: string;
  /** 글씨 크기 배율 (scaleVar) */
  style?: CSSProperties;
}) {
  if (!source?.trim()) return null;
  const blocks = parseBlocks(source);
  return (
    <div
      data-text-slot={slot}
      style={style}
      className={cn(
        'flow-root space-y-5 leading-[1.8]', invert ? 'text-white/85' : 'text-gray-800',
        size === 'lg' ? 'text-[length:calc(1.125rem*var(--ts,1))] md:text-[length:calc(1.25rem*var(--ts,1))]' : 'text-[length:calc(1rem*var(--ts,1))] md:text-[length:calc(17px*var(--ts,1))]',
        align && ALIGN_CLS[align], className,
      )}
    >
      {blocks.map((b, i) => renderBlock(b, `b${i}`, invert))}
    </div>
  );
}
