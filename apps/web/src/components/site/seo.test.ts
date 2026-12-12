import { describe, expect, it } from 'vitest';
import { isPublicContentWrite, safeEqual } from '@/lib/public-cache';
import { imageSource } from './image-source';
import {
  breadcrumbJsonLd, buildRobots, buildSitemap, DEFAULT_OG_IMAGE, newsArticleJsonLd, organizationJsonLd, seoMetadata, serializeJsonLd, websiteJsonLd,
} from './seo';

const BASE = 'https://oogam.co.kr';

describe('seoMetadata', () => {
  it('uses CMS SEO fields with canonical, OG and Twitter', () => {
    const m = seoMetadata({ seo: { title: '회사 소개', description: '설명', ogImageUrl: 'https://cdn.example/og.png' }, fallbackTitle: 'x', path: '/about' });
    expect(m.title).toEqual({ absolute: '회사 소개 | OOGAM' });
    expect(m.description).toBe('설명');
    expect(m.alternates?.canonical).toBe('/about');
    expect(m.openGraph).toMatchObject({ title: '회사 소개', url: '/about', locale: 'ko_KR', images: [{ url: 'https://cdn.example/og.png' }] });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', images: ['https://cdn.example/og.png'] });
  });

  it('falls back to defaults and the generated OG image; keeps titles containing the brand', () => {
    const m = seoMetadata({ fallbackTitle: 'OOGAM — Ideas Become Impact.', fallbackDescription: '기본', path: '/' });
    expect(m.title).toEqual({ absolute: 'OOGAM — Ideas Become Impact.' });
    expect(m.description).toBe('기본');
    expect((m.openGraph as { images: unknown[] }).images).toEqual([DEFAULT_OG_IMAGE]);
  });

  it('adds article times for detail pages', () => {
    const m = seoMetadata({ fallbackTitle: '뉴스', path: '/news/a', type: 'article', publishedTime: '2026-12-01T00:00:00Z', modifiedTime: '2026-12-02T00:00:00Z', image: 'https://x.example/c.webp' });
    expect(m.openGraph).toMatchObject({ type: 'article', publishedTime: '2026-12-01T00:00:00Z', modifiedTime: '2026-12-02T00:00:00Z' });
  });
});

