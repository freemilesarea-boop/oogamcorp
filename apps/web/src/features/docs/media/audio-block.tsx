'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Download, Music } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fileNodeAttributes, type FileNodeAttrs } from './file-node';
import { useFileStatus } from './file-status';
import { fileUrl } from './file-types';
import { Caption, FileMeta, UnavailableCard } from './media-ui';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    audioBlock: { setAudioBlock: (attrs: Partial<FileNodeAttrs>) => ReturnType };
  }
}

function AudioView({ node, editor, selected, updateAttributes }: NodeViewProps) {
  const a = node.attrs as FileNodeAttrs;
  const editable = editor.isEditable;
  const status = useFileStatus(a.fileId);
  if (!a.fileId || (status && status.status !== 'ok' && status.status !== 'loading')) {
    return <NodeViewWrapper data-type="audio-block"><UnavailableCard status={status ?? { status: 'missing' }} name={a.name} /></NodeViewWrapper>;
  }
  return (
    <NodeViewWrapper as="figure" data-type="audio-block" className="my-3">
      <div className={cn('rounded-lg border border-border p-3', selected && editable && 'outline outline-2 outline-offset-2 outline-foreground')}>
        <div className="mb-2 flex items-center gap-2 text-sm">
          <Music className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <FileMeta name={a.name} size={a.size} className="flex-1" />
          <a href={fileUrl(a.fileId, 'attachment')} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`${a.name} 다운로드`} title="다운로드" contentEditable={false}>
            <Download className="size-4" />
          </a>
        </div>
        <audio src={fileUrl(a.fileId)} controls preload="metadata" className="w-full" aria-label={a.name} />
      </div>
      {(editable && selected) || a.caption ? <Caption value={a.caption} editable={editable} onChange={(caption) => updateAttributes({ caption })} /> : null}
    </NodeViewWrapper>
  );
}

/** 오디오 블록 (녹음·음원 파일) */
export const AudioBlock = Node.create({
  name: 'audioBlock',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => fileNodeAttributes(),
  parseHTML: () => [{ tag: 'audio[data-type="audio-block"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['audio', mergeAttributes({ 'data-type': 'audio-block', controls: 'true', preload: 'metadata', src: node.attrs.fileId ? fileUrl(node.attrs.fileId) : null }, HTMLAttributes)];
  },
  addNodeView: () => ReactNodeViewRenderer(AudioView),
  addCommands() {
    return { setAudioBlock: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }) };
  },
});
