import type { MetadataRoute } from 'next';
import { getSitemap } from '@/components/site/data';
import { buildSitemap } from '@/components/site/seo';
import { siteUrl } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

/** 게시된 CMS 항목(고정 페이지·사업 영역·브랜드·뉴스·채용) 포함. /admin·/api 제외 (seo.ts buildSitemap) */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap(await getSitemap(), siteUrl);
}
