import { resolveCmsVideo } from '@oogam/shared';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { blockImages, blocksAt, gridCols, RATIO_CLASS, type PageBlock } from './blocks-model';
import { CmsImage } from './cms-image';
import { HtmlBlock } from './html-block';
import type { HtmlSlots } from './html-slots';
import { ImageGallery } from './image-gallery';
import { Markdown, safeHref } from './markdown';
import { SectionLabel } from './ui';

/**
 * 페이지 빌더 블록 공개 렌더러 (서버·클라이언트 공용 — 관리자 미리보기에서도 사용).
 * 저장값은 서버에서 검증되지만, 렌더링 시에도 링크·이미지·영상 주소를 다시 확인한다.
 */

const BG: Record<string, string> = {
  none: '',
  light: 'bg-gray-50',
  dark: 'bg-ink text-white',
  brand: 'bg-accent text-white',
};
const PAD: Record<string, string> = { none: 'py-0', sm: 'py-10 md:py-14', md: 'py-16 md:py-24', lg: 'py-24 md:py-36' };
const GAP: Record<string, string> = { none: 'gap-0', sm: 'gap-2 md:gap-3', md: 'gap-4 md:gap-6', lg: 'gap-8 md:gap-12' };
const ALIGN: Record<string, string> = { left: 'text-left', center: 'text-center mx-auto', right: 'text-right ml-auto' };

function isInvert(b: PageBlock) {
  return b.bg === 'dark' || b.bg === 'brand';
}

/** 너비 설정에 맞춘 안쪽 컨테이너 */
function Inner({ width, children, className }: { width?: PageBlock['width']; children: React.ReactNode; className?: string }) {
  if (width === 'full') return <div className={cn('w-full', className)}>{children}</div>;
  if (width === 'narrow') return <div className={cn('container-site', className)}><div className="mx-auto max-w-3xl">{children}</div></div>;
  if (width === 'wide') return <div className={cn('mx-auto w-full max-w-[1680px] px-5 md:px-10', className)}>{children}</div>;
  return <div className={cn('container-site', className)}>{children}</div>;
}

/** 블록 머리말 (라벨·제목·리드) */
function BlockHeader({ b }: { b: PageBlock }) {
  if (!b.label && !b.heading && !b.lead) return null;
  const invert = isInvert(b);
  const align = b.headerAlign ?? 'left';
  return (
    <div className={cn('mb-10 max-w-3xl md:mb-14', ALIGN[align])}>
      {b.label && <SectionLabel invert={invert} className={cn('mb-5', align === 'center' && 'justify-center', align === 'right' && 'justify-end')}>{b.label}</SectionLabel>}
      {b.heading && <h2 className="text-[clamp(1.75rem,3.6vw,3rem)] font-semibold leading-[1.1] tracking-[-0.035em]">{b.heading}</h2>}
      {b.lead && <p className={cn('mt-5 whitespace-pre-line text-lg leading-relaxed', invert ? 'text-white/70' : 'text-gray-600')}>{b.lead}</p>}
    </div>
  );
}

function LinkButton({ href, label, style = 'primary', invert }: { href?: string; label?: string; style?: 'primary' | 'secondary'; invert?: boolean }) {
  const safe = href ? safeHref(href) : null;
  if (!safe || !label) return null;
  const external = /^https?:/i.test(safe);
  const cls = style === 'primary'
    ? (invert ? 'bg-white text-ink hover:bg-gray-200' : 'bg-ink text-white hover:bg-gray-800')
    : (invert ? 'border border-white/40 text-white hover:bg-white/10' : 'border border-gray-300 text-ink hover:border-ink');
  const content = <>{label}<span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span></>;
  const className = cn('group inline-flex h-12 items-center gap-3 rounded-full px-7 text-sm font-semibold transition-colors', cls);
  return external
    ? <a href={safe} target="_blank" rel="noopener noreferrer" className={className}>{content}</a>
    : <Link href={safe} className={className}>{content}</Link>;
}

