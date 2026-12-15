import type { Metadata } from 'next';
import { PageBlocks } from '@/components/site/blocks';
import { getBusinessAreas, getPage, seoMetadata } from '@/components/site/data';
import { BusinessGrid, toAreaCards } from '@/components/site/home-sections';
import { Markdown } from '@/components/site/markdown';
import { ArrowLink, bodyCols, PageIntro, Unavailable } from '@/components/site/ui';

export async function generateMetadata(): Promise<Metadata> {
  const page = await getPage('business');
  return seoMetadata({
    seo: page?.seo,
    fallbackTitle: '사업 영역',
    fallbackDescription: page?.content.body?.slice(0, 150) ?? 'AI Education · AI Music Media · AI Technology',
    path: '/business',
  });
}

export default async function BusinessPage() {
  const [page, areas] = await Promise.all([getPage('business'), getBusinessAreas()]);
  const cards = areas?.length ? areas : toAreaCards(page?.content.areas);
  if (!page && !cards.length) {
    return (
      <>
        <PageIntro label="Business" title="Business" />
        <div className="container-site py-16"><Unavailable /></div>
      </>
    );
  }
  return (
    <>
      <PageIntro label={page?.content.label || 'Business'} title={page?.content.heading || page?.title || 'Business'} lead={page?.content.lead} layout={page?.content} />
      <PageBlocks pageKey="business" content={page?.content} at="afterIntro" />
      {page?.content.body && (
        <section className="py-20 md:py-28">
          <div className="container-site grid grid-cols-12 gap-x-6">
            <Markdown source={page.content.body} size="lg" align={page.content.bodyAlign} className={bodyCols(page.content.bodyLayout, 'col-span-12 max-w-3xl md:col-span-8 md:col-start-4')} />
          </div>
        </section>
      )}
      <PageBlocks pageKey="business" content={page?.content} at="afterBody" />
      <BusinessGrid areas={cards} index="01" withLink={false} />
      <PageBlocks pageKey="business" content={page?.content} at="afterList" />
      <section className="border-t border-gray-150 py-20">
        <div className="container-site flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
          <p className="text-2xl font-semibold tracking-tight md:text-3xl">프로젝트를 함께 논의해 보세요.</p>
          <ArrowLink href="/contact">문의하기</ArrowLink>
        </div>
      </section>
      <PageBlocks pageKey="business" content={page?.content} at="afterCta" />
    </>
  );
}
