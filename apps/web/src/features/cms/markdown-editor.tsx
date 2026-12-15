'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Heading2, ImagePlus, Images, List } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/input';
import { MediaLibrary, uploadImage } from './cms-widgets';
import { errorMessage } from './shared';

export type ImagePosWord = '왼쪽' | '가운데' | '오른쪽' | '꽉 차게';
type AlignWord = '왼쪽' | '가운데' | '오른쪽' | '양쪽';

const IMAGE_POS: { value: ImagePosWord; label: string }[] = [
  { value: '가운데', label: '그림 가운데' },
  { value: '꽉 차게', label: '그림 꽉 차게' },
  { value: '왼쪽', label: '그림 왼쪽 (글이 오른쪽에)' },
  { value: '오른쪽', label: '그림 오른쪽 (글이 왼쪽에)' },
];

/** 그림 한 줄 마크다운 (앞뒤 빈 줄로 문단과 분리) */
export function imageMarkdown(url: string, alt: string, pos: ImagePosWord): string {
  const cleanAlt = alt.replace(/[[\]\n]/g, ' ').replace(/\s+/g, ' ').trim();
  return `![${cleanAlt}](${url})${pos === '가운데' ? '' : ` {${pos}}`}`;
}

/** 선택한 글(없으면 현재 줄)을 ::: 정렬 구역으로 감싼다 */
export function wrapAlign(text: string, start: number, end: number, word: AlignWord): { text: string; start: number; end: number } {
  let s = start;
  let e = end;
  if (s === e) {
    s = text.lastIndexOf('\n', s - 1) + 1;
    const nl = text.indexOf('\n', e);
    e = nl === -1 ? text.length : nl;
  }
  const inner = text.slice(s, e).replace(/^\n+|\n+$/g, '');
  const before = text.slice(0, s);
  const after = text.slice(e);
  const pre = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const post = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
  const block = `::: ${word}\n${inner || '여기에 글을 쓰세요'}\n:::`;
  const out = `${before}${pre}${block}${post}${after}`;
  const bStart = before.length + pre.length;
  return { text: out, start: bStart, end: bStart + block.length };
}

/** 앞뒤 빈 줄을 맞춰 커서 위치에 덩어리를 넣는다 */
function insertBlock(text: string, at: number, chunk: string): { text: string; cursor: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const pre = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const post = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
  const out = `${before}${pre}${chunk}${post}${after}`;
  return { text: out, cursor: before.length + pre.length + chunk.length };
}

/**
 * 마크다운 본문 편집기: 도구 막대(굵게·제목·목록·정렬·그림 넣기) + 사진 붙여넣기·끌어다 놓기.
 * 결과는 안전 마크다운 그대로(HTML 없음) — 공개 사이트 렌더러가 그림·정렬을 해석한다.
 */