/** 비율 지정 이미지 (auto 면 원본 비율) */
function RatioImage({ src, alt, ratio, sizes, className, priority }: { src: string; alt: string; ratio?: string; sizes: string; className?: string; priority?: boolean }) {
  const rc = ratio && ratio !== 'auto' ? RATIO_CLASS[ratio] : undefined;
  if (!rc) return <CmsImage src={src} alt={alt} preferAlt sizes={sizes} priority={priority} className={cn('h-auto w-full bg-gray-100', className)} />;
  return (
    <div className={cn('relative overflow-hidden bg-gray-100', rc, className)}>
      <CmsImage src={src} alt={alt} preferAlt fill sizes={sizes} priority={priority} className="object-cover" />
    </div>
  );
}

function ImageTextBlock({ b }: { b: PageBlock }) {
  const invert = isInvert(b);
  const pos = b.imagePosition ?? 'left';
  const image = b.image && safeHref(b.image) ? b.image : null;
  const text = (
    <div className={cn('flex flex-col justify-center', ALIGN[b.textAlign ?? 'left'])}>
      {b.body && <Markdown source={b.body} invert={invert} />}
      {b.linkLabel && <div className="mt-8"><LinkButton href={b.linkHref} label={b.linkLabel} style="secondary" invert={invert} /></div>}
    </div>
  );
  if (!image) return text;
  const alt = b.alt?.trim() || b.heading || '';
  if (pos === 'background') {
    return (
      <div className="relative isolate overflow-hidden rounded-none">
        <div aria-hidden={!b.alt} className="absolute inset-0 -z-10">
          <CmsImage src={image} alt={alt} preferAlt fill sizes="100vw" className="object-cover" />
          <div className="absolute inset-0 bg-ink/55" />
        </div>
        <div className="px-6 py-20 text-white md:px-12 md:py-32">
          <div className={cn('max-w-2xl', b.textAlign === 'center' && 'mx-auto', b.textAlign === 'right' && 'ml-auto')}>
            {b.body && <Markdown source={b.body} invert />}
            {b.linkLabel && <div className="mt-8"><LinkButton href={b.linkHref} label={b.linkLabel} style="primary" invert /></div>}
          </div>
        </div>
      </div>
    );
  }
  if (pos === 'top' || pos === 'bottom') {
    const img = <RatioImage src={image} alt={alt} ratio={b.ratio ?? '16:9'} sizes="(min-width: 1440px) 1360px, 100vw" />;
    return <div className="space-y-10">{pos === 'top' ? <>{img}{text}</> : <>{text}{img}</>}</div>;
  }
  // left / right
  const span = b.imageSize === 'sm' ? 'md:col-span-4' : b.imageSize === 'lg' ? 'md:col-span-8' : 'md:col-span-6';
  const textSpan = b.imageSize === 'sm' ? 'md:col-span-8' : b.imageSize === 'lg' ? 'md:col-span-4' : 'md:col-span-6';
  return (
    <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-12 md:gap-16">
      <div className={cn(span, pos === 'right' && 'md:order-last')}>
        <RatioImage src={image} alt={alt} ratio={b.ratio ?? '4:3'} sizes="(min-width: 768px) 50vw, 100vw" />
      </div>
      <div className={textSpan}>{text}</div>
    </div>
  );
}

function GalleryBlock({ b }: { b: PageBlock }) {
  const images = blockImages(b.images).filter((i) => safeHref(i.url));
  if (!images.length) return null;
  const ratio = b.ratio ?? '4:3';
  const cols = Math.min(6, Math.max(1, b.columns ?? 3));
  return (
    <ImageGallery
      images={images}
      gridClassName={cn(gridCols(cols, b.mobileColumns), GAP[b.gap ?? 'md'])}
      ratioClass={ratio === 'auto' ? undefined : RATIO_CLASS[ratio]}
      lightbox={b.lightbox !== false}
      fallbackAlt={b.heading || '갤러리 이미지'}
      sizes={`(min-width: 768px) ${Math.round(100 / cols)}vw, ${Math.round(100 / Math.max(1, b.mobileColumns ?? 1))}vw`}
      invert={isInvert(b)}
    />
  );
}

