import type { Metadata, MetadataRoute } from 'next';
import type { PublicPost, Seo, SiteSettings, SitemapData } from './types';

/**
 * 공개 사이트 SEO 빌더 (순수 함수 — 서버 컴포넌트·라우트·테스트 공용).
 * 문구는 CMS 값을 그대로 쓰고, 없을 때만 기존 기본 문구를 사용한다.
 */

export const SITE_NAME = 'OOGAM';
/** app/opengraph-image.tsx 가 만드는 기본 공유 이미지 */
/** 조직 로고 (PWA 아이콘, 512px) */
export const LOGO_PATH = '/pwa/icon-512.png';
export const DEFAULT_OG_IMAGE = { url: '/opengraph-image', width: 1200, height: 630, alt: 'OOGAM — Ideas Become Impact.' };

export function absoluteUrl(path: string, base: string): string {
  return new URL(path, base).toString();
}

/** CMS SEO 필드 → Next Metadata (canonical·OpenGraph·Twitter 포함). 이미지가 없으면 기본 공유 이미지 */
export function seoMetadata(opts: {
  seo?: Partial<Seo> | null;
  fallbackTitle: string;
  fallbackDescription?: string;
  path: string;
  image?: string | null;
  type?: 'website' | 'article';
  publishedTime?: string | null;
  modifiedTime?: string | null;
}): Metadata {
  const title = opts.seo?.title || opts.fallbackTitle;
  const description = opts.seo?.description || opts.fallbackDescription;
  const image = opts.seo?.ogImageUrl || opts.image || undefined;
  const images = image ? [{ url: image }] : [DEFAULT_OG_IMAGE];
  return {
    title: { absolute: title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}` },
    description,
    alternates: { canonical: opts.path },
    openGraph: {
      title, description, url: opts.path, type: opts.type ?? 'website', siteName: SITE_NAME, locale: 'ko_KR', images,
      ...(opts.type === 'article' && opts.publishedTime ? { publishedTime: opts.publishedTime } : {}),
      ...(opts.type === 'article' && opts.modifiedTime ? { modifiedTime: opts.modifiedTime } : {}),
    },
    twitter: { card: 'summary_large_image', title, description, images: images.map((i) => i.url) },
  };
}

type JsonLd = Record<string, unknown>;

const httpOnly = (u: string | undefined | null): u is string => !!u && /^https?:\/\//i.test(u);

/** 홈: Organization (회사 정보·SNS 는 CMS 사이트 설정 값이 있을 때만) */
export function organizationJsonLd(opts: { name: string; base: string; settings?: SiteSettings | null; description?: string | null }): JsonLd {
  const s = opts.settings ?? {};
  const sameAs = (s.socials ?? []).map((l) => l.href).filter(httpOnly);
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': absoluteUrl('/#organization', opts.base),
    name: opts.name,
    ...(s.companyName && s.companyName !== opts.name ? { legalName: s.companyName } : {}),
    url: absoluteUrl('/', opts.base),
    logo: absoluteUrl(LOGO_PATH, opts.base),
    ...(opts.description ? { description: opts.description } : {}),
    ...(s.email ? { email: s.email } : {}),
    ...(s.phone ? { telephone: s.phone } : {}),
    ...(s.address ? { address: { '@type': 'PostalAddress', streetAddress: s.address, addressCountry: 'KR' } } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

/** 홈: WebSite */
export function websiteJsonLd(opts: { name: string; base: string; description?: string | null }): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': absoluteUrl('/#website', opts.base),
    name: opts.name,
    url: absoluteUrl('/', opts.base),
    inLanguage: 'ko-KR',
    ...(opts.description ? { description: opts.description } : {}),
    publisher: { '@id': absoluteUrl('/#organization', opts.base) },
  };
}

/** 뉴스·인사이트 상세: NewsArticle */
export function newsArticleJsonLd(opts: { post: Pick<PublicPost, 'title' | 'excerpt' | 'coverImageUrl' | 'publishedAt' | 'updatedAt' | 'seoDescription'>; path: string; base: string; siteName: string }): JsonLd {
  const { post } = opts;
  const url = absoluteUrl(opts.path, opts.base);
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: post.title.slice(0, 110),
    ...(post.seoDescription || post.excerpt ? { description: post.seoDescription || post.excerpt } : {}),
    image: [post.coverImageUrl && httpOnly(post.coverImageUrl) ? post.coverImageUrl : absoluteUrl(DEFAULT_OG_IMAGE.url, opts.base)],
    datePublished: post.publishedAt,
    dateModified: post.updatedAt || post.publishedAt,
    inLanguage: 'ko-KR',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    url,
    author: { '@type': 'Organization', name: opts.siteName, url: absoluteUrl('/', opts.base) },
    publisher: { '@type': 'Organization', '@id': absoluteUrl('/#organization', opts.base), name: opts.siteName, logo: { '@type': 'ImageObject', url: absoluteUrl(LOGO_PATH, opts.base) } },
  };
}

/** 상세 페이지 경로: BreadcrumbList (홈 → 목록 → 현재) */
export function breadcrumbJsonLd(items: { name: string; path: string }[], base: string): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: absoluteUrl(it.path, base) })),
  };
}

/** <script type="application/ld+json"> 에 안전하게 넣을 문자열 (</script> 등 탈출 방지) */
export function serializeJsonLd(data: JsonLd | JsonLd[]): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const PAGE_PATHS: Record<string, string> = {
  home: '/', about: '/about', business: '/business', careers: '/careers', contact: '/contact', privacy: '/privacy', terms: '/terms',
};
/** CMS 응답이 없어도 항상 존재하는 공개 목록 페이지 */
const STATIC_PATHS = ['/', '/about', '/business', '/brands', '/portfolio', '/news', '/careers', '/contact'];

/** 슬러그 경로 조각 — 경로 탈출·관리자 경로 방지 */
const seg = (slug: string) => encodeURIComponent(slug);

export function postPath(post: Pick<PublicPost, 'type' | 'slug'>): string {
  return post.type === 'CAREER' ? `/careers/${seg(post.slug)}` : `/news/${seg(post.slug)}`;
}

/** sitemap.xml — 게시된 CMS 항목 포함, /admin·/api 는 절대 포함하지 않는다 */
export function buildSitemap(data: SitemapData | null, base: string): MetadataRoute.Sitemap {
  const url = (p: string) => absoluteUrl(p, base);
  const out: MetadataRoute.Sitemap = STATIC_PATHS.map((p) => ({ url: url(p), changeFrequency: 'weekly', priority: p === '/' ? 1 : 0.7 }));
  const index = new Map(out.map((e, i) => [e.url, i]));
  const push = (e: MetadataRoute.Sitemap[number]) => {
    if (/\/(admin|api)(\/|$)/.test(new URL(e.url).pathname)) return;
    const i = index.get(e.url);
    if (i !== undefined) {
      out[i] = { ...out[i], lastModified: e.lastModified };
      return;
    }
    index.set(e.url, out.length);
    out.push(e);
  };
  if (!data) return out;
  for (const p of data.pages) if (PAGE_PATHS[p.key]) push({ url: url(PAGE_PATHS[p.key]), lastModified: p.updatedAt, changeFrequency: 'monthly', priority: 0.6 });
  for (const a of data.businessAreas ?? []) push({ url: url(`/business/${seg(a.slug)}`), lastModified: a.updatedAt, changeFrequency: 'monthly', priority: 0.7 });
  for (const b of data.brands) push({ url: url(`/brands/${seg(b.slug)}`), lastModified: b.updatedAt, changeFrequency: 'monthly', priority: 0.6 });
  for (const p of data.portfolio ?? []) push({ url: url(`/portfolio/${seg(p.slug)}`), lastModified: p.updatedAt, changeFrequency: 'monthly', priority: 0.5 });
  for (const p of data.posts) push({ url: url(postPath(p)), lastModified: p.updatedAt, changeFrequency: 'monthly', priority: 0.5 });
  // 목록 페이지의 최종 수정일 = 하위 항목 중 최신
  const latest = (xs: { updatedAt: string }[]) => xs.map((x) => x.updatedAt).sort().at(-1);
  const lists: [string, string | undefined][] = [
    ['/brands', latest(data.brands)],
    ['/business', latest(data.businessAreas ?? [])],
    ['/news', latest(data.posts.filter((p) => p.type !== 'CAREER'))],
    ['/careers', latest(data.posts.filter((p) => p.type === 'CAREER'))],
  ];
  for (const [p, d] of lists) {
    const i = index.get(url(p));
    if (d && i !== undefined && (!out[i].lastModified || String(out[i].lastModified) < d)) out[i] = { ...out[i], lastModified: d };
  }
  return out;
}

/** robots.txt — Preview 빌드는 전체 차단, 운영은 /admin·/api 차단 + sitemap */
export function buildRobots(opts: { preview: boolean; base: string }): MetadataRoute.Robots {
  if (opts.preview) return { rules: [{ userAgent: '*', disallow: '/' }] };
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/admin/', '/api/'] }],
    sitemap: absoluteUrl('/sitemap.xml', opts.base),
    host: opts.base,
  };
}
