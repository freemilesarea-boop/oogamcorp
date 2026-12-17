import type { Metadata } from 'next';
import { isPagePartHidden } from '@oogam/shared';
import { PageBlocks } from '@/components/site/blocks';
import { getBusinessAreas, getPage, seoMetadata } from '@/components/site/data';
import { BusinessGrid, toAreaCards } from '@/components/site/home-sections';
import { counter, LabeledBody } from '@/components/site/labeled-body';
import { safeHref } from '@/components/site/markdown';
import { T } from '@/components/site/text-size';
import { ArrowLink, PageIntro, Unavailable } from '@/components/site/ui';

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
  const c = page?.content;
  const cta = c?.ctaSection;
  const idx = counter();
  // 본문 왼쪽 라벨 (기본 "01 — Business Areas"). 본문이 없거나 라벨을 숨기면 번호를 쓰지 않는다
  const hide = (k: string) => isPagePartHidden(c, k);
  const bodyIndex = !hide('body') && c?.body && !c.bodySection?.hidden ? idx(c.bodySection?.hideIndex) : undefined;
  return (
    <>
      {!hide('intro') && <PageIntro label={page?.content.label || 'Business'} title={page?.content.heading || page?.title || 'Business'} lead={page?.content.lead} layout={page?.content} sizes={page?.content.textSizes} />}
      <PageBlocks pageKey="business" content={page?.content} at="afterIntro" />
      {!hide('body') && <LabeledBody content={c} defaultLabel="Business Areas" index={bodyIndex} noLabelCols="col-span-12 max-w-3xl md:col-span-8 md:col-start-4" />}
      <PageBlocks pageKey="business" content={page?.content} at="afterBody" />
      {!c?.areasSection?.hidden && !hide('list') && (
        <BusinessGrid areas={cards} index={idx(c?.areasSection?.hideIndex)} withLink={false} text={c?.areasSection} defaultLabel={bodyIndex ? 'What We Do' : 'Business Areas'} sizes={c?.textSizes} slot="areasSection" />
      )}
      <PageBlocks pageKey="business" content={page?.content} at="afterList" />
      {!cta?.hidden && !hide('cta') && (
        <section className="border-t border-gray-150 py-20">
          <div className="container-site flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
            <div className="space-y-3">
              <p className="text-2xl font-semibold tracking-tight md:text-3xl"><T s={c?.textSizes} k="ctaSection.heading">{cta?.heading || '프로젝트를 함께 논의해 보세요.'}</T></p>
              {cta?.description && <p className="max-w-2xl whitespace-pre-line text-gray-600"><T s={c?.textSizes} k="ctaSection.description">{cta.description}</T></p>}
            </div>
            <ArrowLink href={(cta?.linkHref && safeHref(cta.linkHref)) || '/contact'}>{cta?.linkLabel || '문의하기'}</ArrowLink>
          </div>
        </section>
      )}
      <PageBlocks pageKey="business" content={page?.content} at="afterCta" />
    </>
  );
}
