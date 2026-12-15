'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, GripVertical, Images, Star, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { moveItem } from './block-defs';
import { MediaLibrary, uploadImage } from './cms-widgets';
import { errorMessage } from './shared';

export interface GalleryItem {
  url: string;
  alt?: string;
  caption?: string;
}

/**
 * 여러 장 이미지 필드 — 여러 파일 한 번에 업로드, 라이브러리에서 여러 장 선택, 끌어서/버튼으로 순서 변경,
 * 이미지별 대체 텍스트·설명, 삭제. onMakeCover 가 있으면 "대표 이미지로" 버튼 표시.
 */
export function GalleryField({
  id, label, value, onChange, max, hint, disabled, withCaption = true, onMakeCover, coverUrl,
}: {
  id: string;
  label: string;
  value: GalleryItem[];
  onChange: (v: GalleryItem[]) => void;
  max: number;
  hint?: string;
  disabled?: boolean;
  withCaption?: boolean;
  onMakeCover?: (url: string) => void;
  coverUrl?: string | null;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const qc = useQueryClient();
  const items = Array.isArray(value) ? value : [];
  const room = Math.max(0, max - items.length);

  const onFiles = async (list: FileList | null) => {
    const files = Array.from(list ?? []).slice(0, room);
    if (!files.length) {
      if (list?.length) toast.error(`최대 ${max}장까지 추가할 수 있습니다.`);
      return;
    }
    if ((list?.length ?? 0) > room) toast.warning(`최대 ${max}장까지라 ${files.length}장만 추가합니다.`);
    const added: GalleryItem[] = [];
    setProgress({ done: 0, total: files.length });
    // 서버리스 요청 크기 한도 때문에 한 장씩 순서대로 올린다
    for (const f of files) {
      try {
        const m = await uploadImage(f);
        added.push({ url: m.url, ...(m.alt ? { alt: m.alt } : {}) });
      } catch (e) {
        toast.error(`${f.name}: ${errorMessage(e)}`);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setProgress(null);
    if (fileRef.current) fileRef.current.value = '';
    if (added.length) {
      onChange([...items, ...added]);
      void qc.invalidateQueries({ queryKey: ['cms', 'media'] });
      toast.success(`이미지 ${added.length}장을 추가했습니다. 저장해야 반영됩니다.`);
    }
  };

  const update = (i: number, patch: Partial<GalleryItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <fieldset className="space-y-3" aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend className="text-sm font-medium">{label} <span className="text-xs font-normal text-muted-foreground">({items.length}/{max})</span></legend>
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {items.length > 0 && (
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3" data-testid={`${id}-list`}>
          {items.map((img, i) => (
            <li
              key={`${img.url}-${i}`}
              data-testid="gallery-item"
              className={cn('space-y-2 rounded-md border border-border bg-background p-2', drag === i && 'opacity-50')}
              draggable={!disabled}
              onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => { if (drag !== null) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag !== null) onChange(moveItem(items, drag, i)); setDrag(null); }}
              onDragEnd={() => setDrag(null)}
            >
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url} alt={img.alt ?? ''} className="aspect-[4/3] w-full rounded bg-muted object-cover" loading="lazy" />
                <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">{i + 1}</span>
                {coverUrl && coverUrl === img.url && <span className="absolute right-1.5 top-1.5 rounded bg-amber-400 px-1.5 py-0.5 text-[11px] font-semibold text-black">대표</span>}
              </div>
              <Input aria-label={`${i + 1}번 사진 설명 (대체 텍스트)`} placeholder="사진 설명 (대체 텍스트)" maxLength={300} disabled={disabled} value={img.alt ?? ''} onChange={(e) => update(i, { alt: e.target.value })} />
              {withCaption && (
                <Input aria-label={`${i + 1}번 사진 캡션`} placeholder="캡션 (선택, 사진 아래 표시)" maxLength={300} disabled={disabled} value={img.caption ?? ''} onChange={(e) => update(i, { caption: e.target.value })} />
              )}
              {!disabled && (
                <div className="flex items-center gap-1">
                  <GripVertical className="size-4 cursor-grab text-muted-foreground" aria-hidden />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`${i + 1}번 사진 앞으로`} disabled={i === 0} onClick={() => onChange(moveItem(items, i, i - 1))}><ArrowLeft /></Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`${i + 1}번 사진 뒤로`} disabled={i === items.length - 1} onClick={() => onChange(moveItem(items, i, i + 1))}><ArrowRight /></Button>
                  {onMakeCover && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${i + 1}번 사진을 대표 이미지로`} title="대표 이미지(목록 카드)로 사용" onClick={() => onMakeCover(img.url)}><Star /></Button>
                  )}
                  <Button
                    type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={`${i + 1}번 사진 삭제`}
                    onClick={() => window.confirm(`${i + 1}번 사진을 목록에서 뺄까요?`) && onChange(items.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef} id={`${id}-files`} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
            data-testid={`${id}-files`} onChange={(e) => onFiles(e.target.files)}
          />
          <Button type="button" size="sm" variant="outline" disabled={room === 0} loading={!!progress} onClick={() => fileRef.current?.click()}>
            <Upload /> {progress ? `업로드 중 ${progress.done}/${progress.total}` : '사진 업로드 (여러 장)'}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={room === 0} onClick={() => setLibOpen(true)}><Images /> 라이브러리에서 선택</Button>
        </div>
      )}
      <MediaLibrary
        open={libOpen} onOpenChange={setLibOpen} multiple
        onPickMany={(ms) => {
          const add = ms.slice(0, room).map((m) => ({ url: m.url, ...(m.alt ? { alt: m.alt } : {}) }));
          if (ms.length > room) toast.warning(`최대 ${max}장까지라 ${add.length}장만 추가합니다.`);
          onChange([...items, ...add]);
        }}
      />
    </fieldset>
  );
}

/** 저장용: 빈 설명 제거 */
export function cleanImages(list: GalleryItem[] | null | undefined): GalleryItem[] {
  return (list ?? []).filter((i) => i?.url).map((i) => ({
    url: i.url,
    ...(i.alt?.trim() ? { alt: i.alt.trim() } : {}),
    ...(i.caption?.trim() ? { caption: i.caption.trim() } : {}),
  }));
}
