import type { Metadata } from 'next';
import { isPagePartHidden } from '@oogam/shared';
import { PageBlocks } from '@/components/site/blocks';
import { careerListHtml } from '@/components/site/html-slots';
import Link from 'next/link';
import { getPage, getPosts, seoMetadata } from '@/components/site/data';
import { counter, LabeledBody } from '@/components/site/labeled-body';
import { T } from '@/components/site/text-size';
import { CareerMetaList, EmptyBlock, isClosed, PageIntro, postHref, SectionLabel, Unavailable } from '@/components/site/ui';


export async function generateMetadata(): Promise<Metadata> {
  const page = await getPage('careers');
  return seoMetadata({ seo: page?.seo, fallbackTitle: '채용', fallbackDescription: 'OOGAM과 함께할 동료를 찾습니다.', path: '/careers' });
}

export default async function CareersPage() {
  const [page, jobs] = await Promise.all([getPage('careers'), getPosts('CAREER', 1, 50)]);
  const c = page?.content;
  const idx = counter();
  // 채용 본문은 기본 라벨 없음 — CMS '본문 왼쪽 라벨'을 적으면 번호와 함께 표시
  const bodyIndex = !isPagePartHidden(c, 'body') && c?.body && c.bodySection?.label && !c.bodySection.hidden ? idx(c.bodySection.hideIndex) : undefined;
  const list = c?.listSection;
  const hide = (k: string) => isPagePartHidden(c, k);
  // HTML 블록 안 <!--oogam:career-list--> 자리에 게시된 공고 목록을 같은 모양으로 채운다 (공고를 못 불러오면 적어 둔 예시 그대로)
  const slots = jobs ? { 'career-list': careerListHtml(jobs.items, { emptyTitle: c?.emptyTitle }) } : undefined;
  return (
    <>
      {!hide('intro') && <PageIntro label={page?.content.label || 'Careers'} title={page?.content.heading || 'Careers'} lead={page?.content.lead} layout={page?.content} sizes={c?.textSizes} />}
      <PageBlocks pageKey="careers" content={page?.content} at="afterIntro" slots={slots} />
      {!hide('body') && <LabeledBody content={page?.content} index={bodyIndex} className="py-16 md:py-24" noLabelCols="col-span-12 max-w-3xl md:col-span-8 md:col-start-4" />}
      <PageBlocks pageKey="careers" content={page?.content} at="afterBody" slots={slots} />
      {!hide('list') && (
        <section className="border-t border-gray-150 py-16 md:py-24">
          <div className="container-site">
            <SectionLabel index={idx(list?.hideIndex)} className={list?.heading || list?.description ? 'mb-6' : 'mb-10'}><T s={c?.textSizes} k="listSection.label">{list?.label || 'Open Positions'}</T></SectionLabel>
            {list?.heading && <h2 className="mb-6 text-[clamp(1.75rem,3.5vw,3rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={c?.textSizes} k="listSection.heading">{list.heading}</T></h2>}
            {list?.description && <p className="mb-10 max-w-2xl whitespace-pre-line text-lg leading-relaxed text-gray-600"><T s={c?.textSizes} k="listSection.description">{list.description}</T></p>}
            {jobs === null ? (
              <Unavailable />
            ) : jobs.items.length === 0 ? (
              <EmptyBlock title={page?.content.emptyTitle || '현재 진행 중인 채용이 없습니다.'} body={page?.content.emptyBody || '새로운 포지션이 열리면 이곳에 안내합니다. 자유 지원은 문의 페이지를 이용해 주세요.'} />
            ) : (
              <ul className="border-b border-gray-200">
                {jobs.items.map((job) => {
                  const closed = isClosed(job.metadata ?? {});
                  return (
                    <li key={job.id}>
                      <Link href={postHref(job)} className="group grid grid-cols-12 items-center gap-x-6 gap-y-3 border-t border-gray-200 py-8 transition-colors hover:bg-gray-50">
                        <div className="col-span-12 md:col-span-7">
                          <h2 className="text-2xl font-medium tracking-tight transition-transform duration-300 group-hover:translate-x-1 md:text-3xl">{job.title}</h2>
                          {job.excerpt && <p className="mt-2 line-clamp-1 text-sm text-gray-500">{job.excerpt}</p>}
                        </div>
                        <CareerMetaList meta={job.metadata ?? {}} className="col-span-10 md:col-span-4" />
                        <span className="col-span-2 text-right text-xs md:col-span-1">
                          {closed ? <span className="text-gray-500">마감</span> : <span aria-hidden>→</span>}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}
      <PageBlocks pageKey="careers" content={page?.content} at="afterList" slots={slots} />
    </>
  );
}
