import { ArrowRight, ArrowUpRight, BookOpen, Cpu, Radio, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { HeroShowcase } from './home-showcase';
import { safeHref } from './markdown';
import { T, type TextSizes } from './text-size';
import type { HomeContent, PublicBrand, PublicPortfolioItem, PublicPost, SectionText } from './types';
import { POST_TYPE_LABELS } from './types';
import { CmsImage, formatDate, postHref } from './ui';

/**
 * 홈 (오트 톤 리디자인) — 따뜻한 베이지 배경 + 다크 브라운 띠 + 주황 포인트.
 * 문구는 모두 CMS(홈 페이지)에서, 브랜드·프로젝트·소식은 각 관리 메뉴에서 가져온다.
 */

function linkOr(href: string | undefined, fallback: string) {
  return (href && safeHref(href)) || fallback;
}

/** 섹션 라벨 — "01 —— 브랜드 스토리" */
export function HomeLabel({ index, children, invert }: { index?: string; children: React.ReactNode; invert?: boolean }) {
  return (
    <p className="flex items-center gap-4 text-[13px] font-semibold">
      {index && <span className="tabular-nums text-accent">{index}</span>}
      {index && <span aria-hidden className={cn('h-px w-7', invert ? 'bg-white/30' : 'bg-warm-500/50')} />}
      <span className={invert ? 'text-white/55' : 'text-warm-500'}>{children}</span>
    </p>
  );
}

/** 알약 모양 링크 (→) */
export function PillLink({ href, children, invert, solid, className }: { href: string; children: React.ReactNode; invert?: boolean; solid?: boolean; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        'group inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors',
        solid ? 'bg-accent text-umber hover:bg-[#ff6a40]' : invert ? 'border border-white/25 text-white hover:bg-white hover:text-umber' : 'border border-warm-line text-umber hover:bg-umber hover:text-white',
        className,
      )}
    >
      {children}
      <ArrowRight aria-hidden className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
    </Link>
  );
}

function sectionLink(text: SectionText | undefined, fallbackHref: string, fallbackLabel: string) {
  if (text?.hideLink) return null;
  return { href: linkOr(text?.linkHref, fallbackHref), label: text?.linkLabel || fallbackLabel };
}

/** 섹션 머리말: 라벨 · 큰 제목 · 설명 · 전체 보기 */
function SectionHead({
  index, text, slot, defaults, link, invert, sizes,
}: {
  index?: string; text?: SectionText; slot: string; defaults: { label: string; heading: string; description?: string };
  link?: { href: string; label: string } | null; invert?: boolean; sizes?: TextSizes;
}) {
  const description = text?.description ?? defaults.description;
  return (
    <div className="mb-12 flex flex-col gap-8 md:mb-16 md:flex-row md:items-end md:justify-between">
      <div>
        <HomeLabel index={text?.hideIndex ? undefined : index} invert={invert}><T s={sizes} k={`${slot}.label`}>{text?.label || defaults.label}</T></HomeLabel>
        <h2 className={cn('mt-5 text-[clamp(2.5rem,5.2vw,4.25rem)] font-extrabold leading-[1.02] tracking-[-0.055em]', invert ? 'text-white' : 'text-umber')}>
          <T s={sizes} k={`${slot}.heading`}>{text?.heading || defaults.heading}</T>
        </h2>
        {description && (
          <p className={cn('mt-5 max-w-xl whitespace-pre-line text-base leading-relaxed md:text-lg', invert ? 'text-white/55' : 'text-warm-500')}>
            <T s={sizes} k={`${slot}.description`}>{description}</T>
          </p>
        )}
      </div>
      {link && <PillLink href={link.href} invert={invert}>{link.label}</PillLink>}
    </div>
  );
}

// ─────────────── Hero ───────────────

