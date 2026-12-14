import { Camera, File, FileText, Image as ImageIcon, Images, Music, Video } from 'lucide-react';
import type { SlashItem } from '../extensions/slash-command';

export type MediaPickKind = 'image' | 'gallery' | 'video' | 'audio' | 'pdf' | 'file' | 'camera';

/** 슬래시 메뉴 "미디어" 그룹 항목 (group 은 슬래시 메뉴 그룹화가 들어오면 사용된다) */
export function mediaSlashItems(onPick: (kind: MediaPickKind) => void): (SlashItem & { group: string })[] {
  const g = '미디어';
  const items: (SlashItem & { group: string })[] = [
    { group: g, key: 'image', title: '이미지', description: '사진 업로드 (크기 조절·캡션·확대)', keywords: ['image', 'picture', 'photo', 'img', '이미지', '사진', '그림'], icon: ImageIcon, run: () => onPick('image') },
    { group: g, key: 'gallery', title: '갤러리', description: '여러 장의 사진을 격자로', keywords: ['gallery', 'images', 'album', '갤러리', '앨범', '사진'], icon: Images, run: () => onPick('gallery') },
    { group: g, key: 'video', title: '동영상', description: '동영상 파일 업로드 (최대 용량은 관리자 설정)', keywords: ['video', 'movie', 'mp4', 'mov', '동영상', '영상', '비디오'], icon: Video, run: () => onPick('video') },
    { group: g, key: 'audio', title: '오디오', description: '녹음·음원 파일', keywords: ['audio', 'sound', 'mp3', 'voice', '오디오', '음성', '녹음', '소리'], icon: Music, run: () => onPick('audio') },
    { group: g, key: 'pdf', title: 'PDF', description: '문서 안에서 바로 보는 PDF', keywords: ['pdf', 'document', '피디에프', '문서'], icon: FileText, run: () => onPick('pdf') },
    { group: g, key: 'file', title: '파일', description: '파일 첨부 (다운로드 카드)', keywords: ['file', 'attachment', 'upload', '파일', '첨부'], icon: File, run: () => onPick('file') },
  ];
  // 모바일: 카메라로 바로 촬영
  if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
    items.push({ group: g, key: 'camera', title: '카메라로 촬영', description: '사진을 찍어 바로 넣기', keywords: ['camera', '카메라', '촬영'], icon: Camera, run: () => onPick('camera') });
  }
  return items;
}
