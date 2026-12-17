import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Block } from './blocks';
import { homeOrder } from './blocks-model';
import { safeHref } from './markdown';
import { T, type TextSizes } from './text-size';
import type { Area, HomeContent, HomeSectionKey, PublicBrand, PublicPortfolioItem, PublicPost, SectionText } from './types';
import { HomeBrands, HomeBusiness, HomeCta, HomeFeatured, HomeHero, HomeIntro, HomeNews } from './home-pro';
import { ArrowLink, BrandCard, CmsImage, EmptyBlock, PortfolioCard, PostRow, SectionLabel } from './ui';

function linkOr(href: string | undefined, fallback: string) {
  return (href && safeHref(href)) || fallback;
}

/** 섹션 설명글 (CMS SectionText.description) */
function SectionDescription({ text, className, sizes, slot }: { text?: string; className?: string; sizes?: TextSizes; slot: string }) {
  if (!text) return null;
  return <p className={cn('max-w-2xl whitespace-pre-line text-lg leading-relaxed text-gray-600', className)}><T s={sizes} k={slot}>{text}</T></p>;
}

/** 전체 보기 링크 — 숨김 설정·주소 변경 반영 */
function sectionLink(text: SectionText | undefined, fallbackHref: string, fallbackLabel: string) {
  if (text?.hideLink) return null;
  return { href: linkOr(text?.linkHref, fallbackHref), label: text?.linkLabel || fallbackLabel };
}

