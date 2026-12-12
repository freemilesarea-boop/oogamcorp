import { serializeJsonLd } from './seo';

/** 구조화 데이터. 실행되지 않는 데이터 블록(application/ld+json)이라 CSP 스크립트 실행과 무관하다 */
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