export function MarkdownEditor({
  id, value, onChange, disabled, rows = 10, maxLength, className,
}: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; rows?: number; maxLength?: number; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<ImagePosWord>('가운데');
  const [busy, setBusy] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [drag, setDrag] = useState(false);
  const qc = useQueryClient();

  const sel = () => {
    const el = ref.current;
    return { s: el?.selectionStart ?? value.length, e: el?.selectionEnd ?? value.length };
  };
  const apply = (text: string, start: number, end = start) => {
    onChange(text);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
    });
  };
  const insertImage = (url: string, alt: string) => {
    const { s } = sel();
    const r = insertBlock(value, s, imageMarkdown(url, alt, pos));
    apply(r.text, r.cursor);
  };
  const upload = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length || disabled) return;
    setBusy(true);
    try {
      let text = value;
      let at = sel().s;
      for (const f of imgs) {
        const m = await uploadImage(f);
        const r = insertBlock(text, at, imageMarkdown(m.url, m.alt ?? '', pos));
        text = r.text;
        at = r.cursor;
      }
      apply(text, at);
      void qc.invalidateQueries({ queryKey: ['cms', 'media'] });
      toast.success(`그림 ${imgs.length}장을 넣었습니다. 저장해야 반영됩니다.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const wrapInline = (mark: string, placeholder: string) => {
    const { s, e } = sel();
    const inner = value.slice(s, e) || placeholder;
    const text = `${value.slice(0, s)}${mark}${inner}${mark}${value.slice(e)}`;
    apply(text, s + mark.length, s + mark.length + inner.length);
  };
  const prefixLine = (prefix: string) => {
    const { s, e } = sel();
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    const block = value.slice(ls, e).split('\n').map((l) => (l.startsWith(prefix) ? l : `${prefix}${l}`)).join('\n');
    const text = `${value.slice(0, ls)}${block}${value.slice(e)}`;
    apply(text, ls, ls + block.length);
  };
  const align = (w: AlignWord) => {
    const { s, e } = sel();
    const r = wrapAlign(value, s, e, w);
    apply(r.text, r.start, r.end);
  };

  const tool = 'inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50';
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      void upload(files);
    }
  };
  const dropProps = disabled ? {} : {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } },
    onDragLeave: () => setDrag(false),
    onDrop: (e: DragEvent) => {
      const files = Array.from(e.dataTransfer.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      setDrag(false);
      void upload(files);
    },
  };

  return (
    <div className={cn('rounded-md border border-input', drag && 'ring-2 ring-foreground/30', className)} {...dropProps}>
      {!disabled && (
        <div role="toolbar" aria-label="본문 도구" className="flex flex-wrap items-center gap-0.5 border-b border-border bg-muted/40 px-1.5 py-1">
          <button type="button" className={tool} onClick={() => wrapInline('**', '굵은 글')} title="굵게"><Bold className="size-3.5" /></button>
          <button type="button" className={tool} onClick={() => prefixLine('## ')} title="소제목"><Heading2 className="size-3.5" /></button>
          <button type="button" className={tool} onClick={() => prefixLine('- ')} title="목록"><List className="size-3.5" /></button>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          <button type="button" className={tool} onClick={() => align('왼쪽')} title="왼쪽 정렬" aria-label="선택한 글 왼쪽 정렬"><AlignLeft className="size-3.5" /></button>
          <button type="button" className={tool} onClick={() => align('가운데')} title="가운데 정렬" aria-label="선택한 글 가운데 정렬"><AlignCenter className="size-3.5" /></button>
          <button type="button" className={tool} onClick={() => align('오른쪽')} title="오른쪽 정렬" aria-label="선택한 글 오른쪽 정렬"><AlignRight className="size-3.5" /></button>
          <button type="button" className={tool} onClick={() => align('양쪽')} title="양쪽 정렬" aria-label="선택한 글 양쪽 정렬"><AlignJustify className="size-3.5" /></button>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          <select aria-label="넣을 그림 위치" className="h-7 rounded border border-border bg-background px-1 text-xs" value={pos} onChange={(e) => setPos(e.target.value as ImagePosWord)}>
            {IMAGE_POS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <button type="button" className={tool} disabled={busy} onClick={() => fileRef.current?.click()}><ImagePlus className="size-3.5" />{busy ? '올리는 중…' : '그림 넣기'}</button>
          <button type="button" className={tool} onClick={() => setLibOpen(true)}><Images className="size-3.5" />라이브러리</button>
          <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" aria-label="본문에 넣을 그림 파일" onChange={(e) => upload(Array.from(e.target.files ?? []))} />
        </div>
      )}
      <Textarea
        id={id}
        ref={ref}
        disabled={disabled}
        rows={rows}
        maxLength={maxLength}
        className="rounded-none rounded-b-md border-0 font-mono text-[13px] leading-relaxed shadow-none focus-visible:ring-0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={onPaste}
      />
      <MediaLibrary open={libOpen} onOpenChange={setLibOpen} onPick={(m) => insertImage(m.url, m.alt ?? '')} />
    </div>
  );
}