/** Hero — 카피는 CMS(home.hero)에서. 게시본이 없으면 워드마크만 표시 */
export function Hero({ hero, name, sizes }: { hero: HomeContent['hero'] | undefined; name: string; sizes?: TextSizes }) {
  const lines = hero?.lines?.filter(Boolean) ?? [];
  const Wordmark = hero?.title ? 'p' : 'h1';
  return (
    <section aria-label="소개" className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-ink text-white">
      {hero?.imageUrl && safeHref(hero.imageUrl) && (
        <div aria-hidden className="absolute inset-0 -z-20">
          <CmsImage src={hero.imageUrl} alt="" decorative fill priority sizes="100vw" className="object-cover opacity-35 grayscale" />
          <div className="absolute inset-0 bg-gradient-to-b from-ink/40 via-ink/30 to-ink" />
        </div>
      )}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-[0.07] [background-image:linear-gradient(to_right,#fff_1px,transparent_1px)] [background-size:calc(100%/12)_100%]" />
      <div className="container-site flex flex-1 flex-col justify-center pb-10 pt-32 md:pt-40">
        <div className="grid grid-cols-12 gap-x-6">
          {hero?.title && (
            <h1 className="col-span-12 animate-fade-up text-[clamp(3rem,9.5vw,9.75rem)] font-semibold leading-[0.92] tracking-[-0.055em] lg:col-span-11">
              <T s={sizes} k="hero.title">{hero.title}</T>
            </h1>
          )}
          {lines.length > 0 && (
            <ul className="col-span-12 mt-10 flex animate-fade-up flex-wrap gap-x-6 gap-y-2 text-xl font-medium tracking-[-0.02em] text-white/55 md:mt-14 md:text-3xl" style={{ animationDelay: '150ms' }}>
              {lines.map((l, i) => (
                <li key={i} className="flex items-center gap-6">
                  {i > 0 && <span aria-hidden className="hidden h-px w-8 bg-white/25 md:block" />}
                  <T s={sizes} k="hero.lines">{l}</T>
                </li>
              ))}
            </ul>
          )}
          {hero?.ctaLabel && (
            <div className="col-span-12 mt-12 animate-fade-up md:mt-16" style={{ animationDelay: '300ms' }}>
              <Link
                href={linkOr(hero.ctaHref, '/contact')}
                className="group inline-flex h-12 items-center gap-3 rounded-full bg-white px-7 text-sm font-semibold text-ink transition-colors hover:bg-gray-200"
              >
                {hero.ctaLabel}
                <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span>
              </Link>
            </div>
          )}
        </div>
      </div>
      <div className="container-site overflow-hidden">
        {/* 게시된 헤드라인이 없으면 워드마크가 페이지의 h1 (제목 구조 유지) */}
        <Wordmark
          aria-hidden={hero?.title ? true : undefined}
          className="animate-fade-up select-none whitespace-nowrap text-[clamp(5rem,24vw,24rem)] font-bold leading-[0.78] tracking-[-0.07em] text-white"
          style={{ animationDelay: '220ms' }}
        >
          <T s={sizes} k="hero.eyebrow">{hero?.eyebrow || name}</T>
        </Wordmark>
      </div>
      <div className="h-6 md:h-10" />
    </section>
  );
}

export function Intro({ intro, index = '01', sizes }: { intro: HomeContent['intro']; index?: string; sizes?: TextSizes }) {
  if (!intro?.heading && !intro?.body) return null;
  return (
    <section className="py-24 md:py-40">
      <div className="container-site grid grid-cols-12 gap-x-6 gap-y-10">
        <div className="col-span-12 md:col-span-3"><SectionLabel index={intro.hideIndex ? undefined : index}><T s={sizes} k="intro.label">{intro.label || 'Company'}</T></SectionLabel></div>
        <div className="col-span-12 md:col-span-9">
          {intro.heading && <h2 className="text-[clamp(2rem,4.6vw,4.25rem)] font-semibold leading-[1.08] tracking-[-0.04em]"><T s={sizes} k="intro.heading">{intro.heading}</T></h2>}
          {intro.body && <p className="mt-10 max-w-2xl whitespace-pre-line text-lg leading-relaxed text-gray-600 md:text-xl"><T s={sizes} k="intro.body">{intro.body}</T></p>}
          <ArrowLink href={linkOr(intro.linkHref, '/about')} className="mt-12">{intro.linkLabel || '회사 소개'}</ArrowLink>
          {intro.imageUrl && safeHref(intro.imageUrl) && (
            <CmsImage src={intro.imageUrl} alt="" sizes="(min-width: 768px) 75vw, 100vw" className="mt-16 aspect-[16/9] w-full bg-gray-100 object-cover" />
          )}
        </div>
      </div>
    </section>
  );
}

/** 사업 영역 카드 데이터 — CMS business_areas 또는 (구) 페이지 content.areas */
export interface AreaCard {
  slug?: string | null;
  key?: string;
  title?: string;
  subtitle?: string | null;
  summary?: string | null;
  body?: string | null;
  /** 카드 상단 이미지 (CMS 사업 영역 '대표 이미지') */
  imageUrl?: string | null;
  /** 추가 이미지 — 대표 이미지가 없으면 첫 장을 카드에 사용 */
  images?: { url?: string | null }[] | null;
  /** 홈 카드 요점 */
  highlights?: string[];
  /** 홈 카드 아래 브랜드 칩 */
  tags?: string[];
}

function cardImage(a: AreaCard): string | null {
  const url = a.imageUrl || a.images?.find((i) => i?.url)?.url || null;
  return url && safeHref(url) ? url : null;
}

/** 구형 content.areas(key/title/body) → 카드 */
export function toAreaCards(areas: Area[] | undefined): AreaCard[] {
  return (areas ?? []).map((a) => ({ key: a.key, title: a.title, summary: a.body }));
}

export function BusinessGrid({
  areas, index = '02', withLink = true, text, defaultLabel = 'Business Areas', sizes, slot = 'businessSection',
}: {
  areas: AreaCard[] | undefined; index?: string; withLink?: boolean; text?: SectionText; defaultLabel?: string;
  sizes?: TextSizes;
  /** 글씨 크기 위치 접두어 (홈 businessSection, 사업 영역 areasSection, 회사 소개 valuesSection) */
  slot?: string;
}) {
  const list = (areas ?? []).filter((a) => a.title);
  if (!list.length) return null;
  const link = withLink ? sectionLink(text, '/business', '사업 영역 전체') : null;
  return (
    <section className="border-t border-gray-150 py-24 md:py-36">
      <div className="container-site">
        <div className="mb-14 flex items-end justify-between gap-6 md:mb-20">
          <div className="space-y-6">
            <SectionLabel index={text?.hideIndex ? undefined : index}><T s={sizes} k={`${slot}.label`}>{text?.label || defaultLabel}</T></SectionLabel>
            {text?.heading
              ? <h2 className="text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={sizes} k={`${slot}.heading`}>{text.heading}</T></h2>
              : <h2 className="sr-only">사업 영역</h2>}
            <SectionDescription text={text?.description} sizes={sizes} slot={`${slot}.description`} />
          </div>
          {link && <ArrowLink href={link.href} className="hidden md:inline-flex">{link.label}</ArrowLink>}
        </div>
        <ol className="grid grid-cols-1 gap-px bg-gray-200 md:grid-cols-3">
          {list.map((a, i) => {
            const img = cardImage(a);
            const inner = (
              <>
                <span className="flex items-center justify-between text-sm tabular-nums text-gray-500">
                  {String(i + 1).padStart(2, '0')}
                  {a.slug && <span aria-hidden className="text-lg text-ink transition-transform duration-300 group-hover:translate-x-1">→</span>}
                </span>
                {img && (
                  <div className="relative mt-6 aspect-[4/3] w-full overflow-hidden bg-gray-100">
                    <CmsImage src={img} alt={a.title ?? ''} fill sizes="(min-width: 768px) 33vw, 100vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
                  </div>
                )}
                <div className={img ? 'mt-8' : undefined}>
                  {a.subtitle && <p className="mb-3 text-sm font-medium text-gray-500">{a.subtitle}</p>}
                  <h3 className="text-3xl font-semibold leading-[1.15] tracking-[-0.035em] md:text-4xl"><T s={sizes} k={`${slot}.cardTitle`}>{a.title}</T></h3>
                  {(a.summary ?? a.body) && <p className="mt-4 max-w-xs whitespace-pre-line text-[15px] leading-relaxed text-gray-600"><T s={sizes} k={`${slot}.cardBody`}>{a.summary ?? a.body}</T></p>}
                </div>
              </>
            );
            const cls = 'group flex min-h-[18rem] flex-col justify-between bg-paper p-8 transition-colors duration-500 hover:bg-gray-50 md:min-h-[24rem] md:p-10';
            return (
              <li key={a.slug ?? a.key ?? i} className="flex">
                {a.slug ? (
                  <Link href={`/business/${encodeURIComponent(a.slug)}`} className={cn(cls, 'w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink')} aria-label={`${a.title} 자세히 보기`}>
                    {inner}
                  </Link>
                ) : (
                  <div className={cn(cls, 'w-full')}>{inner}</div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export function BrandsSection({ brands, index = '03', text, sizes }: { brands: PublicBrand[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/brands', '브랜드 전체');
  return (
    <section className="border-t border-gray-150 py-24 md:py-36">
      <div className="container-site">
        <div className="mb-14 grid grid-cols-12 items-end gap-x-6 gap-y-6 md:mb-20">
          <div className="col-span-12 md:col-span-3"><SectionLabel index={text?.hideIndex ? undefined : index}><T s={sizes} k="brandsSection.label">{text?.label || 'Brands'}</T></SectionLabel></div>
          <div className="col-span-12 space-y-6 md:col-span-6">
            <h2 className="text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={sizes} k="brandsSection.heading">{text?.heading || 'OOGAM과 함께하는 브랜드'}</T></h2>
            <SectionDescription text={text?.description} sizes={sizes} slot="brandsSection.description" />
          </div>
          {brands.length > 0 && link && <div className="col-span-12 md:col-span-3 md:text-right"><ArrowLink href={link.href}>{link.label}</ArrowLink></div>}
        </div>
        {brands.length > 0 ? (
          <div className="grid grid-cols-1 border-l border-t border-gray-200 sm:grid-cols-2 lg:grid-cols-3">
            {brands.slice(0, 6).map((b, i) => <BrandCard key={b.id} brand={b} index={i} />)}
          </div>
        ) : (
          <EmptyBlock title={text?.emptyTitle || '소개할 브랜드를 준비하고 있습니다.'} body={text?.emptyBody || '공개 준비가 완료된 브랜드부터 이곳에 소개됩니다.'} />
        )}
      </div>
    </section>
  );
}

export function FeaturedSection({ items, index = '04', text, sizes }: { items: PublicPortfolioItem[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/portfolio', '포트폴리오 전체');
  return (
    <section className="border-t border-gray-150 py-24 md:py-36">
      <div className="container-site">
        <div className="mb-14 flex items-end justify-between gap-6 md:mb-20">
          <div className="space-y-6">
            <SectionLabel index={text?.hideIndex ? undefined : index}><T s={sizes} k="featuredSection.label">{text?.label || 'Featured Projects'}</T></SectionLabel>
            <h2 className="text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={sizes} k="featuredSection.heading">{text?.heading || 'Selected Work'}</T></h2>
            <SectionDescription text={text?.description} sizes={sizes} slot="featuredSection.description" />
          </div>
          {items.length > 0 && link && <ArrowLink href={link.href} className="hidden md:inline-flex">{link.label}</ArrowLink>}
        </div>
        {items.length > 0 ? (
          <div className="grid grid-cols-1 gap-x-6 gap-y-16 md:grid-cols-2">
            {items.map((p, i) => (
              <div key={p.id} className={i % 2 === 1 ? 'md:mt-24' : undefined}><PortfolioCard item={p} /></div>
            ))}
          </div>
        ) : (
          <EmptyBlock title={text?.emptyTitle || '공개된 프로젝트가 아직 없습니다.'} body={text?.emptyBody || '진행한 프로젝트를 정리해 곧 소개하겠습니다.'} />
        )}
      </div>
    </section>
  );
}

export function NewsSection({ posts, index = '05', text, sizes }: { posts: PublicPost[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/news', '전체 보기');
  return (
    <section className="border-t border-gray-150 py-24 md:py-36">
      <div className="container-site grid grid-cols-12 gap-x-6 gap-y-10">
        <div className="col-span-12 space-y-6 md:col-span-4">
          <SectionLabel index={text?.hideIndex ? undefined : index}><T s={sizes} k="newsSection.label">{text?.label || 'News & Insights'}</T></SectionLabel>
          <h2 className="text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.1] tracking-[-0.04em]"><T s={sizes} k="newsSection.heading">{text?.heading || 'Latest'}</T></h2>
          <SectionDescription text={text?.description} className="text-base md:text-lg" sizes={sizes} slot="newsSection.description" />
          {posts.length > 0 && link && <ArrowLink href={link.href}>{link.label}</ArrowLink>}
        </div>
        <div className="col-span-12 md:col-span-8">
          {posts.length > 0 ? (
            <ul className="border-b border-gray-200">{posts.map((p) => <PostRow key={p.id} post={p} />)}</ul>
          ) : (
            <EmptyBlock title={text?.emptyTitle || '새 소식을 준비하고 있습니다.'} body={text?.emptyBody || 'OOGAM의 소식과 인사이트가 이곳에 게시됩니다.'} />
          )}
        </div>
      </div>
    </section>
  );
}

export function CtaSection({ cta, index = '06', sizes }: { cta: HomeContent['cta']; index?: string; sizes?: TextSizes }) {
  return (
    <section className="px-3 pb-3 md:px-5 md:pb-5">
      <div className="rounded-[1.25rem] bg-ink text-white md:rounded-[2rem]">
        <div className="container-site grid grid-cols-12 gap-x-6 gap-y-12 py-24 md:py-36">
          <div className="col-span-12"><SectionLabel index={cta?.hideIndex ? undefined : index} invert><T s={sizes} k="cta.label">{cta?.label || 'Partnership'}</T></SectionLabel></div>
          <h2 className="col-span-12 text-[clamp(2.25rem,6vw,6rem)] font-semibold leading-[1.02] tracking-[-0.045em] lg:col-span-10">
            <T s={sizes} k="cta.heading">{cta?.heading || '함께 만들 프로젝트를 이야기해 주세요.'}</T>
          </h2>
          <div className="col-span-12">
            <Link
              href={linkOr(cta?.href, '/contact')}
              className="group inline-flex h-14 items-center gap-4 rounded-full bg-white px-8 text-base font-semibold text-ink transition-colors hover:bg-gray-200"
            >
              {cta?.buttonLabel || cta?.label || '문의하기'}
              <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export { DEFAULT_HOME_ORDER } from './blocks-model';

/** CMS 섹션 설정(순서·표시) 적용. 설정이 없거나 누락된 섹션은 기본 순서로 표시 (블록 제외) */
export function orderedSections(sections: HomeContent['sections']): HomeSectionKey[] {
  return homeOrder(sections, []).flatMap((x) => (x.kind === 'section' ? [x.key] : []));
}

/** 홈 전체 — 섹션 순서·표시와 섹션 번호(01, 02…)를 CMS 설정대로 렌더링 */
export function HomeSections({
  content, name, businessAreas, brands, featured, news,
}: {
  content: HomeContent | undefined;
  name: string;
  businessAreas: AreaCard[];
  brands: PublicBrand[];
  featured: PublicPortfolioItem[];
  news: PublicPost[];
}) {
  const sz = content?.textSizes;
  let n = 0;
  // 번호를 숨긴 섹션은 번호를 쓰지 않아 다음 섹션 번호가 이어진다
  const idx = (hide?: boolean) => (hide ? undefined : String(++n).padStart(2, '0'));
  return (
    <>
      {homeOrder(content?.sections, content?.blocks).map((item) => {
        // 페이지 빌더 블록: 기본 섹션 사이 원하는 위치에 표시
        if (item.kind === 'block') return <Block key={`block-${item.block.id}`} block={item.block} />;
        const key = item.key;
        switch (key) {
          case 'hero': return <HomeHero key={key} hero={content?.hero} name={name} brands={brands} sizes={sz} />;
          case 'intro': return content?.intro?.heading || content?.intro?.body ? <HomeIntro key={key} intro={content.intro} index={idx(content.intro.hideIndex)} sizes={sz} /> : null;
          case 'business': return businessAreas.length ? <HomeBusiness key={key} areas={businessAreas} index={idx(content?.businessSection?.hideIndex)} text={content?.businessSection} sizes={sz} /> : null;
          case 'brands': return <HomeBrands key={key} brands={brands} index={idx(content?.brandsSection?.hideIndex)} text={content?.brandsSection} sizes={sz} />;
          case 'featured': return <HomeFeatured key={key} items={featured} index={idx(content?.featuredSection?.hideIndex)} text={content?.featuredSection} sizes={sz} />;
          case 'news': return <HomeNews key={key} posts={news} index={idx(content?.newsSection?.hideIndex)} text={content?.newsSection} sizes={sz} />;
          case 'cta': return <HomeCta key={key} cta={content?.cta} index={idx(content?.cta?.hideIndex)} sizes={sz} />;
          default: return null;
        }
      })}
    </>
  );
}
