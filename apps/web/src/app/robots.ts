import type { MetadataRoute } from 'next';
import { buildRobots } from '@/components/site/seo';
import { siteUrl } from '@/lib/server-api';
import { isPreview } from '@/lib/site-mode';

/** Preview: 전체 크롤링 차단 / 운영: /admin·/api 차단 + sitemap (seo.ts buildRobots) */
export default function robots(): MetadataRoute.Robots {
  return buildRobots({ preview: isPreview, base: siteUrl });
}
