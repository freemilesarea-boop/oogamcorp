import type { SlashItem } from './slash-command';
import { editorSlashItems } from './slash-editor-items';

/** 슬래시 항목을 만들 때 쓸 수 있는 편집기 기능 */
export interface SlashContext {
  /** 이미지·파일 업로드 창 열기 */
  onUpload: (kind: 'image' | 'file') => void;
}

export type SlashProvider = (ctx: SlashContext) => SlashItem[];

/**
 * 슬래시 메뉴 항목 공급자 목록.
 * 새 블록을 추가하는 모듈은 자기 파일에 `(ctx) => SlashItem[]` 공급자를 만들고 여기에 한 줄만 추가한다
 * (group: 'basic' | 'media' | 'database' | 'advanced' 로 묶음 지정).
 */
export const SLASH_PROVIDERS: SlashProvider[] = [
  editorSlashItems,
];