export function HomeHero({ hero, name, brands, sizes }: { hero: HomeContent['hero'] | undefined; name: string; brands: PublicBrand[]; sizes?: TextSizes }) {
  const lines = hero?.lines?.filter(Boolean) ?? [];
  const Wordmark = hero?.title ? 'p' : 'h1';
  const showcase = !hero?.hideShowcase && brands.length > 0;
  return (
    <section aria-label="소개" className="relative isolate overflow-hidden bg-umber text-white">
      {hero?.imageUrl && safeHref(hero.imageUrl) && (
        <div aria-hidden className="absolute inset-0 -z-20">
          <CmsImage src={hero.imageUrl} alt="" decorative fill priority sizes="100vw" className="object-cover opacity-30" />
          <div className="absolute inset-0 bg-gradient-to-r from-umber via-umber/85 to-umber/40" />
        </div>
      )}
      <div aria-hidden className="pointer-events-none absolute -right-40 top-1/3 -z-10 size-[42rem] rounded-full bg-accent/10 blur-[140px]" />
      <div className={cn('container-site grid min-h-[min(100svh,900px)] items-center gap-14 pb-20 pt-32 md:pt-36', showcase && 'lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] lg:gap-12')}>
        <div className="flex flex-col items-start gap-6">
          {lines.length > 0 && (
            <ul className="flex animate-fade-up flex-wrap items-center gap-x-4 gap-y-2 text-[15px] font-semibold text-accent">
              {lines.map((l, i) => (
                <li key={i} className="flex items-center gap-4">
                  {i > 0 && <span aria-hidden className="size-1 rounded-full bg-accent/60" />}
                  <T s={sizes} k="hero.lines">{l}</T>
                </li>
              ))}
            </ul>
          )}
          <Wordmark
            aria-hidden={hero?.title ? true : undefined}
            className="-ml-1 animate-fade-up select-none text-[clamp(4.25rem,11vw,6.75rem)] font-extrabold leading-[0.8] tracking-[-0.065em]"
            style={{ animationDelay: '80ms' }}
          >
            <T s={sizes} k="hero.eyebrow">{hero?.eyebrow || name}</T><span className="text-accent">.</span>
          </Wordmark>
          {hero?.title && (
            <h1 className="animate-fade-up text-[clamp(2.25rem,5vw,3.4rem)] font-extrabold leading-[1.15] tracking-[-0.05em]" style={{ animationDelay: '160ms' }}>
              <T s={sizes} k="hero.title">{hero.title}</T>
            </h1>
          )}
          {hero?.body && (
            <p className="animate-fade-up text-base leading-relaxed text-white/70 md:text-[17px]" style={{ animationDelay: '220ms' }}>
              <T s={sizes} k="hero.body">{hero.body}</T>
            </p>
          )}
          {hero?.ctaLabel && (
            <Link
              href={linkOr(hero.ctaHref, '/contact')}
              className="group mt-3 inline-flex h-11 animate-fade-up items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-umber transition-colors hover:bg-accent"
              style={{ animationDelay: '280ms' }}
            >
              {hero.ctaLabel}
              <ArrowRight aria-hidden className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
            </Link>
          )}
        </div>
        {showcase && (
          <div className="hidden animate-fade-up lg:block xl:-mr-8" style={{ animationDelay: '200ms' }}>
            <HeroShowcase brands={brands.map((b) => ({ slug: b.slug, name: b.name, category: b.category, tagline: b.tagline }))} />
          </div>
        )}
      </div>
    </section>
  );
}

// ─────────────── 브랜드 스토리 ───────────────

const PILLAR_ICONS = [BookOpen, Sparkles, Radio, Cpu];

