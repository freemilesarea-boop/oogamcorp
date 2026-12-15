import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ItemGallerySection } from '@/components/site/blocks';
import { excerptOf, getPortfolio, seoMetadata } from '@/components/site/data';
import { JsonLd } from '@/components/site/json-ld';
import { Markdown } from '@/components/site/markdown';
import { breadcrumbJsonLd } from '@/components/site/seo';
import { CmsImage, SectionLabel } from '@/components/site/ui';
import { siteUrl } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };

/** 공개 포트폴리오 목록(게시 항목만)에서 찾는다 — 미게시·삭제 항목은 404 */
async function load(slug: string) {
  const items = await getPortfolio();
  return items?.find((p) => p.slug === decodeURIComponent(slug)) ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const item = await load((await params).slug);
  if (!item) return { title: '프로젝트를 찾을 수 없습니다', robots: { index: false } };
  return seoMetadata({
    seo: { title: null, description: null },
    fallbackTitle: item.title,
    fallbackDescription: item.summary ?? excerptOf(item.body),
    path: `/portfolio/${encodeURIComponent(item.slug)}`,
    image: item.imageUrl,
  });
}

export default async function PortfolioDetailPage({ params }: Props) {
  const item = await load((await params).slug);
  if (!item) notFound();
  const path = `/portfolio/${encodeURIComponent(item.slug)}`;
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Portfolio', path: '/portfolio' }, { name: item.title, path }], siteUrl)} />
      <section className="border-b border-gray-150 pb-14 pt-32 md:pb-20 md:pt-44">
        <div className="container-site grid grid-cols-12 gap-x-6 gap-y-8">
          <nav aria-label="경로" className="col-span-12 text-xs text-gray-500">
            <Link href="/portfolio" className="hover:text-ink">Portfolio</Link>
            <span aria-hidden className="mx-2">/</span>
            <span aria-current="page">{item.title}</span>
          </nav>
          <h1 className="col-span-12 animate-fade-up text-[clamp(2.5rem,7vw,6rem)] font-semibold leading-[0.95] tracking-[-0.05em] lg:col-span-10">{item.title}</h1>
          {item.summary && <p className="col-span-12 text-xl leading-relaxed text-gray-600 md:col-span-8 md:text-2xl">{item.summary}</p>}
          <dl className="col-span-12 flex flex-wrap gap-x-10 gap-y-3 text-sm">
            {item.client && <div><dt className="text-gray-500">Client</dt><dd className="mt-1">{item.client}</dd></div>}
            {item.year && <div><dt className="text-gray-500">Year</dt><dd className="mt-1 tabular-nums">{item.year}</dd></div>}
            {item.brand && (
              <div><dt className="text-gray-500">Brand</dt><dd className="mt-1"><Link href={`/brands/${encodeURIComponent(item.brand.slug)}`} className="underline underline-offset-4 hover:text-gray-500">{item.brand.name}</Link></dd></div>
            )}
          </dl>
        </div>
      </section>
      {item.imageUrl && (
        <div className="container-site pt-12">
          <CmsImage src={item.imageUrl} alt={`${item.title} 대표 이미지`} priority sizes="(min-width: 1440px) 1360px, 100vw" className="aspect-[16/9] w-full bg-gray-100 object-cover" />
        </div>
      )}
      {item.body && (
        <section className="py-20 md:py-28">
          <div className="container-site grid grid-cols-12 gap-x-6">
            <div className="col-span-12 mb-10 md:col-span-3 md:mb-0"><SectionLabel>Overview</SectionLabel></div>
            <Markdown source={item.body} size="lg" className="col-span-12 max-w-3xl md:col-span-8" />
          </div>
        </section>
      )}
      <ItemGallerySection images={item.images} title={item.title} />
      {item.tags.length > 0 && (
        <div className="container-site pb-4">
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] uppercase tracking-[0.14em] text-gray-500">{item.tags.map((t) => <span key={t}>#{t}</span>)}</p>
        </div>
      )}
      <div className="container-site pb-24 pt-8">
        <Link href="/portfolio" className="text-sm font-medium text-gray-500 hover:text-ink">← 모든 프로젝트</Link>
      </div>
    </>
  );
}
