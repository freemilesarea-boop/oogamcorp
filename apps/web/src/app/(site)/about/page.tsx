import type { Metadata } from 'next';
import { isPagePartHidden } from '@oogam/shared';
import { PageBlocks } from '@/components/site/blocks';
import { getPage, seoMetadata } from '@/components/site/data';
import { counter, LabeledBody } from '@/components/site/labeled-body';
import { T } from '@/components/site/text-size';
import { CmsImage, PageIntro, SectionLabel, Unavailable } from '@/components/site/ui';


export async function generateMetadata(): Promise<Metadata> {
  const page = await getPage('about');
  return seoMetadata({ seo: page?.seo, fallbackTitle: '회사 소개', fallbackDescription: page?.content.body?.slice(0, 150), path: '/about' });
}

export default async function AboutPage() {
  const page = await getPage('about');
  if (!page) {
    return (
      <>
        <PageIntro label="About" title="About OOGAM" />
        <div className="container-site py-16"><Unavailable /></div>
      </>
    );
  }
  const values = (page.content.values ?? []).filter((v) => v.title);
  const c = page.content;
  const idx = counter();
  const hide = (k: string) => isPagePartHidden(c, k);
  const bodyIndex = !hide('body') && c.body && !c.bodySection?.hidden ? idx(c.bodySection?.hideIndex) : undefined;
  const vs = c.valuesSection;
  return (
    <>
      {!hide('intro') && (
        <>
          <PageIntro label={page.content.label || 'About'} title={page.content.heading || page.title} lead={page.content.lead} layout={page.content} sizes={c.textSizes} />
          {page.content.imageUrl && (
            <div className="container-site pt-12">
              <CmsImage src={page.content.imageUrl} alt="" sizes="(min-width: 1440px) 1360px, 100vw" className="aspect-[16/9] w-full bg-gray-100 object-cover" />
            </div>
          )}
        </>
      )}
      <PageBlocks pageKey="about" content={page.content} at="afterIntro" />
      {!hide('body') && <LabeledBody content={page.content} defaultLabel="Who we are" index={bodyIndex} className="py-20 md:py-32" noLabelCols="col-span-12 max-w-3xl md:col-span-8 md:col-start-4" />}
      <PageBlocks pageKey="about" content={page.content} at="afterBody" />
      {values.length > 0 && !vs?.hidden && !hide('values') && (
        <section className="border-t border-gray-150 py-20 md:py-32">
          <div className="container-site">
            <SectionLabel index={idx(vs?.hideIndex)} className={vs?.heading || vs?.description ? 'mb-6' : 'mb-14'}><T s={c.textSizes} k="valuesSection.label">{vs?.label || 'Values'}</T></SectionLabel>
            {vs?.heading && <h2 className="mb-6 text-[clamp(1.75rem,3.5vw,3rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={c.textSizes} k="valuesSection.heading">{vs.heading}</T></h2>}
            {vs?.description && <p className="mb-14 max-w-2xl whitespace-pre-line text-lg leading-relaxed text-gray-600"><T s={c.textSizes} k="valuesSection.description">{vs.description}</T></p>}
            <ol className="grid grid-cols-1 gap-px bg-gray-200 md:grid-cols-2 lg:grid-cols-3">
              {values.map((v, i) => (
                <li key={i} className="bg-paper p-8 md:p-10">
                  <span className="text-sm tabular-nums text-gray-500">{String(i + 1).padStart(2, '0')}</span>
                  <h2 className="mt-10 text-2xl font-semibold tracking-tight md:text-3xl">{v.title}</h2>
                  {v.body && <p className="mt-4 whitespace-pre-line leading-relaxed text-gray-600">{v.body}</p>}
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
      <PageBlocks pageKey="about" content={page.content} at="afterValues" />
    </>
  );
}
