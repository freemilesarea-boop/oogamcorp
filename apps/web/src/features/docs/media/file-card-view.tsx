'use client';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Download, Eye, File, FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Presentation } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { useFileStatus } from './file-status';
import { fileIdFromUrl, fileUrl, formatBytes, isUuid, mediaKind } from './file-types';
import { MediaLightbox, UnavailableCard } from './media-ui';

export function iconForMime(mime: string | null | undefined) {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return FileImage;
  if (m.startsWith('video/')) return FileVideo;
  if (m.startsWith('audio/')) return FileAudio;
  if (m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return FileSpreadsheet;
  if (m.includes('presentation') || m.includes('powerpoint')) return Presentation;
  if (m.includes('zip')) return FileArchive;
  if (m.includes('pdf') || m.includes('word') || m.startsWith('text/') || m.includes('hwp') || m.includes('hancom')) return FileText;
  return File;
}

/** 첨부 파일 카드: 형식별 아이콘·크기·다운로드, 이미지·PDF·동영상·오디오는 미리보기 */
export function FileCardView({ node, editor, selected }: NodeViewProps) {
  const a = node.attrs as { href: string | null; name: string; size: number | null; mime: string | null; fileId: string | null };
  const fileId = isUuid(a.fileId) ? a.fileId : fileIdFromUrl(a.href);
  const status = useFileStatus(fileId);
  const [preview, setPreview] = useState(false);
  const mime = status?.mime ?? a.mime;
  const Icon = iconForMime(mime);
  const kind = mediaKind(mime);
  const href = fileId ? fileUrl(fileId, 'attachment') : typeof a.href === 'string' && /^(https?:|\/)/i.test(a.href) ? a.href : null;
  if (fileId && status && status.status !== 'ok' && status.status !== 'loading') {
    return <NodeViewWrapper data-type="file-attachment"><UnavailableCard status={status} name={a.name} /></NodeViewWrapper>;
  }
  return (
    <NodeViewWrapper data-type="file-attachment" className="my-2">
      <div className={cn('flex items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-[0.95em] hover:bg-muted/50', selected && editor.isEditable && 'outline outline-2 outline-foreground')}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{a.name || '파일'}</span>
          <span className="block text-xs text-muted-foreground tabular-nums">{[formatBytes(status?.size ?? a.size), mime ? mime.split('/')[1]?.toUpperCase().slice(0, 12) : null].filter(Boolean).join(' · ')}</span>
        </span>
        {fileId && kind !== 'file' && (
          <button type="button" onClick={() => setPreview(true)} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`${a.name} 미리보기`} title="미리보기" contentEditable={false}>
            <Eye className="size-4" />
          </button>
        )}
        {href && (
          <a href={href} {...(fileId ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`${a.name} 다운로드`} title="다운로드" contentEditable={false}>
            <Download className="size-4" />
          </a>
        )}
      </div>
      {preview && fileId && <MediaLightbox items={[{ fileId, name: a.name, mime }]} index={0} onClose={() => setPreview(false)} />}
    </NodeViewWrapper>
  );
}
