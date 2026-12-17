'use client';
/* eslint-disable @next/next/no-img-element -- 권한 확인 API(서명 URL 리디렉션) 이미지라 next/image 최적화를 쓸 수 없다 */
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileX2, Loader2, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import type { FileStatus } from './file-status';
import { fileUrl, formatBytes, hasThumb, mediaKind, thumbUrl } from './file-types';

/** 블록이 가리키는 파일을 볼 수 없을 때의 카드 (삭제·권한 없음·검사 미완료) */
export function UnavailableCard({ status, name }: { status: FileStatus | null; name?: string | null }) {
  if (!status || status.status === 'ok' || status.status === 'loading') return null;
  const label =
    status.status === 'deleted' ? '삭제된 파일' :
      status.status === 'blocked' ? '보안 검사가 끝나지 않아 열 수 없는 파일' :
        status.status === 'error' ? '파일 정보를 불러오지 못했습니다' : '볼 수 없는 파일 (삭제되었거나 권한 없음)';
  const Icon = status.status === 'blocked' ? ShieldAlert : FileX2;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground" data-media-unavailable={status.status}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{label}{(status.name ?? name) ? ` · ${status.name ?? name}` : ''}</span>
    </div>
  );
}

export function LoadingCard({ name }: { name?: string | null }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" aria-hidden /> <span className="truncate">{name ?? '불러오는 중…'}</span>
    </div>
  );
}

