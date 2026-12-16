'use client';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { MediaLightbox, type PreviewItem } from '@/features/docs/media/media-ui';
import type { ChatMessage } from './api';
import { timeLabel } from './format';
import { ImageViewerContext, isImageAttachment } from './message';

/** 대화에 있는 사진을 보낸 순서대로 모은다 (삭제된 메시지·보내는 중 제외) */
export function collectImages(messages: ChatMessage[]): (PreviewItem & { id: string })[] {
  return messages.flatMap((m) => (m.deleted || m.pending ? [] : m.attachments.filter(isImageAttachment).map((a) => ({
    id: a.id,
    fileId: a.id,
    src: a.url,
    name: a.originalName,
    mime: a.detectedMime ?? a.mimeType,
    caption: `${m.author?.name ?? '알 수 없음'} · ${new Date(m.createdAt).toLocaleDateString('ko-KR')} ${timeLabel(m.createdAt)}`,
  }))));
}

/**
 * 메신저 사진 보기 — 사진을 누르면 새 창 대신 화면 안에서 크게 보고,
 * 같은 대화의 다른 사진으로 ←/→·밀기·썸네일로 넘긴다.
 */
export function ImageViewerProvider({ messages, children }: { messages: ChatMessage[]; children: ReactNode }) {
  const images = useMemo(() => collectImages(messages), [messages]);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = useCallback((id: string) => setOpenId(id), []);
  const index = openId ? images.findIndex((x) => x.id === openId) : -1;
  return (
    <ImageViewerContext.Provider value={open}>
      {children}
      {index >= 0 && <MediaLightbox key={openId} items={images} index={index} onClose={() => setOpenId(null)} />}
    </ImageViewerContext.Provider>
  );
}