describe('JSON-LD builders', () => {
  it('Organization uses CMS company info and only http(s) social links', () => {
    const org = organizationJsonLd({
      name: 'OOGAM', base: BASE, description: 'AI',
      settings: { companyName: '주식회사 오감', email: 'hello@oogam.co.kr', phone: '02-000-0000', address: '서울', socials: [{ href: 'https://instagram.com/oogam' }, { href: 'javascript:alert(1)' }] },
    });
    expect(org).toMatchObject({ '@type': 'Organization', name: 'OOGAM', legalName: '주식회사 오감', url: `${BASE}/`, email: 'hello@oogam.co.kr', sameAs: ['https://instagram.com/oogam'] });
    expect(organizationJsonLd({ name: 'OOGAM', base: BASE })).not.toHaveProperty('sameAs');
  });

  it('WebSite links to the organization', () => {
    expect(websiteJsonLd({ name: 'OOGAM', base: BASE })).toMatchObject({ '@type': 'WebSite', inLanguage: 'ko-KR', publisher: { '@id': `${BASE}/#organization` } });
  });

  it('NewsArticle has headline, dates, absolute URL and a fallback image', () => {
    const a = newsArticleJsonLd({
      post: { title: '제목', excerpt: '요약', coverImageUrl: null, publishedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z', seoDescription: null },
      path: '/news/%ED%95%9C', base: BASE, siteName: 'OOGAM',
    });
    expect(a).toMatchObject({ '@type': 'NewsArticle', headline: '제목', description: '요약', datePublished: '2026-12-01T00:00:00Z', dateModified: '2026-12-03T00:00:00Z', url: `${BASE}/news/%ED%95%9C` });
    expect(a.image).toEqual([`${BASE}/opengraph-image`]);
  });

  it('BreadcrumbList numbers items with absolute URLs', () => {
    const b = breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'News', path: '/news' }], BASE);
    expect(b.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${BASE}/` },
      { '@type': 'ListItem', position: 2, name: 'News', item: `${BASE}/news` },
    ]);
  });

  it('serializes safely inside a script tag', () => {
    const s = serializeJsonLd({ name: '</script><script>alert(1)</script>&' });
    expect(s).not.toContain('</script>');
    expect(s).not.toContain('<');
    expect(JSON.parse(s)).toEqual({ name: '</script><script>alert(1)</script>&' });
  });
});

describe('sitemap / robots', () => {
  const data = {
    pages: [{ key: 'about', updatedAt: '2026-11-01T00:00:00.000Z' }, { key: 'site', updatedAt: '2026-11-01T00:00:00.000Z' }, { key: 'privacy', updatedAt: '2026-10-01T00:00:00.000Z' }],
    brands: [{ slug: 'deutda', updatedAt: '2026-11-05T00:00:00.000Z' }],
    businessAreas: [{ slug: 'ai-education', updatedAt: '2026-11-06T00:00:00.000Z' }],
    posts: [
      { type: 'NEWS' as const, slug: '첫 소식', updatedAt: '2026-12-01T00:00:00.000Z' },
      { type: 'CAREER' as const, slug: 'designer', updatedAt: '2026-12-02T00:00:00.000Z' },
    ],
  };

  it('includes static pages even without CMS data', () => {
    const urls = buildSitemap(null, BASE).map((e) => e.url);
    expect(urls).toContain(`${BASE}/`);
    expect(urls).toContain(`${BASE}/contact`);
    expect(urls.some((u) => u.includes('/admin'))).toBe(false);
  });

  it('adds published CMS items, dedupes, encodes slugs and never lists /admin or /api', () => {
    const map = buildSitemap(data, BASE);
    const urls = map.map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain(`${BASE}/privacy`);
    expect(urls).toContain(`${BASE}/brands/deutda`);
    expect(urls).toContain(`${BASE}/business/ai-education`);
    expect(urls).toContain(`${BASE}/news/${encodeURIComponent('첫 소식')}`);
    expect(urls).toContain(`${BASE}/careers/designer`);
    expect(urls.some((u) => /\/(admin|api)(\/|$)/.test(new URL(u).pathname))).toBe(false);
    expect(urls.some((u) => u.endsWith('/site'))).toBe(false);
    // 목록 페이지 최종 수정일 = 최신 하위 항목
    expect(map.find((e) => e.url === `${BASE}/news`)?.lastModified).toBe('2026-12-01T00:00:00.000Z');
    expect(map.find((e) => e.url === `${BASE}/about`)?.lastModified).toBe('2026-11-01T00:00:00.000Z');
  });

  it('robots: production disallows /admin and /api with sitemap; preview blocks everything', () => {
    const r = buildRobots({ preview: false, base: BASE });
    expect(r.rules).toEqual([{ userAgent: '*', allow: '/', disallow: ['/admin', '/admin/', '/api/'] }]);
    expect(r.sitemap).toBe(`${BASE}/sitemap.xml`);
    expect(buildRobots({ preview: true, base: BASE })).toEqual({ rules: [{ userAgent: '*', disallow: '/' }] });
  });
});

describe('imageSource (next/image 최적화 대상)', () => {
  const hosts = 'abc.supabase.co';
  it('optimizes local media paths regardless of origin', () => {
    expect(imageSource('http://127.0.0.1:3000/api/v1/public/media/cms/x/2026/12/y.webp', hosts)).toEqual({ src: '/api/v1/public/media/cms/x/2026/12/y.webp', optimize: true });
    expect(imageSource('/api/v1/public/media/cms/a.webp', undefined)).toEqual({ src: '/api/v1/public/media/cms/a.webp', optimize: true });
  });
  it('optimizes only configured Supabase public storage URLs', () => {
    expect(imageSource('https://abc.supabase.co/storage/v1/object/public/oogam-public/cms/a.webp', hosts)?.optimize).toBe(true);
    expect(imageSource('https://abc.supabase.co/storage/v1/object/sign/x.webp', hosts)?.optimize).toBe(false);
    expect(imageSource('https://evil.example/storage/v1/object/public/a.webp', hosts)?.optimize).toBe(false);
    expect(imageSource('http://abc.supabase.co/storage/v1/object/public/a.webp', hosts)?.optimize).toBe(false);
  });
  it('rejects non-http schemes and relative junk', () => {
    expect(imageSource('javascript:alert(1)', hosts)).toBeNull();
    expect(imageSource('data:image/png;base64,AAAA', hosts)).toBeNull();
    expect(imageSource('/etc/passwd', hosts)).toBeNull();
    expect(imageSource('', hosts)).toBeNull();
  });
});

describe('revalidation helpers', () => {
  it('only CMS content writes trigger public cache revalidation', () => {
    expect(isPublicContentWrite('POST', '/api/v1/cms/posts/1/status', 200)).toBe(true);
    expect(isPublicContentWrite('PUT', '/api/v1/cms/pages/home/publish', 200)).toBe(true);
    expect(isPublicContentWrite('PATCH', '/api/v1/cms/business-areas/x', 200)).toBe(true);
    expect(isPublicContentWrite('POST', '/api/v1/cms/posts', 403)).toBe(false);
    expect(isPublicContentWrite('GET', '/api/v1/cms/posts', 200)).toBe(false);
    expect(isPublicContentWrite('PATCH', '/api/v1/cms/inquiries/x', 200)).toBe(false);
    expect(isPublicContentWrite('POST', '/api/v1/cms/media', 201)).toBe(false);
    expect(isPublicContentWrite('POST', '/api/v1/public/inquiries', 201)).toBe(false);
  });
  it('compares secrets in constant time', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
