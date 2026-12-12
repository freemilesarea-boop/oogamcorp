import 'server-only';
import { unstable_cache } from 'next/cache';
import { cmsFetch, cmsQuery, logFallback } from './cms-fetch';
import { previewViewer } from './cms-preview';
import { PUBLIC_REVALIDATE_SECONDS, PUBLIC_SITE_TAG } from './public-cache';
import { isCmsSite, isStaticSite } from './site-mode';
import { staticFetch } from './static-site/static-fetch';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** 별도 API 서버 배포: API 가 게시 시 웹 캐시를 비울 수 있을 때(REVALIDATE_SECRET 설정)만 캐시한다 */
const apiCacheEnabled = () => !!process.env.REVALIDATE_SECRET;

class UpstreamError extends Error {}

async function fetchApi<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API}/api/v1/public${path}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * 공개 데이터 캐시 (Next 데이터 캐시, 태그 'public-site').
 * - CMS 변경이 성공하면 즉시 비운다: 홈페이지 CMS 배포는 /api/v1 프록시가 직접, 별도 API 배포는 API 가 /api/revalidate 호출.
 * - 예약 게시(게시일 도래)와 갱신 호출 실패에 대비해 PUBLIC_REVALIDATE_SECONDS 마다 다시 읽는다.
 * - 오류 결과는 캐시하지 않는다(함수가 던지면 저장되지 않음).
 */
const cachedCms = (path: string) =>
  unstable_cache(() => cmsQuery(path, false), ['public-site', 'cms', path], { tags: [PUBLIC_SITE_TAG], revalidate: PUBLIC_REVALIDATE_SECONDS })();
const cachedApi = (path: string) =>
  unstable_cache(() => fetchApi<unknown>(path), ['public-site', 'api', path], { tags: [PUBLIC_SITE_TAG], revalidate: PUBLIC_REVALIDATE_SECONDS })();

/**
 * 서버 컴포넌트(공개 홈페이지)용 API 호출. 게시(PUBLISHED)된 콘텐츠만 반환하는 /public 엔드포인트를 사용한다.
 * API 가 응답하지 않으면 null 을 반환하고 페이지는 빈 상태를 렌더링한다(가짜 데이터로 대체하지 않음).
 *
 * 캐시: 게시 상태 변경이 즉시 반영되도록 "변경 시 태그 무효화 + 짧은 시간 기반 갱신" 으로만 캐시한다.
 * 무효화 경로가 없는 구성(별도 API 배포에 REVALIDATE_SECRET 미설정)은 예전처럼 캐시하지 않는다(no-store).
 * 미리보기(검증된 편집자)는 항상 캐시 없이 초안을 읽는다.
 */
export async function publicFetch<T>(path: string): Promise<T | null> {
  // 백엔드 미연결 배포(Vercel 홈페이지 우선 공개): 번들된 가상 샘플 스냅샷을 읽기 전용으로 사용
  if (isStaticSite) return (staticFetch(path) as T | null) ?? null;
  // 홈페이지 CMS 배포: 같은 프로세스의 CMS 백엔드를 직접 호출 (검증된 편집자의 미리보기면 초안 포함)
  if (isCmsSite) {
    if ((await previewViewer()) !== null) return ((await cmsFetch(path, true)) as T | null) ?? null;
    try {
      return ((await cachedCms(path)) as T | null) ?? null;
    } catch (e) {
      logFallback(path, e);
      return (staticFetch(path) as T | null) ?? null;
    }
  }
  try {
    return apiCacheEnabled() ? ((await cachedApi(path)) as T | null) : await fetchApi<T>(path);
  } catch {
    return null;
  }
}

export const siteUrl = process.env.PUBLIC_SITE_URL ?? 'http://localhost:3000';
