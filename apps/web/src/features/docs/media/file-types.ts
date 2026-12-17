/**
 * 파일 형식 판별 도우미 (브라우저 측 1차 판단 — 최종 검증은 서버의 매직 바이트 검사).
 * 서버 정책(apps/api/src/modules/files/file-policy.ts ALLOWED_TYPES)과 같은 표를 쓴다.
 */
export const ALLOWED_TYPES: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
  'application/pdf': ['pdf'],
  'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.ms-excel': ['xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.ms-powerpoint': ['ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/x-hwp': ['hwp'],
  'application/haansofthwp': ['hwp'],
  'application/vnd.hancom.hwpx': ['hwpx'],
  'text/plain': ['txt', 'md', 'log'],
  'text/markdown': ['md'],
  'text/csv': ['csv'],
  'application/csv': ['csv'],
  'application/zip': ['zip'],
  'application/x-zip-compressed': ['zip'],
  'video/mp4': ['mp4', 'm4v'],
  'video/x-m4v': ['m4v'],
  'video/quicktime': ['mov'],
  'video/webm': ['webm'],
  'audio/mpeg': ['mp3'],
  'audio/mp3': ['mp3'],
  'audio/mp4': ['m4a'],
  'audio/x-m4a': ['m4a'],
  'audio/m4a': ['m4a'],
  'audio/aac': ['m4a'],
  'audio/wav': ['wav'],
  'audio/x-wav': ['wav'],
  'audio/wave': ['wav'],
  'audio/ogg': ['ogg', 'oga'],
  'audio/webm': ['webm'],
  'audio/flac': ['flac'],
  'audio/x-flac': ['flac'],
};

/** 확장자 → 대표 MIME (브라우저가 형식을 비워 보내거나 엉뚱한 형식을 줄 때 — 예: 윈도우의 csv=application/vnd.ms-excel) */
const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  hwp: 'application/x-hwp', hwpx: 'application/vnd.hancom.hwpx', txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  zip: 'application/zip', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
};

export type MediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'file';

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** 업로드에 쓸 MIME: 브라우저 형식이 확장자와 맞으면 그대로, 아니면 확장자 기준. 허용되지 않으면 '' */
export function guessMime(name: string, browserType?: string | null): string {
  const ext = extOf(name);
  const t = (browserType ?? '').toLowerCase().split(';')[0].trim();
  if (t && ALLOWED_TYPES[t]?.includes(ext)) return t;
  return EXT_MIME[ext] ?? '';
}

export function isAllowedFile(name: string, browserType?: string | null): boolean {
  return guessMime(name, browserType) !== '';
}

/** 편집기 블록 종류 */
export function mediaKind(mime: string | null | undefined): MediaKind {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/') && m !== 'image/svg+xml') return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  return 'file';
}

/** 파일 모아보기 분류 (서버 fileCategory 와 동일) */
export type FileCategory = 'image' | 'video' | 'audio' | 'pdf' | 'document' | 'archive' | 'other';
export function fileCategory(mime: string): FileCategory {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  if (m === 'application/zip' || m === 'application/x-zip-compressed') return 'archive';
  if (m.startsWith('text/') || /word|excel|powerpoint|officedocument|hwp|hancom/.test(m) || m === 'application/csv') return 'document';
  return 'other';
}

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  image: '이미지', video: '동영상', audio: '오디오', pdf: 'PDF', document: '문서', archive: '압축', other: '기타',
};

/** input[type=file] accept 값 */
export const ACCEPT = {
  any: Object.keys(EXT_MIME).map((e) => `.${e}`).join(','),
  image: 'image/jpeg,image/png,image/gif,image/webp,image/avif',
  video: 'video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm',
  audio: 'audio/*,.mp3,.m4a,.wav,.ogg,.flac',
  pdf: 'application/pdf,.pdf',
} as const;

export function formatBytes(n: number | null | undefined): string {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  return `${(v / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** 파일 ID → 같은 출처 다운로드 주소 (서버가 요청마다 권한 확인 후 서명 URL 로 리디렉션) */
export function fileUrl(fileId: string, disposition?: 'inline' | 'attachment'): string {
  if (!isUuid(fileId)) return '';
  return `/api/v1/files/${fileId}/download${disposition ? `?disposition=${disposition}` : ''}`;
}

/** 서버가 작은 WebP 미리보기를 만들어 주는 이미지 형식 (GIF 는 움직임 유지를 위해 원본) */
const THUMB_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
export const hasThumb = (mime: string | null | undefined): boolean => !!mime && THUMB_MIMES.has(mime);

/**
 * 이미지 미리보기 주소 (원본 대신 작은 WebP — 느린 PC·회선에서도 빨리 뜨고 브라우저가 오래 캐시).
 * 480·960 = 목록·말풍선, 1600 = 크게 보기. 미리보기가 없는 형식이면 원본 주소.
 */
export function thumbUrl(fileId: string, width: 480 | 960 | 1600, mime: string | null | undefined): string {
  if (!isUuid(fileId)) return '';
  return hasThumb(mime) ? `/api/v1/files/${fileId}/thumb?w=${width}` : fileUrl(fileId, 'inline');
}

/** 기존 노드의 href/src (/api/v1/files/<id>/download) 에서 파일 ID 추출 */
export function fileIdFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = /^\/api\/v1\/files\/([0-9a-f-]{36})\/download/i.exec(url);
  return m && isUuid(m[1]) ? m[1] : null;
}
