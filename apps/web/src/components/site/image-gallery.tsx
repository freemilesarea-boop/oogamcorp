'use client';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { CmsImage } from './cms-image';

export interface GalleryImage {
  url: string;
  alt?: string;
  caption?: string;
}

interface Props {
  images: GalleryImage[];
  /** 그리드 클래스 (열 수·간격) */
  gridClassName: string;
  /** 비율 클래스 (없으면 원본 비율) */
  ratioClass?: string;
  /** 클릭 시 크게 보기 */
  lightbox?: boolean;
  /** 이미지 대체 텍스트가 비었을 때 쓸 문구 (예: "브랜드명 이미지") */
  fallbackAlt: string;
  sizes?: string;
  invert?: boolean;
}

/**
 * 이미지 갤러리 — 열 수·비율·간격은 CMS 설정, 이미지마다 대체 텍스트·설명.
 * 크게 보기(라이트박스)는 키보드(←/→/Esc)로도 조작할 수 있다.
 */
export function ImageGallery({ images, gridClassName, ratioClass, lightbox, fallbackAlt, sizes = '(min-width: 768px) 33vw, 100vw', invert }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  // 닫으면 연 이미지 버튼으로 포커스를 되돌린다
  const close = useCallback(() => {
    if (open !== null) setTimeout(() => triggers.current[open]?.focus(), 0);
    setOpen(null);
  }, [open]);

  if (!images.length) return null;
  const altOf = (img: GalleryImage, i: number) => img.alt?.trim() || `${fallbackAlt} ${i + 1}`;

  return (
    <>
      <ul className={cn('grid', gridClassName)}>
        {images.map((img, i) => {
          const picture = ratioClass ? (
            <span className={cn('relative block overflow-hidden bg-gray-100', ratioClass)}>
              <CmsImage src={img.url} alt={altOf(img, i)} preferAlt fill sizes={sizes} className="object-cover transition-transform duration-700 ease-[var(--ease-out-expo)] group-hover:scale-[1.03]" />
            </span>
          ) : (
            <CmsImage src={img.url} alt={altOf(img, i)} preferAlt sizes={sizes} className="h-auto w-full bg-gray-100" />
          );
          return (
            <li key={`${img.url}-${i}`}>
              <figure>
                {lightbox ? (
                  <button
                    type="button"
                    ref={(el) => { triggers.current[i] = el; }}
                    onClick={() => setOpen(i)}
                    className="group block w-full overflow-hidden text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                    aria-label={`${altOf(img, i)} 크게 보기`}
                  >
                    {picture}
                  </button>
                ) : (
                  <div className="group overflow-hidden">{picture}</div>
                )}
                {img.caption && <figcaption className={cn('mt-3 text-sm', invert ? 'text-white/60' : 'text-gray-500')}>{img.caption}</figcaption>}
              </figure>
            </li>
          );
        })}
      </ul>
      {lightbox && open !== null && images[open] && (
        <Lightbox images={images} index={open} onIndex={setOpen} onClose={close} altOf={altOf} />
      )}
    </>
  );
}

function Lightbox({
  images, index, onIndex, onClose, altOf,
}: { images: GalleryImage[]; index: number; onIndex: (i: number) => void; onClose: () => void; altOf: (img: GalleryImage, i: number) => string }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const prev = useCallback(() => onIndex((index - 1 + images.length) % images.length), [index, images.length, onIndex]);
  const next = useCallback(() => onIndex((index + 1) % images.length), [index, images.length, onIndex]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, prev, next]);

  const img = images[index];
  return (
    <div role="dialog" aria-modal="true" aria-label="이미지 크게 보기" className="fixed inset-0 z-[80] flex flex-col bg-ink/95 text-white" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex items-center justify-between px-4 py-3 text-sm">
        <span className="tabular-nums text-white/60">{index + 1} / {images.length}</span>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="닫기" className="rounded-full p-2 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
          <X className="size-5" />
        </button>
      </div>
      <div className="relative flex-1" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <CmsImage src={img.url} alt={altOf(img, index)} preferAlt fill sizes="100vw" className="object-contain" />
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-4">
        <button type="button" onClick={prev} aria-label="이전 이미지" disabled={images.length < 2} className="rounded-full p-2 hover:bg-white/10 disabled:opacity-30">
          <ChevronLeft className="size-6" />
        </button>
        <p className="flex-1 text-center text-sm text-white/70">{img.caption}</p>
        <button type="button" onClick={next} aria-label="다음 이미지" disabled={images.length < 2} className="rounded-full p-2 hover:bg-white/10 disabled:opacity-30">
          <ChevronRight className="size-6" />
        </button>
      </div>
    </div>
  );
}
