'use client';
/* eslint-disable @next/next/no-img-element -- 권한 확인 API(서명 URL 리디렉션) 이미지라 next/image 최적화를 쓸 수 없다 */
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Columns2, Columns3, Columns4, ImagePlus, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { BlockTools, ToolBtn } from './image-block';
import { useFileStatus } from './file-status';
import { fileUrl, isUuid } from './file-types';
import { Caption, MediaLightbox } from './media-ui';

export interface GalleryImage {
  fileId: string;
  name: string;
}

export function cleanImages(v: unknown): GalleryImage[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is GalleryImage => !!x && typeof x === 'object' && isUuid((x as GalleryImage).fileId))
    .slice(0, 60)
    .map((x) => ({ fileId: x.fileId, name: typeof x.name === 'string' ? x.name.slice(0, 200) : '이미지' }));
}

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    imageGallery: {
      setImageGallery: (attrs: { images: GalleryImage[]; columns?: number }) => ReturnType;
    };
  }
}

/** 갤러리 이미지 추가 요청 (편집기 업로드 훅이 처리) — 노드 위치를 넘긴다 */
export const GALLERY_ADD_EVENT = 'oogam:gallery-add';

function Thumb({ img, onOpen, onRemove }: { img: GalleryImage; onOpen: () => void; onRemove?: () => void }) {
  const st = useFileStatus(img.fileId);
  const gone = st && st.status !== 'ok' && st.status !== 'loading';
  return (
    <div className="group/thumb relative aspect-square overflow-hidden rounded-md bg-muted">
      {gone ? (
        <div className="flex h-full items-center justify-center p-2 text-center text-xs text-muted-foreground">{st.status === 'deleted' ? '삭제된 파일' : '볼 수 없는 파일'}</div>
      ) : (
        <button type="button" onClick={onOpen} className="block size-full cursor-zoom-in" aria-label={`${img.name} 크게 보기`}>
          <img src={fileUrl(img.fileId)} alt={img.name} loading="lazy" draggable={false} className="!m-0 size-full !rounded-none object-cover" />
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`${img.name} 빼기`} className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 group-hover/thumb:opacity-100 focus:opacity-100 max-sm:opacity-100">
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

function GalleryView({ node, editor, selected, updateAttributes, getPos, deleteNode }: NodeViewProps) {
  const editable = editor.isEditable;
  const images = cleanImages(node.attrs.images);
  const columns = Math.min(4, Math.max(2, Number(node.attrs.columns) || 3));
  const [open, setOpen] = useState<number | null>(null);
  const [captionOn, setCaptionOn] = useState(!!node.attrs.caption);
  const remove = (i: number) => {
    const next = images.filter((_, j) => j !== i);
    if (!next.length) deleteNode();
    else updateAttributes({ images: next });
  };
  const add = () => {
    const pos = typeof getPos === 'function' ? getPos() : null;
    if (typeof pos === 'number') editor.view.dom.dispatchEvent(new CustomEvent(GALLERY_ADD_EVENT, { detail: { pos }, bubbles: true }));
  };
  return (
    <NodeViewWrapper as="figure" data-type="image-gallery" className="relative my-3">
      <div className={cn('relative rounded-md', selected && editable && 'outline outline-2 outline-offset-2 outline-foreground')}>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {images.map((img, i) => (
            <Thumb key={`${img.fileId}-${i}`} img={img} onOpen={() => setOpen(i)} onRemove={editable ? () => remove(i) : undefined} />
          ))}
        </div>
        {editable && selected && (
          <BlockTools>
            <ToolBtn label="2열" active={columns === 2} onClick={() => updateAttributes({ columns: 2 })}><Columns2 /></ToolBtn>
            <ToolBtn label="3열" active={columns === 3} onClick={() => updateAttributes({ columns: 3 })}><Columns3 /></ToolBtn>
            <ToolBtn label="4열" active={columns === 4} onClick={() => updateAttributes({ columns: 4 })}><Columns4 /></ToolBtn>
            <ToolBtn label="이미지 추가" onClick={add}><ImagePlus /></ToolBtn>
            <ToolBtn label="캡션" active={captionOn} onClick={() => setCaptionOn((v) => !v)}><span className="px-0.5 text-[11px] font-medium">캡션</span></ToolBtn>
          </BlockTools>
        )}
      </div>
      {(captionOn || node.attrs.caption) && <Caption value={node.attrs.caption} editable={editable} onChange={(caption) => updateAttributes({ caption })} />}
      {open !== null && (
        <MediaLightbox items={images.map((im) => ({ fileId: im.fileId, name: im.name, mime: 'image/' }))} index={open} onClose={() => setOpen(null)} />
      )}
    </NodeViewWrapper>
  );
}

/** 이미지 갤러리 블록: 여러 이미지를 격자로 (2~4열), 클릭하면 넘겨 보기 */
export const ImageGallery = Node.create({
  name: 'imageGallery',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      images: {
        default: [],
        parseHTML: (el) => {
          try {
            return cleanImages(JSON.parse(el.getAttribute('data-images') ?? '[]'));
          } catch {
            return [];
          }
        },
        renderHTML: (a) => ({ 'data-images': JSON.stringify(cleanImages(a.images)) }),
      },
      columns: { default: 3, parseHTML: (el) => Number(el.getAttribute('data-columns')) || 3, renderHTML: (a) => ({ 'data-columns': a.columns }) },
      caption: { default: null, parseHTML: (el) => el.getAttribute('data-caption'), renderHTML: (a) => (a.caption ? { 'data-caption': a.caption } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="image-gallery"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ 'data-type': 'image-gallery' }, HTMLAttributes),
      ...cleanImages(node.attrs.images).map((im) => ['img', { src: fileUrl(im.fileId), alt: im.name, 'data-file-id': im.fileId }]),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(GalleryView);
  },
  addCommands() {
    return {
      setImageGallery: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }),
    };
  },
});