function CardsBlock({ b }: { b: PageBlock }) {
  const invert = isInvert(b);
  const items = (b.items ?? []).filter((c) => c && (c.title || c.body || c.image));
  if (!items.length) return null;
  const style = b.cardStyle ?? 'bordered';
  const cols = Math.min(6, Math.max(1, b.columns ?? 3));
  const ratio = b.ratio && b.ratio !== 'auto' ? RATIO_CLASS[b.ratio] : RATIO_CLASS['4:3'];
  return (
    <ul className={cn('grid', gridCols(cols, b.mobileColumns), style === 'plain' ? 'gap-x-6 gap-y-12' : 'gap-4 md:gap-6')}>
      {items.map((c, i) => {
        const href = c.href ? safeHref(c.href) : null;
        const image = c.image && safeHref(c.image) ? c.image : null;
        const overlay = style === 'overlay' && image;
        const body = (
          <>
            {image && (
              <div className={cn('relative overflow-hidden bg-gray-100', ratio, overlay && 'absolute inset-0 aspect-auto')}>
                <CmsImage src={image} alt={c.alt?.trim() || c.title || ''} preferAlt decorative={!c.alt && !!c.title} fill sizes={`(min-width: 768px) ${Math.round(100 / cols)}vw, 100vw`} className="object-cover transition-transform duration-700 ease-[var(--ease-out-expo)] group-hover:scale-[1.03]" />
                {overlay && <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/30 to-transparent" />}
              </div>
            )}
            <div className={cn(overlay ? 'relative mt-auto p-6 text-white md:p-8' : style === 'plain' ? 'pt-5' : 'p-6 md:p-8')}>
              {c.icon && !image && <span aria-hidden className="mb-6 block text-3xl">{c.icon}</span>}
              {c.title && <h3 className="text-xl font-semibold tracking-tight md:text-2xl">{c.title}</h3>}
              {c.body && <p className={cn('mt-3 whitespace-pre-line text-[15px] leading-relaxed', overlay || invert ? 'text-white/75' : 'text-gray-600')}>{c.body}</p>}
              {href && (c.linkLabel || !c.title) && (
                <span className="mt-5 inline-flex items-center gap-2 text-sm font-medium">
                  <span className="border-b border-current pb-0.5">{c.linkLabel || '자세히 보기'}</span><span aria-hidden>→</span>
                </span>
              )}
            </div>
          </>
        );
        const cardCls = cn(
          'group flex h-full flex-col overflow-hidden',
          style === 'bordered' && (invert ? 'border border-white/15' : 'border border-gray-200'),
          style === 'filled' && (invert ? 'bg-white/[0.06]' : 'bg-gray-50'),
          overlay && 'relative min-h-[22rem] justify-end',
          href && 'transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
        );
        return (
          <li key={i} className="flex">
            {href ? (
              /^https?:/i.test(href)
                ? <a href={href} target="_blank" rel="noopener noreferrer" className={cn(cardCls, 'w-full')}>{body}</a>
                : <Link href={href} className={cn(cardCls, 'w-full')}>{body}</Link>
            ) : <div className={cn(cardCls, 'w-full')}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

function StatsBlock({ b }: { b: PageBlock }) {
  const invert = isInvert(b);
  const items = (b.items ?? []).filter((s) => s && (s.value || s.label));
  if (!items.length) return null;
  return (
    <dl className={cn('grid gap-px', gridCols(b.columns ?? Math.min(4, items.length), b.mobileColumns ?? 2), invert ? 'bg-white/15' : 'bg-gray-200')}>
      {items.map((s, i) => (
        <div key={i} className={cn('flex flex-col gap-3 p-6 md:p-8', invert ? (b.bg === 'brand' ? 'bg-accent' : 'bg-ink') : b.bg === 'light' ? 'bg-gray-50' : 'bg-paper')}>
          <dt className={cn('order-2 text-sm', invert ? 'text-white/70' : 'text-gray-500')}>{s.label}</dt>
          <dd className="order-1 text-[clamp(2.25rem,5vw,4rem)] font-semibold leading-none tracking-[-0.04em] tabular-nums">{s.value}</dd>
          {s.body && <dd className={cn('order-3 text-sm leading-relaxed', invert ? 'text-white/60' : 'text-gray-500')}>{s.body}</dd>}
        </div>
      ))}
    </dl>
  );
}

function QuoteBlock({ b }: { b: PageBlock }) {
  if (!b.quote) return null;
  const invert = isInvert(b);
  return (
    <figure className={cn('max-w-4xl', ALIGN[b.textAlign ?? 'left'])}>
      <blockquote className={cn('whitespace-pre-line font-semibold tracking-[-0.03em]', b.size === 'lg' ? 'text-[clamp(1.75rem,4.2vw,3.75rem)] leading-[1.12]' : 'text-2xl leading-snug md:text-3xl')}>
        “{b.quote}”
      </blockquote>
      {(b.author || b.role) && (
        <figcaption className={cn('mt-8 text-sm', invert ? 'text-white/60' : 'text-gray-500')}>
          {b.author && <span className={cn('font-medium', invert ? 'text-white' : 'text-ink')}>{b.author}</span>}
          {b.author && b.role && <span aria-hidden> · </span>}
          {b.role}
        </figcaption>
      )}
    </figure>
  );
}

function CtaBlock({ b }: { b: PageBlock }) {
  const invert = isInvert(b);
  const buttons = (b.buttons ?? []).filter((x) => x?.label && x.href && safeHref(x.href));
  if (!b.body && !buttons.length) return null;
  return (
    <div className={cn('flex flex-col gap-8 md:flex-row md:items-end md:justify-between', b.textAlign === 'center' && 'items-center text-center md:flex-col md:items-center')}>
      {b.body && <p className={cn('max-w-2xl whitespace-pre-line text-lg leading-relaxed md:text-xl', invert ? 'text-white/75' : 'text-gray-600')}>{b.body}</p>}
      {buttons.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {buttons.map((x, i) => <LinkButton key={i} href={x.href} label={x.label} style={x.style ?? (i === 0 ? 'primary' : 'secondary')} invert={invert} />)}
        </div>
      )}
    </div>
  );
}

function LogosBlock({ b }: { b: PageBlock }) {
  const items = (b.items ?? []).filter((l): l is NonNullable<typeof l> & { url: string } => !!l?.url && !!safeHref(l.url));
  if (!items.length) return null;
  const cols = Math.min(8, Math.max(2, b.columns ?? 6));
  return (
    <ul className={cn('grid items-center gap-x-8 gap-y-10', gridCols(cols, 2))}>
      {items.map((l, i) => {
        const img = (
          <CmsImage
            src={l.url} alt={l.alt?.trim() || '파트너 로고'} preferAlt width={320} height={128} sizes="200px"
            className={cn('mx-auto h-auto max-h-14 w-auto max-w-full object-contain transition duration-300', b.grayscale !== false && 'opacity-70 grayscale hover:opacity-100 hover:grayscale-0', isInvert(b) && 'brightness-0 invert')}
          />
        );
        const href = l.href ? safeHref(l.href) : null;
        return (
          <li key={i} className="flex justify-center">
            {href ? <a href={href} target={/^https?:/i.test(href) ? '_blank' : undefined} rel="noopener noreferrer" className="block">{img}</a> : img}
          </li>
        );
      })}
    </ul>
  );
}

const VIDEO_RATIO: Record<string, string> = { '16:9': 'aspect-video', '4:3': 'aspect-[4/3]', '1:1': 'aspect-square', '9:16': 'aspect-[9/16] max-w-sm mx-auto', '21:9': 'aspect-[21/9]' };

function VideoBlock({ b }: { b: PageBlock }) {
  // 저장된 주소를 그대로 쓰지 않고 허용된 임베드 주소로 다시 만든다 (YouTube·Vimeo 만)
  const v = resolveCmsVideo(b.url);
  if (!v) return null;
  return (
    <figure>
      <div className={cn('relative w-full overflow-hidden bg-ink', VIDEO_RATIO[b.ratio ?? '16:9'] ?? 'aspect-video')}>
        <iframe
          src={v.src}
          title={b.caption || b.heading || '영상'}
          loading="lazy"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          className="absolute inset-0 size-full border-0"
        />
      </div>
      {b.caption && <figcaption className={cn('mt-3 text-sm', isInvert(b) ? 'text-white/60' : 'text-gray-500')}>{b.caption}</figcaption>}
    </figure>
  );
}

const SPACER: Record<string, string> = { sm: 'h-8 md:h-10', md: 'h-14 md:h-20', lg: 'h-24 md:h-32', xl: 'h-36 md:h-48' };

function BlockBody({ b, slots }: { b: PageBlock; slots?: HtmlSlots }) {
  switch (b.type) {
    case 'imageText': return <ImageTextBlock b={b} />;
    case 'gallery': return <GalleryBlock b={b} />;
    case 'cards': return <CardsBlock b={b} />;
    case 'text': return b.body ? <Markdown source={b.body} size="lg" invert={isInvert(b)} className={cn('max-w-3xl', ALIGN[b.textAlign ?? 'left'])} /> : null;
    case 'stats': return <StatsBlock b={b} />;
    case 'quote': return <QuoteBlock b={b} />;
    case 'cta': return <CtaBlock b={b} />;
    case 'logos': return <LogosBlock b={b} />;
    case 'video': return <VideoBlock b={b} />;
    case 'html': return b.html || b.htmlUrl ? <HtmlBlock html={b.htmlUrl ? '' : b.html ?? ''} htmlUrl={b.htmlUrl} title={b.title || b.heading} heightMode={b.heightMode} height={b.height} mobileHeight={b.mobileHeight} slots={slots} /> : null;
    default: return null;
  }
}

/** 블록 하나 — 배경·여백·너비·앵커 공통 처리 */
export function Block({ block: b, slots }: { block: PageBlock; slots?: HtmlSlots }) {
  if (b.type === 'spacer') {
    return (
      <div id={b.anchor} aria-hidden={!b.anchor} className={cn(SPACER[b.size ?? 'md'], 'flex items-center', BG[b.bg ?? 'none'])}>
        {b.divider && <div className="container-site"><hr className={cn('border-t', isInvert(b) ? 'border-white/20' : 'border-gray-200')} /></div>}
      </div>
    );
  }
  const fullBleedImage = b.type === 'imageText' && b.imagePosition === 'background';
  const hasBg = !!b.bg && b.bg !== 'none';
  return (
    <section
      id={b.anchor}
      data-block-type={b.type}
      aria-label={b.heading ? undefined : b.label || undefined}
      className={cn(BG[b.bg ?? 'none'], PAD[b.padding ?? (hasBg ? 'lg' : 'md')], hasBg && 'my-0')}
    >
      {(b.label || b.heading || b.lead) && <Inner width={b.width === 'full' ? 'normal' : b.width}><BlockHeader b={b} /></Inner>}
      <Inner width={fullBleedImage && !b.width ? 'full' : b.width}>
        <BlockBody b={b} slots={slots} />
      </Inner>
    </section>
  );
}

/** 블록 목록 렌더링 */
export function Blocks({ blocks, slots }: { blocks: PageBlock[]; slots?: HtmlSlots }) {
  if (!blocks.length) return null;
  return <>{blocks.map((b) => <Block key={b.id} block={b} slots={slots} />)}</>;
}

/** 페이지 슬롯(위치)에 배치된 블록. slots: HTML 블록 안 자리표시(<!--oogam:이름-->)에 넣을 내용 */
export function PageBlocks({ pageKey, content, at, slots }: { pageKey: string; content: { blocks?: unknown } | null | undefined; at: string; slots?: HtmlSlots }) {
  return <Blocks blocks={blocksAt(pageKey, content?.blocks, at)} slots={slots} />;
}

/** 브랜드·사업 영역·포트폴리오·게시물 상세의 추가 이미지(갤러리) */
export function ItemGallerySection({ images, title, label = 'Gallery' }: { images: { url: string; alt?: string; caption?: string }[] | null | undefined; title: string; label?: string }) {
  const list = blockImages(images ?? undefined).filter((i) => safeHref(i.url));
  if (!list.length) return null;
  const cols = list.length === 1 ? 1 : list.length === 2 || list.length === 4 ? 2 : 3;
  return (
    <section className="border-t border-gray-150 py-16 md:py-24" aria-label={`${title} 이미지`}>
      <div className="container-site">
        <SectionLabel className="mb-10">{label}</SectionLabel>
        <ImageGallery
          images={list}
          gridClassName={cn(gridCols(cols, list.length > 1 ? 2 : 1), 'gap-3 md:gap-6')}
          ratioClass={list.length === 1 ? undefined : RATIO_CLASS['4:3']}
          lightbox
          fallbackAlt={`${title} 이미지`}
          sizes={`(min-width: 768px) ${Math.round(100 / cols)}vw, 50vw`}
        />
      </div>
    </section>
  );
}
