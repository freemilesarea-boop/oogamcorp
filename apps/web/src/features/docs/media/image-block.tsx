'use client';
/* eslint-disable @next/next/no-img-element -- 권한 확인 API(서명 URL 리디렉션) 이미지라 next/image 최적화를 쓸 수 없다 */
import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { AlignCenter, AlignLeft, AlignRight, Captions, Maximize2, StretchHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useFileStatus } from './file-status';
import { fileIdFromUrl, fileUrl, isUuid } from './file-types';
import { Caption, MediaLightbox, UnavailableCard } from './media-ui';

const SAFE_SRC = /^(https?:|\/)/i;
export type ImageAlign = 'left' | 'center' | 'right' | 'full';

/** 블록 위 작은 도구 막대 (선택했을 때) */
export function BlockTools({ children }: { children: React.ReactNode }) {
  return (
    <div contentEditable={false} className="absolute right-1 top-1 z-10 flex gap-0.5 rounded-md border border-border bg-background/95 p-0.5 shadow-sm" onMouseDown={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}
export function ToolBtn({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active} onClick={onClick} className={cn('rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5', active && 'bg-muted text-foreground')}>
      {children}
    </button>
  );
}

function ImageView({ node, editor, selected, updateAttributes }: NodeViewProps) {
  const editable = editor.isEditable;
  const attrs = node.attrs as { src: string | null; alt: string | null; title: string | null; fileId: string | null; width: number | null; align: ImageAlign | null; caption: string | null };
  const fileId = isUuid(attrs.fileId) ? attrs.fileId : fileIdFromUrl(attrs.src);
  const status = useFileStatus(fileId);
  const [zoom, setZoom] = useState(false);
  const [captionOn, setCaptionOn] = useState(!!attrs.caption);
  const imgRef = useRef<HTMLImageElement>(null);
  const [dragW, setDragW] = useState<number | null>(null);
  const align: ImageAlign = attrs.align ?? 'center';
  const src = fileId ? fileUrl(fileId) : typeof attrs.src === 'string' && SAFE_SRC.test(attrs.src) ? attrs.src : '';
  const width = dragW ?? attrs.width;

  const startResize = (e: React.PointerEvent, side: 'left' | 'right') => {
    e.preventDefault();
    e.stopPropagation();
    const img = imgRef.current;
    if (!img) return;
    const startX = e.clientX;
    const startW = img.getBoundingClientRect().width;
    const max = (img.closest('.doc-prose') as HTMLElement | null)?.clientWidth ?? 2000;
    const factor = align === 'center' ? 2 : 1;
    let w = startW;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) * (side === 'left' ? -1 : 1) * factor;
      w = Math.round(Math.min(max, Math.max(80, startW + dx)));
      setDragW(w);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragW(null);
      updateAttributes({ width: w, align: align === 'full' ? 'center' : align });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  if (status && status.status !== 'ok' && status.status !== 'loading') {
    return <NodeViewWrapper data-type="image-block"><UnavailableCard status={status} name={attrs.alt} /></NodeViewWrapper>;
  }
  return (
    <NodeViewWrapper
      as="figure"
      data-type="image-block"
      data-align={align}
      className={cn('relative my-3', align === 'center' && 'mx-auto', align === 'right' && 'ml-auto', align === 'left' && 'mr-auto')}
      style={{ width: align === 'full' ? '100%' : width ? `${width}px` : undefined, maxWidth: '100%' }}
    >
      <div className={cn('group relative', selected && editable && 'outline outline-2 outline-offset-2 outline-foreground rounded-md')}>
        {src ? (
          <img
            ref={imgRef}
            src={src}
            alt={attrs.alt ?? ''}
            title={attrs.title ?? undefined}
            loading="lazy"
            draggable={false}
            className={cn('!my-0 w-full cursor-zoom-in rounded-md', align === 'full' && 'w-full')}
            onClick={() => (!editable || selected) && setZoom(true)}
            onDoubleClick={() => setZoom(true)}
          />
        ) : (
          <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">이미지를 표시할 수 없습니다</div>
        )}
        {editable && selected && (
          <>
            <BlockTools>
              <ToolBtn label="왼쪽 정렬" active={align === 'left'} onClick={() => updateAttributes({ align: 'left' })}><AlignLeft /></ToolBtn>
              <ToolBtn label="가운데 정렬" active={align === 'center'} onClick={() => updateAttributes({ align: 'center' })}><AlignCenter /></ToolBtn>
              <ToolBtn label="오른쪽 정렬" active={align === 'right'} onClick={() => updateAttributes({ align: 'right' })}><AlignRight /></ToolBtn>
              <ToolBtn label="전체 너비" active={align === 'full'} onClick={() => updateAttributes({ align: 'full', width: null })}><StretchHorizontal /></ToolBtn>
              <ToolBtn label="캡션" active={captionOn} onClick={() => setCaptionOn((v) => !v)}><Captions /></ToolBtn>
              <ToolBtn label="크게 보기" onClick={() => setZoom(true)}><Maximize2 /></ToolBtn>
            </BlockTools>
            {align !== 'full' && (
              <>
                <span role="separator" aria-label="이미지 크기 조절" onPointerDown={(e) => startResize(e, 'left')} className="absolute left-1 top-1/2 h-10 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full bg-foreground/60 opacity-80 touch-none" />
                <span role="separator" aria-label="이미지 크기 조절" onPointerDown={(e) => startResize(e, 'right')} className="absolute right-1 top-1/2 h-10 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full bg-foreground/60 opacity-80 touch-none" />
              </>
            )}
          </>
        )}
      </div>
      {(captionOn || attrs.caption) && <Caption value={attrs.caption} editable={editable} onChange={(caption) => updateAttributes({ caption })} />}
      {zoom && <MediaLightbox items={[{ fileId, src, name: attrs.alt || '이미지', mime: 'image/' }]} index={0} onClose={() => setZoom(false)} />}
    </NodeViewWrapper>
  );
}

/**
 * 이미지 블록 (기존 'image' 노드 확장 — 저장된 문서와 호환).
 * 추가 속성: fileId(파일 API), width(px), align(left/center/right/full), caption. 크기 조절 손잡이·정렬·캡션·클릭 확대.
 */
export const ImageBlock = Image.extend({
  draggable: true,
  addAttributes() {
    return {
      ...this.parent?.(),
      fileId: {
        default: null,
        parseHTML: (el) => (isUuid(el.getAttribute('data-file-id')) ? el.getAttribute('data-file-id') : null),
        renderHTML: (a) => (a.fileId ? { 'data-file-id': a.fileId } : {}),
      },
      width: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute('data-width')) || null,
        renderHTML: (a) => (a.width ? { 'data-width': a.width, style: `width:${Number(a.width)}px;max-width:100%` } : {}),
      },
      align: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-align'),
        renderHTML: (a) => (a.align ? { 'data-align': a.align } : {}),
      },
      caption: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-caption'),
        renderHTML: (a) => (a.caption ? { 'data-caption': a.caption } : {}),
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
}).configure({ inline: false, allowBase64: false });
