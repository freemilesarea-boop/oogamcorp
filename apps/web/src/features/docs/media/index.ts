import type { Extensions } from '@tiptap/react';
import { AudioBlock } from './audio-block';
import { ImageBlock } from './image-block';
import { ImageGallery } from './image-gallery';
import { PdfBlock } from './pdf-block';
import { UploadPlaceholder } from './upload-placeholder';
import { VideoBlock } from './video-block';

/** 파일·미디어 블록 (13단계). 이미지(기존 'image' 노드 확장)·갤러리·동영상·오디오·PDF + 업로드 자리 표시. 첨부 파일 카드는 extensions/file-attachment */
export function mediaExtensions(): Extensions {
  return [ImageBlock, ImageGallery, VideoBlock, AudioBlock, PdfBlock, UploadPlaceholder];
}

export { mediaSlashItems, type MediaPickKind } from './slash-items';
export { useMediaUpload } from './use-media-upload';
