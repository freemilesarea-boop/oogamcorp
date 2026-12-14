'use client';
/* eslint-disable @next/next/no-img-element -- 권한 확인 API(서명 URL 리디렉션) 이미지라 next/image 최적화를 쓸 수 없다 */
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileX2, Loader2, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import type { FileStatus } from './file-status';
import { fileUrl, formatBytes, mediaKind } from './file-types';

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
}

/** 전체 화면 미리보기 (이미지 확대·갤러리 넘기기·PDF/동영상/오디오 미리보기). Esc 닫기, ←/→ 이동 */
export function MediaLightbox({ items, index, onClose }: { items: PreviewItem[]; index: number; onClose: () => void }) {
  const [i, setI] = useState(index);
  const item = items[i];
  const go = useCallback((d: number) => setI((x) => (x + d + items.length) % items.length), [items.length]);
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
  if (!item || typeof document === 'undefined') return null;
  const src = item.fileId ? fileUrl(item.fileId, 'inline') : item.src ?? '';
  const kind = mediaKind(item.mime ?? (item.fileId ? null : 'image/'));
  let body: ReactNode;
  if (kind === 'video') body = <video src={src} controls autoPlay playsInline className="max-h-[85vh] max-w-full rounded" />;
  else if (kind === 'audio') body = <audio src={src} controls autoPlay className="w-[min(90vw,480px)]" />;
  else if (kind === 'pdf') body = <iframe src={src} title={item.name} className="h-[85vh] w-[min(95vw,1000px)] rounded bg-white" />;
  else body = <img src={src} alt={item.name} className="max-h-[85vh] max-w-[95vw] select-none rounded object-contain" draggable={false} />;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${item.name} 미리보기`} className="fixed inset-0 z-[80] flex flex-col bg-black/85 text-white" onClick={onClose}>
      <div className="flex items-center gap-2 px-4 py-3 text-sm" onClick={(e) => e.stopPropagation()}>
        <span className="min-w-0 flex-1 truncate">{item.name}{items.length > 1 ? ` (${i + 1}/${items.length})` : ''}</span>
        {item.fileId && (
          <a href={fileUrl(item.fileId, 'attachment')} className="rounded p-2 hover:bg-white/10" aria-label="다운로드" title="다운로드"><Download className="size-5" /></a>
        )}
        <a href={src} target="_blank" rel="noopener noreferrer" className="rounded p-2 hover:bg-white/10" aria-label="새 탭에서 열기" title="새 탭에서 열기"><ExternalLink className="size-5" /></a>
        <button type="button" onClick={onClose} className="rounded p-2 hover:bg-white/10" aria-label="닫기" title="닫기 (Esc)"><X className="size-5" /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-6" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {items.length > 1 && (
          <button type="button" onClick={(e) => { e.stopPropagation(); go(-1); }} className="absolute left-2 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="이전"><ChevronLeft className="size-6" /></button>
        )}
        <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center">{body}</div>
        {items.length > 1 && (
          <button type="button" onClick={(e) => { e.stopPropagation(); go(1); }} className="absolute right-2 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="다음"><ChevronRight className="size-6" /></button>
        )}
      </div>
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
