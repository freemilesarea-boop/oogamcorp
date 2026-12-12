import { revalidatePath, revalidateTag } from 'next/cache';

/** 공개 사이트 데이터 캐시 태그 (server-api.ts publicFetch) */
export const PUBLIC_SITE_TAG = 'public-site';
/** 시간 기반 갱신 주기(초) — 예약 게시와 갱신 호출 실패에 대비한 안전망 */
export const PUBLIC_REVALIDATE_SECONDS = 60;

/** 공개 사이트 캐시 즉시 무효화 (데이터 캐시 + 렌더 캐시). 실패해도 호출자를 실패시키지 않는다 */
export function revalidatePublicSite(): boolean {
  try {
    revalidateTag(PUBLIC_SITE_TAG);
    revalidatePath('/', 'layout');
    return true;
  } catch (e) {
    console.error('[revalidate] 공개 사이트 캐시 무효화 실패', (e as Error)?.message ?? e);
    return false;
  }
}

/** /api/v1 프록시: 공개 콘텐츠를 바꿀 수 있는 CMS 쓰기 요청인지 (문의·이미지 업로드·조회 제외) */
export function isPublicContentWrite(method: string, pathname: string, status: number): boolean {
  if (status >= 400 || method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  return /^\/api\/v1\/cms\/(brands|portfolio|posts|pages|business-areas|revisions)(\/|$)/.test(pathname);
}

/** 상수 시간 비교 (Bearer 비밀값) */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
