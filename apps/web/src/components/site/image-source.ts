/** CMS 이미지 URL → next/image 에 넘길 src 와 최적화 여부 (서버·클라이언트 공용, 순수 함수) */
export interface ImageSource {
  src: string;
  /** true: Next 이미지 최적화(AVIF/WebP·리사이즈) / false: 원본 URL 그대로 (허용 목록 밖 외부 호스트) */
  optimize: boolean;
}

export const LOCAL_MEDIA_PREFIX = '/api/v1/public/media/';

/**
 * - 로컬 저장소 드라이버(/api/v1/public/media/…): 출처와 무관하게 이 사이트 경로로 최적화
 * - Supabase Storage 공개 버킷(hosts 에 포함된 https 호스트): 최적화
 * - 그 밖의 http(s) URL: 최적화 없이 표시 / 그 외 스킴(javascript:, data: 등): 표시하지 않음
 */
export function imageSource(src: string | null | undefined, hosts: string | undefined): ImageSource | null {
  if (!src) return null;
  let u: URL;
  try {
    u = new URL(src, 'http://relative.invalid');
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.pathname.startsWith(LOCAL_MEDIA_PREFIX) && !u.search && !u.pathname.includes('..')) return { src: u.pathname, optimize: true };
  if (u.hostname === 'relative.invalid') return null;
  const allowed = (hosts ?? '').split(',').map((h) => h.trim()).filter(Boolean);
  if (u.protocol === 'https:' && allowed.includes(u.hostname) && u.pathname.startsWith('/storage/v1/object/public/')) return { src: u.toString(), optimize: true };
  return { src: u.toString(), optimize: false };
}