/** 캡션: 편집 모드는 입력란, 읽기 모드는 텍스트 */
export function Caption({ value, editable, onChange, placeholder = '캡션 입력' }: { value: string | null; editable: boolean; onChange: (v: string | null) => void; placeholder?: string }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  if (!editable) return value ? <figcaption className="mt-1.5 text-center text-sm text-muted-foreground">{value}</figcaption> : null;
  return (
    <input
      value={v}
      placeholder={placeholder}
      aria-label="캡션"
      maxLength={300}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onChange(v.trim() || null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className="mt-1.5 w-full bg-transparent text-center text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/50"
    />
  );
}

export interface PreviewItem {
  fileId?: string | null;
  src?: string | null;
  name: string;
  mime?: string | null;
  /** 보조 설명 (예: 보낸 사람 · 시간) */
  caption?: string | null;
}

/** 스와이프로 넘길 최소 거리(px) */
const SWIPE_PX = 50;

/**
 * 전체 화면 미리보기 (이미지 확대·갤러리 넘기기·PDF/동영상/오디오 미리보기).
 * Esc 닫기, ←/→ 이동, 휴대폰은 좌우로 밀어 넘기기, 이미지는 더블클릭(두 번 탭)으로 원본 크기 보기,
 * 여러 장이면 아래 썸네일 줄에서 바로 고르기.
 */
export function MediaLightbox({ items, index, onClose }: { items: PreviewItem[]; index: number; onClose: () => void }) {
  const [i, setI] = useState(index);
  const [zoom, setZoom] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const thumbs = useRef<HTMLDivElement>(null);
  const item = items[i];
  const go = useCallback((d: number) => { setZoom(false); setI((x) => (x + d + items.length) % items.length); }, [items.length]);
  const jump = useCallback((n: number) => { setZoom(false); setI(n); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && items.length > 1) go(1);
      else if (e.key === 'ArrowLeft' && items.length > 1) go(-1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [go, items.length, onClose]);
  // 앞뒤 사진의 미리보기를 미리 받아 두어 넘길 때 바로 뜨게
  useEffect(() => {
    if (items.length < 2) return;
    for (const d of [1, -1]) {
      const x = items[(i + d + items.length) % items.length];
      if (x?.fileId && hasThumb(x.mime)) {
        const im = new Image();
        im.decoding = 'async';
        im.src = thumbUrl(x.fileId, 1600, x.mime);
      }
    }
  }, [i, items]);
  // 지금 보는 사진의 썸네일이 보이도록
  useEffect(() => {
    thumbs.current?.querySelector<HTMLElement>(`[data-thumb="${i}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [i]);
  if (!item || typeof document === 'undefined') return null;
  const srcOf = (x: PreviewItem) => (x.fileId ? fileUrl(x.fileId, 'inline') : x.src ?? '');
  const src = srcOf(item);
  // 사진은 먼저 화면용 미리보기(1600px WebP)를 띄우고, 두 번 눌러 원본 크기로 볼 때만 원본을 받는다
  const viewOf = (x: PreviewItem) => (x.fileId && hasThumb(x.mime) ? thumbUrl(x.fileId, 1600, x.mime) : srcOf(x));
  const stripOf = (x: PreviewItem) => (x.fileId && hasThumb(x.mime) ? thumbUrl(x.fileId, 480, x.mime) : srcOf(x));
  const kind = mediaKind(item.mime ?? (item.fileId ? null : 'image/'));
  const showThumbs = items.length > 1 && items.every((x) => mediaKind(x.mime ?? 'image/') === 'image');
  let body: ReactNode;
  if (kind === 'video') body = <video src={src} controls autoPlay playsInline className="max-h-[80vh] max-w-full rounded" />;
  else if (kind === 'audio') body = <audio src={src} controls autoPlay className="w-[min(90vw,480px)]" />;
  else if (kind === 'pdf') body = <iframe src={src} title={item.name} className="h-[80vh] w-[min(95vw,1000px)] rounded bg-white" />;
  else {
    body = (
      <img
        key={zoom ? src : viewOf(item)}
        src={zoom ? src : viewOf(item)}
        alt={item.name}
        decoding="async"
        draggable={false}
        onDoubleClick={() => setZoom((z) => !z)}
        title={zoom ? '두 번 눌러 화면에 맞추기' : '두 번 눌러 원본 크기로 보기'}
        className={cn('select-none rounded', zoom ? 'max-w-none cursor-zoom-out' : 'max-h-[78vh] max-w-[94vw] cursor-zoom-in object-contain')}
      />
    );
  }
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${item.name} 미리보기`} className="fixed inset-0 z-[80] flex flex-col bg-black/95 text-white backdrop-blur-sm" onClick={onClose}>
      <div className="flex items-center gap-2 px-4 py-3 text-sm" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0 flex-1">
          <p className="truncate">{item.name}{items.length > 1 ? <span className="ml-2 tabular-nums text-white/60" data-testid="lightbox-count">{i + 1} / {items.length}</span> : null}</p>
          {item.caption && <p className="truncate text-xs text-white/60">{item.caption}</p>}
        </div>
        {item.fileId && (
          <a href={fileUrl(item.fileId, 'attachment')} className="rounded p-2 hover:bg-white/10" aria-label="다운로드" title="다운로드"><Download className="size-5" /></a>
        )}
        <a href={src} target="_blank" rel="noopener noreferrer" className="rounded p-2 hover:bg-white/10" aria-label="새 탭에서 열기" title="새 탭에서 열기"><ExternalLink className="size-5" /></a>
        <button type="button" onClick={onClose} className="rounded p-2 hover:bg-white/10" aria-label="닫기" title="닫기 (Esc)"><X className="size-5" /></button>
      </div>
      <div
        className={cn('relative flex min-h-0 flex-1 px-2 pb-3', zoom ? 'overflow-auto' : 'items-center justify-center')}
        onClick={(e) => e.target === e.currentTarget && onClose()}
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null; }}
        onTouchEnd={(e) => {
          const s0 = touch.current;
          const t = e.changedTouches[0];
          touch.current = null;
          if (!s0 || !t || zoom || items.length < 2) return;
          const dx = t.clientX - s0.x;
          if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(t.clientY - s0.y)) go(dx < 0 ? 1 : -1);
        }}
      >
        {items.length > 1 && !zoom && (
          <button type="button" onClick={(e) => { e.stopPropagation(); go(-1); }} className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="이전"><ChevronLeft className="size-6" /></button>
        )}
        <div onClick={(e) => e.stopPropagation()} className={cn(zoom ? 'm-auto' : 'flex items-center justify-center')}>{body}</div>
        {items.length > 1 && !zoom && (
          <button type="button" onClick={(e) => { e.stopPropagation(); go(1); }} className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="다음"><ChevronRight className="size-6" /></button>
        )}
      </div>
      {showThumbs && (
        <div ref={thumbs} role="listbox" aria-label="사진 목록" className="flex shrink-0 justify-center-safe gap-1.5 overflow-x-auto px-4 pb-4" onClick={(e) => e.stopPropagation()}>
          {items.map((x, n) => (
            <button
              key={`${n}-${srcOf(x)}`}
              type="button"
              role="option"
              aria-selected={n === i}
              aria-label={`${n + 1}번째 사진 ${x.name}`}
              data-thumb={n}
              onClick={() => jump(n)}
              className={cn('size-14 shrink-0 overflow-hidden rounded border-2 transition-opacity', n === i ? 'border-white opacity-100' : 'border-transparent opacity-50 hover:opacity-90')}
            >
              <img src={stripOf(x)} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}

/** 이름·크기 줄 */
export function FileMeta({ name, size, className }: { name: string; size?: number | null; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-baseline gap-2', className)}>
      <span className="truncate font-medium">{name}</span>
      {size ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(size)}</span> : null}
    </span>
  );
}
