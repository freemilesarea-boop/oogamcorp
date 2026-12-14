'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { ChevronDown, ChevronUp, Download, ExternalLink, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { fileNodeAttributes, type FileNodeAttrs } from './file-node';
import { useFileStatus } from './file-status';
import { fileUrl } from './file-types';
import { Caption, FileMeta, UnavailableCard } from './media-ui';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    pdfBlock: { setPdfBlock: (attrs: Partial<FileNodeAttrs> & { height?: number }) => ReturnType };
  }
}

/** 브라우저 내장 PDF 뷰어를 iframe 에 띄울 수 있는지 (iOS/안드로이드 모바일 브라우저는 대부분 불가 → 카드로 대체) */
function canInlinePdf(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  if (typeof nav.pdfViewerEnabled === 'boolean') return nav.pdfViewerEnabled;
  return !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function PdfView({ node, editor, selected, updateAttributes }: NodeViewProps) {
  const a = node.attrs as FileNodeAttrs & { height: number | null; collapsed: boolean | null };
  const editable = editor.isEditable;
  const status = useFileStatus(a.fileId);
  const [inline, setInline] = useState(true);
  useEffect(() => setInline(canInlinePdf()), []);
  const height = Math.min(1400, Math.max(240, Number(a.height) || 640));
  const collapsed = !!a.collapsed;
  if (!a.fileId || (status && status.status !== 'ok' && status.status !== 'loading')) {
    return <NodeViewWrapper data-type="pdf-block"><UnavailableCard status={status ?? { status: 'missing' }} name={a.name} /></NodeViewWrapper>;
  }
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    let h = height;
    const frame = (e.currentTarget.parentElement?.querySelector('iframe') ?? null) as HTMLIFrameElement | null;
    const move = (ev: PointerEvent) => {
      h = Math.min(1400, Math.max(240, height + ev.clientY - startY));
      if (frame) frame.style.height = `${h}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      updateAttributes({ height: Math.round(h) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <NodeViewWrapper as="figure" data-type="pdf-block" className="my-3">
      <div className={cn('overflow-hidden rounded-lg border border-border', selected && editable && 'outline outline-2 outline-offset-2 outline-foreground')}>
        <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-sm" contentEditable={false}>
          <FileText className="size-4 shrink-0 text-red-600" aria-hidden />
          <FileMeta name={a.name} size={a.size} className="flex-1" />
          {inline && (
            <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={collapsed ? '펼치기' : '접기'} title={collapsed ? '펼치기' : '접기'} onClick={() => (editable ? updateAttributes({ collapsed: !collapsed }) : undefined)} disabled={!editable}>
              {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
            </button>
          )}
          <a href={fileUrl(a.fileId, 'inline')} target="_blank" rel="noopener noreferrer" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="새 탭에서 열기" title="새 탭에서 열기"><ExternalLink className="size-4" /></a>
          <a href={fileUrl(a.fileId, 'attachment')} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`${a.name} 다운로드`} title="다운로드"><Download className="size-4" /></a>
        </div>
        {inline && !collapsed ? (
          <div className="relative">
            <iframe src={fileUrl(a.fileId, 'inline')} title={a.name} loading="lazy" className="block w-full bg-white" style={{ height }} />
            {editable && (
              <span role="separator" aria-label="PDF 높이 조절" onPointerDown={startResize} className="absolute bottom-0 left-1/2 h-1.5 w-12 -translate-x-1/2 cursor-ns-resize rounded-full bg-foreground/40 touch-none" />
            )}
          </div>
        ) : !inline ? (
          <a href={fileUrl(a.fileId, 'inline')} target="_blank" rel="noopener noreferrer" className="block px-3 py-6 text-center text-sm text-muted-foreground hover:bg-muted/50" contentEditable={false}>
            이 기기에서는 문서 안에서 PDF 를 표시할 수 없습니다. 눌러서 열기
          </a>
        ) : null}
      </div>
      {(editable && selected) || a.caption ? <Caption value={a.caption} editable={editable} onChange={(caption) => updateAttributes({ caption })} /> : null}
    </NodeViewWrapper>
  );
}

/** PDF 블록: 브라우저 내장 PDF 뷰어(iframe)로 문서 안에서 바로 보기 + 새 탭·다운로드 */
export const PdfBlock = Node.create({
  name: 'pdfBlock',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    ...fileNodeAttributes(),
    height: { default: null, parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-height')) || null, renderHTML: (a: Record<string, unknown>) => (a.height ? { 'data-height': a.height } : {}) },
    collapsed: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-collapsed') === 'true' || null, renderHTML: (a: Record<string, unknown>) => (a.collapsed ? { 'data-collapsed': 'true' } : {}) },
  }),
  parseHTML: () => [{ tag: 'a[data-type="pdf-block"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['a', mergeAttributes({ 'data-type': 'pdf-block', href: node.attrs.fileId ? fileUrl(node.attrs.fileId, 'inline') : null, target: '_blank', rel: 'noopener noreferrer' }, HTMLAttributes), String(node.attrs.name ?? 'PDF')];
  },
  addNodeView: () => ReactNodeViewRenderer(PdfView),
  addCommands() {
    return { setPdfBlock: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }) };
  },
});