export function HomeIntro({ intro, index = '01', sizes }: { intro: HomeContent['intro']; index?: string; sizes?: TextSizes }) {
  if (!intro?.heading && !intro?.body) return null;
  const pillars = (intro.pillars ?? []).filter((p) => p.title);
  return (
    <section className="bg-oat py-24 md:py-32">
      <div className="container-site">
        <div className="grid gap-10 md:grid-cols-2 md:gap-16">
          <div>
            <HomeLabel index={intro.hideIndex ? undefined : index}><T s={sizes} k="intro.label">{intro.label || '브랜드 스토리'}</T></HomeLabel>
            {intro.heading && (
              <h2 className="mt-6 whitespace-pre-line text-[clamp(2.5rem,5.4vw,4.5rem)] font-extrabold leading-[1.12] tracking-[-0.055em] text-umber">
                <T s={sizes} k="intro.heading">{intro.heading}</T>
              </h2>
            )}
          </div>
          <div className="md:pt-12">
            {intro.body && <p className="whitespace-pre-line text-base leading-[1.9] text-warm-700 md:text-lg"><T s={sizes} k="intro.body">{intro.body}</T></p>}
            <PillLink href={linkOr(intro.linkHref, '/about')} className="mt-7">{intro.linkLabel || '회사 소개'}</PillLink>
          </div>
        </div>
        {pillars.length > 0 && (
          <ul
            className={cn('mt-16 grid grid-cols-2 gap-y-10 rounded-[28px] border border-warm-line bg-cream px-4 py-10 md:mt-20 md:px-6 md:py-14', pillars.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}
            data-testid="home-pillars"
          >
            {pillars.map((p, i) => {
              const Icon = PILLAR_ICONS[i % PILLAR_ICONS.length];
              return (
                <li key={i} className="flex flex-col items-center px-2 text-center">
                  <span aria-hidden className="relative mb-6 grid size-24 place-items-center rounded-full border border-warm-line md:size-28">
                    <span className="absolute inset-3 rounded-full border border-dashed border-warm-line" />
                    <span className="grid size-11 place-items-center rounded-full bg-umber text-white"><Icon className="size-5" /></span>
                    <span className="absolute right-3 top-3 size-2 animate-soft-pulse rounded-full bg-accent" style={{ animationDelay: `${i * 0.5}s` }} />
                  </span>
                  {p.kicker && <span className="text-[13px] font-semibold text-umber">{p.kicker}</span>}
                  <span className="mt-1.5 text-2xl font-extrabold tracking-[-0.04em] text-umber">{p.title}</span>
                  {p.body && <span className="mt-2 text-sm text-warm-500">{p.body}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {intro.imageUrl && safeHref(intro.imageUrl) && (
          <CmsImage src={intro.imageUrl} alt="" sizes="100vw" className="mt-16 aspect-[16/9] w-full rounded-[28px] object-cover" />
        )}
      </div>
    </section>
  );
}

// ─────────────── 사업 영역 ───────────────

export interface HomeArea {
  slug?: string | null;
  key?: string;
  title?: string;
  subtitle?: string | null;
  summary?: string | null;
  body?: string | null;
  imageUrl?: string | null;
  images?: { url?: string | null }[] | null;
}

/** 본문의 목록 줄(- 또는 •)을 카드 요점으로 (최대 3개) */
export function areaPoints(body: string | null | undefined): string[] {
  return (body ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[-*•]\s+/.test(l))
    .map((l) => l.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim())
    .filter(Boolean)
    .slice(0, 3);
}

function MiniWindow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="w-full max-w-[19rem] rounded-2xl bg-white p-4 text-umber shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]">
      <div className="mb-3 flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-accent" /><span className="size-1.5 rounded-full bg-warm-line" /><span className="size-1.5 rounded-full bg-warm-line" />
        <span className="ml-2 text-[11px] text-warm-500">{title}</span>
      </div>
      {children}
    </div>
  );
}

function AreaArt({ area, index }: { area: HomeArea; index: number }) {
  const img = area.imageUrl || area.images?.find((i) => i?.url)?.url;
  if (img && safeHref(img)) return <CmsImage src={img} alt="" fill sizes="(min-width: 768px) 33vw, 100vw" className="object-cover" />;
  const key = area.slug ?? area.key ?? '';
  const kind = key.includes('edu') ? 'edu' : key.includes('music') || key.includes('media') ? 'music' : key.includes('tech') ? 'tech' : (['edu', 'music', 'tech'] as const)[index % 3];
  if (kind === 'edu') {
    return (
      <MiniWindow title="curriculum">
        <p className="mb-2 text-[13px] font-bold">{area.title}</p>
        {[['1주차', 100], ['2주차', 100], ['3주차', 64], ['4주차', 0]].map(([l, v]) => (
          <div key={l} className="py-1">
            <div className="flex justify-between text-[11px] text-warm-700"><span>{l}</span><span className="text-warm-500">{v}%</span></div>
            <div className="mt-1 h-1 rounded-full bg-oat-2"><div className="h-full rounded-full bg-accent" style={{ width: `${v}%` }} /></div>
          </div>
        ))}
      </MiniWindow>
    );
  }
  if (kind === 'music') {
    return (
      <MiniWindow title="player">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-xs text-white">♪</span>
          <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-bold">오후 · 잔잔한 재즈</p><p className="text-[11px] text-warm-500">매장 플레이어</p></div>
          <span className="text-[11px] font-semibold text-accent">재생 중</span>
        </div>
        <div className="mt-3 flex h-7 items-end gap-[3px]">
          {[0.5, 0.9, 0.6, 1, 0.4, 0.8, 0.55, 0.95, 0.45, 0.7, 0.9, 0.5, 0.75, 0.6].map((h, i) => (
            <span key={i} className="animate-eq flex-1 rounded-[2px] bg-accent" style={{ height: `${h * 100}%`, animationDelay: `${(i % 5) * -0.2}s` }} />
          ))}
        </div>
        {[['08:00 · 브런치', '완료'], ['18:00 · 라운지', '예약']].map(([a, b]) => (
          <div key={a} className="mt-2 flex justify-between border-t border-oat-2 pt-2 text-[11px]"><span>{a}</span><span className="text-warm-500">{b}</span></div>
        ))}
      </MiniWindow>
    );
  }
  return (
    <MiniWindow title="console">
      <p className="mb-2 text-[13px] font-bold">서비스 상태</p>
      {[['라이브 송출 서버', '정상'], ['AI 음원 생성', '처리 중'], ['매장 플레이어', '정상']].map(([a, b]) => (
        <div key={a} className="flex items-center justify-between border-t border-oat-2 py-1.5 text-[11px]">
          <span className="flex items-center gap-1.5"><span className={cn('size-1.5 rounded-full', b === '정상' ? 'bg-emerald-500' : 'animate-soft-pulse bg-accent')} />{a}</span>
          <span className={b === '정상' ? 'text-warm-500' : 'font-semibold text-accent'}>{b}</span>
        </div>
      ))}
    </MiniWindow>
  );
}

export function HomeBusiness({ areas, index = '02', text, sizes }: { areas: HomeArea[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const list = areas.filter((a) => a.title);
  if (!list.length) return null;
  const link = sectionLink(text, '/business', '사업 영역 전체');
  return (
    <section className="bg-oat-2 py-24 md:py-32">
      <div className="container-site">
        <SectionHead index={index} text={text} slot="businessSection" sizes={sizes} link={link} defaults={{ label: '사업 영역', heading: 'What We Do', description: '분야마다 실제로 하는 일과, 그 일을 하는 브랜드.' }} />
        <ol className={cn('grid grid-cols-1 gap-5', list.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
          {list.map((a, i) => {
            const points = areaPoints(a.body);
            const inner = (
              <>
                <div className="relative flex h-56 items-center justify-center overflow-hidden bg-umber-2 px-6 md:h-64">
                  <AreaArt area={a} index={i} />
                </div>
                <div className="flex flex-1 flex-col p-7 md:p-8">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-bold tabular-nums text-accent">{String(i + 1).padStart(2, '0')}</span>
                    {a.subtitle && <span className="text-warm-500">{a.subtitle}</span>}
                  </div>
                  <h3 className="mt-4 text-[1.9rem] font-extrabold leading-tight tracking-[-0.045em] text-umber"><T s={sizes} k="businessSection.cardTitle">{a.title}</T></h3>
                  {(a.summary ?? (!points.length ? a.body : null)) && (
                    <p className="mt-3 line-clamp-3 whitespace-pre-line text-[15px] leading-relaxed text-warm-500"><T s={sizes} k="businessSection.cardBody">{a.summary ?? a.body}</T></p>
                  )}
                  {points.length > 0 && (
                    <ul className="mt-6 border-t border-warm-line text-[15px] text-warm-700">
                      {points.map((p) => <li key={p} className="flex items-center gap-2.5 border-b border-warm-line py-3"><span className="size-1.5 rounded-full bg-accent" />{p}</li>)}
                    </ul>
                  )}
                  {a.slug && <span className="mt-auto inline-flex items-center gap-1.5 pt-7 text-sm font-semibold text-umber">자세히 보기 <ArrowRight aria-hidden className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" /></span>}
                </div>
              </>
            );
            const cls = 'group flex h-full w-full flex-col overflow-hidden rounded-[28px] border border-warm-line bg-cream transition-shadow duration-500 hover:shadow-[0_30px_60px_-30px_rgba(26,21,18,0.35)]';
            return (
              <li key={a.slug ?? a.key ?? i} className="flex">
                {a.slug ? <Link href={`/business/${encodeURIComponent(a.slug)}`} className={cls} aria-label={`${a.title} 자세히 보기`}>{inner}</Link> : <div className={cls}>{inner}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

// ─────────────── 브랜드 ───────────────

export function HomeBrands({ brands, index = '03', text, sizes }: { brands: PublicBrand[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/brands', '브랜드 전체');
  return (
    <section className="bg-umber py-24 text-white md:py-32">
      <div className="container-site">
        <SectionHead
          index={index} text={text} slot="brandsSection" sizes={sizes} invert link={brands.length ? link : null}
          defaults={{ label: '브랜드', heading: 'Our Brands', description: brands.length ? `오감이 직접 만들고 운영하는 ${brands.length}개의 서비스.` : undefined }}
        />
        {brands.length > 0 ? (
          <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {brands.slice(0, 9).map((b) => (
              <li key={b.id} className="flex">
                <Link
                  href={`/brands/${encodeURIComponent(b.slug)}`}
                  className="group flex min-h-[17rem] w-full flex-col rounded-[28px] border border-white/10 bg-umber-2 p-7 transition-colors duration-500 hover:border-accent/40 hover:bg-umber-3 md:p-8"
                >
                  <div className="flex items-start justify-between gap-4">
                    {b.category ? <span className="rounded-md bg-accent/15 px-2.5 py-1 text-xs font-semibold text-[#ff8a66]">{b.category}</span> : <span />}
                    <span aria-hidden className="grid size-9 place-items-center rounded-full border border-white/20 transition-colors group-hover:border-accent group-hover:bg-accent group-hover:text-umber">
                      <ArrowUpRight className="size-4" />
                    </span>
                  </div>
                  {b.logoUrl ? (
                    <CmsImage src={b.logoUrl} alt={`${b.name} 로고`} width={240} height={80} sizes="200px" className="mt-7 h-auto max-h-10 w-auto max-w-[60%] object-contain object-left brightness-0 invert" />
                  ) : null}
                  <h3 className={cn('text-[1.75rem] font-extrabold tracking-[-0.04em]', b.logoUrl ? 'mt-4' : 'mt-7')}>{b.name}</h3>
                  {(b.tagline || b.description) && <p className="mt-3 line-clamp-3 text-[15px] leading-relaxed text-white/60">{b.tagline || b.description}</p>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyCard invert title={text?.emptyTitle || '소개할 브랜드를 준비하고 있습니다.'} body={text?.emptyBody || '공개 준비가 완료된 브랜드부터 이곳에 소개됩니다.'} />
        )}
      </div>
    </section>
  );
}

function EmptyCard({ title, body, invert }: { title: string; body?: string; invert?: boolean }) {
  return (
    <div className={cn('rounded-[28px] border px-8 py-14', invert ? 'border-white/10 bg-umber-2' : 'border-warm-line bg-cream')}>
      <p className={cn('text-xl font-bold tracking-tight md:text-2xl', invert ? 'text-white' : 'text-umber')}>{title}</p>
      {body && <p className={cn('mt-2 text-sm md:text-base', invert ? 'text-white/55' : 'text-warm-500')}>{body}</p>}
    </div>
  );
}

// ─────────────── 성과 (포트폴리오) ───────────────

function ProjectMeta({ item }: { item: PublicPortfolioItem }) {
  const parts = [item.brand?.name, item.client, item.year ? String(item.year) : null].filter(Boolean);
  return parts.length ? <>{parts.join(' · ')}</> : null;
}

export function HomeFeatured({ items, index = '04', text, sizes }: { items: PublicPortfolioItem[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/portfolio', '포트폴리오 전체');
  const [lead, ...rest] = items;
  return (
    <section className="bg-oat py-24 md:py-32">
      <div className="container-site">
        <SectionHead index={index} text={text} slot="featuredSection" sizes={sizes} link={items.length ? link : null} defaults={{ label: '성과', heading: 'Selected Work', description: '분야별로 실제로 만들어 낸 결과예요.' }} />
        {lead ? (
          <div className="space-y-5">
            <Link href={`/portfolio/${encodeURIComponent(lead.slug)}`} className="group grid overflow-hidden rounded-[28px] bg-umber-2 text-white md:grid-cols-2">
              <div className="flex flex-col justify-center gap-5 p-8 md:p-14">
                <p className="text-sm font-semibold text-[#ff8a66]">대표 사례{lead.brand?.name ? ` · ${lead.brand.name}` : ''}</p>
                <h3 className="text-[clamp(1.75rem,3.2vw,2.6rem)] font-extrabold leading-[1.2] tracking-[-0.045em]">{lead.title}</h3>
                {lead.summary && <p className="line-clamp-3 text-base leading-relaxed text-white/60">{lead.summary}</p>}
                {lead.tags.length > 0 && (
                  <ul className="flex flex-wrap gap-2 pt-2">{lead.tags.slice(0, 4).map((t) => <li key={t} className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70">#{t}</li>)}</ul>
                )}
                <span className="inline-flex items-center gap-1.5 pt-2 text-sm font-semibold">자세히 보기 <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" /></span>
              </div>
              <div className={cn('relative bg-gradient-to-br from-umber-3 to-[#3a2218]', lead.imageUrl ? 'min-h-64' : 'hidden min-h-64 md:block')}>
                {lead.imageUrl ? (
                  <CmsImage src={lead.imageUrl} alt={lead.title} fill sizes="(min-width: 768px) 50vw, 100vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
                ) : (
                  <span aria-hidden className="absolute inset-0 grid place-items-center text-6xl font-extrabold tracking-[-0.06em] text-white/10">OOGAM.</span>
                )}
              </div>
            </Link>
            {rest.length > 0 && (
              <ul className="grid grid-cols-1 gap-5 md:grid-cols-3">
                {rest.slice(0, 6).map((p) => (
                  <li key={p.id} className="flex">
                    <Link href={`/portfolio/${encodeURIComponent(p.slug)}`} className="group flex w-full flex-col overflow-hidden rounded-[28px] border border-warm-line bg-cream">
                      <div className={cn('relative bg-gradient-to-br from-umber-2 to-[#3a2218]', p.imageUrl ? 'aspect-[16/10]' : 'h-24 md:h-40')}>
                        {p.imageUrl ? (
                          <CmsImage src={p.imageUrl} alt={p.title} fill sizes="(min-width: 768px) 33vw, 100vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
                        ) : (
                          <span aria-hidden className="absolute inset-0 grid place-items-center text-3xl font-extrabold tracking-[-0.06em] text-white/10 md:text-4xl">OOGAM.</span>
                        )}
                      </div>
                      <div className="flex flex-1 flex-col p-7">
                        <p className="text-[13px] font-semibold text-accent"><ProjectMeta item={p} /></p>
                        <h3 className="mt-2 text-xl font-extrabold leading-snug tracking-[-0.035em] text-umber">{p.title}</h3>
                        {p.summary && <p className="mt-2 line-clamp-2 text-[15px] leading-relaxed text-warm-500">{p.summary}</p>}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <EmptyCard title={text?.emptyTitle || '공개된 프로젝트가 아직 없습니다.'} body={text?.emptyBody || '진행한 프로젝트를 정리해 곧 소개하겠습니다.'} />
        )}
      </div>
    </section>
  );
}

// ─────────────── 소식 ───────────────

export function HomeNews({ posts, index = '05', text, sizes }: { posts: PublicPost[]; index?: string; text?: SectionText; sizes?: TextSizes }) {
  const link = sectionLink(text, '/news', '전체 보기');
  return (
    <section className="bg-oat-2 pb-12 pt-24 md:pb-16 md:pt-32">
      <div className="container-site">
        <SectionHead index={index} text={text} slot="newsSection" sizes={sizes} link={posts.length ? link : null} defaults={{ label: '소식', heading: 'Latest', description: '오감과 브랜드의 새 소식.' }} />
        {posts.length > 0 ? (
          <ul className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {posts.slice(0, 6).map((p) => (
              <li key={p.id} className="flex">
                <Link href={postHref(p)} className="group flex w-full flex-col rounded-[28px] border border-warm-line bg-cream p-7 transition-shadow duration-500 hover:shadow-[0_30px_60px_-30px_rgba(26,21,18,0.3)]">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-semibold text-accent">{POST_TYPE_LABELS[p.type]}</span>
                    <time dateTime={p.publishedAt} className="tabular-nums text-warm-500">{formatDate(p.publishedAt)}</time>
                  </div>
                  <h3 className="mt-5 line-clamp-2 text-xl font-extrabold leading-[1.4] tracking-[-0.035em] text-umber">{p.title}</h3>
                  {p.excerpt && <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-warm-500">{p.excerpt}</p>}
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-6 text-sm font-semibold text-umber">자세히 보기 <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" /></span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyCard title={text?.emptyTitle || '새 소식을 준비하고 있습니다.'} body={text?.emptyBody || 'OOGAM의 소식과 인사이트가 이곳에 게시됩니다.'} />
        )}
      </div>
    </section>
  );
}

// ─────────────── 파트너십 ───────────────

export function HomeCta({ cta, index = '06', sizes }: { cta: HomeContent['cta']; index?: string; sizes?: TextSizes }) {
  const tags = (cta?.tags ?? []).filter(Boolean);
  return (
    <section className="bg-oat-2 pb-24 pt-12 md:pb-32 md:pt-16">
      <div className="container-site">
        <div className="relative overflow-hidden rounded-[28px] bg-umber-2 px-7 py-14 text-white md:rounded-[36px] md:px-20 md:py-20">
          <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-[30rem] rounded-full bg-accent/30 blur-[120px]" />
          <div className="relative flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
            <div>
              <HomeLabel index={cta?.hideIndex ? undefined : index} invert><T s={sizes} k="cta.label">{cta?.label || '파트너십'}</T></HomeLabel>
              <h2 className="mt-6 max-w-3xl whitespace-pre-line text-[clamp(2.25rem,5vw,4rem)] font-extrabold leading-[1.15] tracking-[-0.05em]">
                <T s={sizes} k="cta.heading">{cta?.heading || '함께 만들 파트너를 찾습니다.'}</T>
              </h2>
              {tags.length > 0 && (
                <ul className="mt-7 flex flex-wrap gap-2">{tags.map((t) => <li key={t} className="rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-medium text-white/85">{t}</li>)}</ul>
              )}
            </div>
            <PillLink href={linkOr(cta?.href, '/contact')} solid className="h-13 px-7 text-[15px]">{cta?.buttonLabel || cta?.label || '파트너십 문의'}</PillLink>
          </div>
        </div>
      </div>
    </section>
  );
}
