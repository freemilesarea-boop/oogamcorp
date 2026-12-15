'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Captions, Download } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { BlockTools, ToolBtn } from './image-block';
import { fileNodeAttributes, type FileNodeAttrs } from './file-node';
import { useFileStatus } from './file-status';
import { fileUrl } from './file-types';
import { Caption, UnavailableCard } from './media-ui';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    videoBlock: { setVideoBlock: (attrs: Partial<FileNodeAttrs>) => ReturnType };
  }
}

function VideoView({ node, editor, selected, updateAttributes }: NodeViewProps) {
  const a = node.attrs as FileNodeAttrs;
  const editable = editor.isEditable;
  const status = useFileStatus(a.fileId);
  const [captionOn, setCaptionOn] = useState(!!a.caption);
  if (!a.fileId || (status && status.status !== 'ok' && status.status !== 'loading')) {
    return <NodeViewWrapper data-type="video-block"><UnavailableCard status={status ?? { status: 'missing' }} name={a.name} /></NodeViewWrapper>;
  }
  return (
    <NodeViewWrapper as="figure" data-type="video-block" className="relative my-3">
      <div className={cn('relative overflow-hidden rounded-md bg-black', selected && editable && 'outline outline-2 outline-offset-2 outline-foreground')}>
        {/* #t=0.1: iOS 등에서 첫 프레임을 포스터로 표시. 서명 URL 리디렉션 후에도 Range 요청으로 탐색 가능 */}
        <video src={`${fileUrl(a.fileId)}#t=0.1`} controls playsInline preload="metadata" className="block max-h-[70vh] w-full" aria-label={a.name}>
          <a href={fileUrl(a.fileId, 'attachment')}>{a.name} 내려받기</a>
        </video>
        {editable && selected && (
          <BlockTools>
            <ToolBtn label="캡션" active={captionOn} onClick={() => setCaptionOn((v) => !v)}><Captions /></ToolBtn>
            <ToolBtn label="다운로드" onClick={() => window.open(fileUrl(a.fileId!, 'attachment'), '_self')}><Download /></ToolBtn>
          </BlockTools>
        )}
      </div>
      {(captionOn || a.caption) && <Caption value={a.caption} editable={editable} onChange={(caption) => updateAttributes({ caption })} />}
    </NodeViewWrapper>
  );
}

/** 동영상 블록 (업로드한 파일 — HTML5 플레이어, 모바일 인라인 재생) */
export const VideoBlock = Node.create({
  name: 'videoBlock',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => fileNodeAttributes(),
  parseHTML: () => [{ tag: 'video[data-type="video-block"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['video', mergeAttributes({ 'data-type': 'video-block', controls: 'true', playsinline: 'true', preload: 'metadata', src: node.attrs.fileId ? fileUrl(node.attrs.fileId) : null }, HTMLAttributes)];
  },
  addNodeView: () => ReactNodeViewRenderer(VideoView),
  addCommands() {
    return { setVideoBlock: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }) };
  },
});
