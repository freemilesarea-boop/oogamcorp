import { isUuid } from './file-types';

/** 파일 API 를 가리키는 미디어 노드 공통 속성 (URL 대신 fileId 만 저장 — 임의 URL 주입 방지) */
export function fileNodeAttributes() {
  return {
    fileId: {
      default: null,
      parseHTML: (el: HTMLElement) => (isUuid(el.getAttribute('data-file-id')) ? el.getAttribute('data-file-id') : null),
      renderHTML: (a: Record<string, unknown>) => (a.fileId ? { 'data-file-id': a.fileId } : {}),
    },
    name: { default: '파일', parseHTML: (el: HTMLElement) => el.getAttribute('data-name') ?? '파일', renderHTML: (a: Record<string, unknown>) => ({ 'data-name': a.name }) },
    size: { default: null, parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-size')) || null, renderHTML: (a: Record<string, unknown>) => (a.size ? { 'data-size': a.size } : {}) },
    mime: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-mime'), renderHTML: (a: Record<string, unknown>) => (a.mime ? { 'data-mime': a.mime } : {}) },
    caption: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-caption'), renderHTML: (a: Record<string, unknown>) => (a.caption ? { 'data-caption': a.caption } : {}) },
  };
}

export interface FileNodeAttrs {
  fileId: string | null;
  name: string;
  size: number | null;
  mime: string | null;
  caption: string | null;
}
