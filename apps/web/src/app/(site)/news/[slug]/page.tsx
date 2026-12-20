import type { Metadata } from 'next';
import { isPagePartHidden } from '@oogam/shared';
import { ItemGallerySection, PageBlocks } from '@/components/site/blocks';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { excerptOf, getPost, seoMetadata } from '@/components/site/data';
import { JsonLd } from '@/components/site/json-ld';
import { Markdown } from '@/components/site/markdown';
import { breadcrumbJsonLd, newsArticleJsonLd } from '@/components/site/seo';
import { siteUrl } from '@/lib/server-api';
import { CmsImage, formatDate } from '@/components/site/ui';
import { POST_TYPE_LABELS } from '@/components/site/types';


type Props = { params: Promise<{ slug: string }> };

/** /news/[slug] 는 NEWS → INSIGHT 순으로 조회 (유형별 슬러그 고유) */
async function load(slug: string) {
  const s = decodeURIComponent(slug);
  return (await getPost('NEWS', s)) ?? (await getPost('INSIGHT', s));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = await load((await params).slug);
  if (!post) return { title: '게시물을 찾을 수 없습니다', robots: { index: false } };
  return seoMetadata({
    seo: { title: post.seoTitle ?? null, description: post.seoDescription ?? null },
    fallbackTitle: post.title,
    fallbackDescription: post.excerpt ?? excerptOf(post.body),
    path: `/news/${encodeURIComponent(post.slug)}`,
    image: post.coverImageUrl,
    type: 'article',
    publishedTime: post.publishedAt,
    modifiedTime: post.updatedAt,
  });
}

export default async function NewsDetailPage({ params }: Props) {
  const post = await load((await params).slug);
  if (!post) notFound();
  const path = `/news/${encodeURIComponent(post.slug)}`;
  // 상세 페이지 구성: 기본 구성 요소 숨김 + 사이사이 블록(HTML 포함) — 뉴스 편집 화면에서 설정
  const c = post.content;
  const hide = (k: string) => isPagePartHidden(c, k);
  const at = (slot: string) => <PageBlocks pageKey="newsDetail" content={c} at={slot} />;
  return (
    <article>
      <JsonLd
        data={[
          newsArticleJsonLd({ post, path, base: siteUrl, siteName: 'OOGAM' }),
          breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'News', path: '/news' }, { name: post.title, path }], siteUrl),
        ]}
      />
      {hide('header') ? <div className="pt-24 md:pt-28" aria-hidden /> : (
      <header className="pb-12 pt-32 md:pb-16 md:pt-44">
        <div className="container-site grid grid-cols-12 gap-x-6 gap-y-8">
          <p className="col-span-12 flex gap-4 text-xs uppercase tracking-[0.2em] text-gray-500 md:col-span-8 md:col-start-3">
            <Link href={`/news?type=${post.type}`} className="hover:text-ink">{POST_TYPE_LABELS[post.type]}</Link>
            <time dateTime={post.publishedAt} className="tabular-nums">{formatDate(post.publishedAt)}</time>
          </p>
          <h1 className="col-span-12 animate-fade-up text-[clamp(2.25rem,5vw,4.5rem)] font-semibold leading-[1.05] tracking-[-0.04em] md:col-span-10 md:col-start-3">
            {post.title}
          </h1>
          {post.excerpt && <p className="col-span-12 text-xl leading-relaxed text-gray-600 md:col-span-8 md:col-start-3">{post.excerpt}</p>}
        </div>
      </header>
      )}
      {at('afterHeader')}
      {!hide('cover') && post.coverImageUrl && (
        <div className="container-site">
          <CmsImage src={post.coverImageUrl} alt="" priority sizes="(min-width: 1440px) 1360px, 100vw" className="aspect-[16/9] w-full bg-gray-100 object-cover" />
        </div>
      )}
      {at('afterCover')}
      {!hide('body') && (
      <div className="container-site grid grid-cols-12 gap-x-6 py-16 md:py-24">
        <Markdown source={post.body} className="col-span-12 md:col-span-8 md:col-start-3" />
      </div>
      )}
      {at('afterBody')}
      {!hide('gallery') && <ItemGallerySection images={post.images} title={post.title} />}
      {at('afterGallery')}
      <div className="container-site grid grid-cols-12 border-t border-gray-150 py-10">
        <Link href="/news" className="col-span-12 text-sm font-medium text-gray-500 hover:text-ink md:col-start-3">← 목록으로</Link>
      </div>
    </article>
  );
}
