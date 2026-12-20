import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { NotificationType, PostType, Prisma } from '@prisma/client';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hashIp } from '../../common/utils/request';
import { loadConfig } from '../../config/configuration';
import { AutomationEventsService } from '../automations/automation-events.service';
import { InquiriesService } from '../cms/inquiries.service';
import { CreateInquiryDto, PublicPortfolioQueryDto, PublicPostsQueryDto } from './public-site.dto';
import { countLinks, INQUIRY_CONSENT_VERSION, inquiryRateLimit, issueFormToken, MAX_LINKS, MIN_FILL_MS, RATE_WINDOW_MS, verifyFormToken } from './inquiry-guard';

const CATEGORY_LABEL: Record<string, string> = { PROJECT: '프로젝트', PARTNERSHIP: '제휴·파트너십', CAREER: '채용', PRESS: '언론', GENERAL: '기타' };

/** 공개 응답에서 내부 필드(관계 메모, 작성자, 조직 ID 등)는 제외한다 */
const brandPublic = {
  id: true, slug: true, name: true, tagline: true, description: true, logoUrl: true, imageUrl: true, images: true, websiteUrl: true,
  category: true, tags: true, sortOrder: true, publishedAt: true, updatedAt: true, seoTitle: true, seoDescription: true,
} satisfies Prisma.BrandSelect;
const brandRefPublic = { id: true, slug: true, name: true, category: true } satisfies Prisma.BrandSelect;
const portfolioPublic = {
  id: true, slug: true, title: true, summary: true, body: true, client: true, year: true, imageUrl: true, images: true, tags: true, stats: true, featured: true,
  sortOrder: true, publishedAt: true, updatedAt: true, brandId: true,
} satisfies Prisma.PortfolioItemSelect;
const areaPublic = {
  id: true, slug: true, title: true, subtitle: true, summary: true, imageUrl: true, images: true, highlights: true, tags: true, ctaLabel: true, ctaHref: true,
  seoTitle: true, seoDescription: true, sortOrder: true, publishedAt: true, updatedAt: true,
} satisfies Prisma.BusinessAreaSelect;
const postListPublic = {
  id: true, type: true, slug: true, title: true, excerpt: true, coverImageUrl: true, metadata: true, publishedAt: true, updatedAt: true,
} satisfies Prisma.WebsitePostSelect;

/** 공개 조회 옵션. preview=true 는 서버에서 cms.read 세션을 확인한 경우에만 사용한다 (초안 포함) */
export interface ReadOpts {
  preview?: boolean;
}

type NavItem = { href: string; label: string };
const NAV_LINK_RE = /^(\/(?!\/)|https?:\/\/|mailto:)/i;

const NAV = [
  { href: '/about', label: 'About' },
  { href: '/business', label: 'Business' },
  { href: '/brands', label: 'Brands' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/news', label: 'News' },
  { href: '/careers', label: 'Careers' },
  { href: '/contact', label: 'Contact' },
];

@Injectable()
export class PublicSiteService {
  private readonly logger = new Logger(PublicSiteService.name);
  private orgCache: { id: string; name: string; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly inquiries: InquiriesService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  /** 공개 사이트 조직: SITE_ORG_SLUG (기본 'oogam') */
  async org(): Promise<{ id: string; name: string }> {
    if (this.orgCache && Date.now() - this.orgCache.at < 60_000) return this.orgCache;
    const slug = process.env.SITE_ORG_SLUG || 'oogam';
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true, name: true } });
    if (!org) throw new ServiceUnavailableException('사이트 조직이 설정되지 않았습니다.');
    this.orgCache = { ...org, at: Date.now() };
    return org;
  }

  /** 게시됨 + 게시일 도래 + 미삭제 */
  private live(orgId: string, opts?: ReadOpts) {
    // 미리보기: 보관(ARCHIVED)·삭제 항목을 제외한 초안·검토·게시 항목 모두
    if (opts?.preview) return { organizationId: orgId, deletedAt: null, status: { not: 'ARCHIVED' as const } };
    return { organizationId: orgId, status: 'PUBLISHED' as const, deletedAt: null, publishedAt: { lte: new Date() } };
  }

  private async publishedPage(orgId: string, key: string, opts?: ReadOpts) {
    if (opts?.preview) {
      const draft = await this.prisma.websitePage.findFirst({
        where: { organizationId: orgId, key },
        select: { key: true, title: true, content: true, seoTitle: true, seoDescription: true, ogImageUrl: true, publishedAt: true, updatedAt: true },
      });
      if (!draft) return null;
      return {
        key: draft.key, title: draft.title, content: draft.content,
        seo: { title: draft.seoTitle, description: draft.seoDescription, ogImageUrl: draft.ogImageUrl },
        publishedAt: draft.publishedAt, updatedAt: draft.updatedAt,
      };
    }
    const page = await this.prisma.websitePage.findFirst({
      where: { organizationId: orgId, key, status: 'PUBLISHED', publishedContent: { not: Prisma.AnyNull } },
      select: { key: true, title: true, publishedContent: true, seoTitle: true, seoDescription: true, ogImageUrl: true, publishedAt: true, updatedAt: true },
    });
    if (!page) return null;
    return {
      key: page.key, title: page.title, content: page.publishedContent,
      seo: { title: page.seoTitle, description: page.seoDescription, ogImageUrl: page.ogImageUrl },
      publishedAt: page.publishedAt, updatedAt: page.updatedAt,
    };
  }

  async site(opts?: ReadOpts) {
    const org = await this.org();
    const [settings, home, media] = await Promise.all([
      this.publishedPage(org.id, 'site', opts), this.publishedPage(org.id, 'home', opts), this.publishedMedia(org.id, opts),
    ]);
    const footer = (settings?.content ?? null) as Record<string, unknown> | null;
    const siteSeo = settings?.seo;
    const homeSeo = home?.seo ?? { title: null, description: null, ogImageUrl: null };
    return {
      name: org.name,
      nav: this.nav(footer?.nav),
      cta: footer && typeof footer.headerCtaLabel === 'string' && typeof footer.headerCtaHref === 'string' && NAV_LINK_RE.test(footer.headerCtaHref)
        ? { label: footer.headerCtaLabel, href: footer.headerCtaHref }
        : null,
      footer,
      // 게시 콘텐츠가 참조하는 업로드 이미지의 대체 텍스트·원본 크기 (공개 화면 alt·레이아웃 안정용)
      media,
      // 사이트 기본 SEO(site 페이지) → 없으면 홈 SEO
      seo: {
        title: siteSeo?.title || homeSeo.title,
        description: siteSeo?.description || homeSeo.description,
        ogImageUrl: siteSeo?.ogImageUrl || homeSeo.ogImageUrl,
      },
    };
  }

  /**
   * 게시(미리보기면 초안 포함) 콘텐츠가 실제로 참조하는 업로드 이미지만 → { url: { alt, width, height } }.
   * 게시 전 콘텐츠에만 쓰인 이미지의 설명이 공개되지 않도록 참조 여부를 확인한다.
   */
  private async publishedMedia(orgId: string, opts?: ReadOpts): Promise<Record<string, { alt: string | null; width: number; height: number }>> {
    const media = await this.prisma.cmsMedia.findMany({
      where: { organizationId: orgId, deletedAt: null },
      select: { url: true, alt: true, width: true, height: true },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });
    if (!media.length) return {};
    const live = this.live(orgId, opts);
    const [pages, brands, items, posts, areas] = await Promise.all([
      this.prisma.websitePage.findMany({
        where: opts?.preview ? { organizationId: orgId } : { organizationId: orgId, status: 'PUBLISHED' },
        select: { publishedContent: true, content: !!opts?.preview, ogImageUrl: true },
      }),
      this.prisma.brand.findMany({ where: live, select: { logoUrl: true, imageUrl: true, images: true, description: true } }),
      this.prisma.portfolioItem.findMany({ where: live, select: { imageUrl: true, images: true, body: true } }),
      this.prisma.websitePost.findMany({ where: live, select: { coverImageUrl: true, images: true, content: true }, take: 5000 }),
      this.prisma.businessArea.findMany({ where: live, select: { imageUrl: true, images: true, body: true, content: true } }),
    ]);
    const used = new Set<string>();
    const add = (u: string | null | undefined) => u && used.add(u);
    for (const p of pages) {
      add(p.ogImageUrl);
      const json = JSON.stringify(opts?.preview ? (p as { content?: unknown }).content ?? null : p.publishedContent ?? null);
      for (const m of json.match(/https?:\/\/[^"\s\\)]+/g) ?? []) used.add(m);
    }
    // 추가 이미지(갤러리) [{ url, … }]
    const addImages = (v: unknown) => {
      if (Array.isArray(v)) for (const x of v) if (x && typeof x === 'object' && typeof (x as { url?: unknown }).url === 'string') add((x as { url: string }).url);
    };
    // 본문(마크다운) 속 그림 ![설명](주소)
    const addText = (t: string | null | undefined) => {
      for (const m of t?.match(/https?:\/\/[^"\s\\)]+/g) ?? []) used.add(m);
    };
    for (const b of brands) { add(b.logoUrl); add(b.imageUrl); addImages(b.images); addText(b.description); }
    for (const i of items) { add(i.imageUrl); addImages(i.images); addText(i.body); }
    for (const p of posts) { add(p.coverImageUrl); addImages(p.images); addText(JSON.stringify(p.content ?? null)); }
    for (const a of areas) { add(a.imageUrl); addImages(a.images); addText(a.body); addText(JSON.stringify(a.content ?? null)); }
    const out: Record<string, { alt: string | null; width: number; height: number }> = {};
    for (const m of media) if (used.has(m.url)) out[m.url] = { alt: m.alt, width: m.width, height: m.height };
    return out;
  }

  /** CMS 메뉴(site.nav) — 숨김 제외, 링크 형식 재검증. 비어 있으면 기본 메뉴 */
  private nav(raw: unknown): NavItem[] {
    if (!Array.isArray(raw)) return NAV;
    const items = raw
      .filter((x): x is { label?: unknown; href?: unknown; visible?: unknown } => !!x && typeof x === 'object')
      .filter((x) => x.visible !== false && typeof x.label === 'string' && x.label.trim() && typeof x.href === 'string' && NAV_LINK_RE.test(x.href))
      .map((x) => ({ label: (x.label as string).trim(), href: x.href as string }));
    return items.length ? items : NAV;
  }

  async page(key: string, opts?: ReadOpts) {
    const org = await this.org();
    const page = await this.publishedPage(org.id, key, opts);
    if (!page) throw new NotFoundException('페이지를 찾을 수 없습니다.');
    return page;
  }

  async home(opts?: ReadOpts) {
    const org = await this.org();
    const [page, businessAreas, brands, featured, news, publishedIds] = await Promise.all([
      this.publishedPage(org.id, 'home', opts),
      this.prisma.businessArea.findMany({ where: this.live(org.id, opts), select: areaPublic, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: 12 }),
      this.prisma.brand.findMany({ where: this.live(org.id, opts), select: brandPublic, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: 12 }),
      this.prisma.portfolioItem.findMany({
        where: { ...this.live(org.id, opts), featured: true },
        select: { ...portfolioPublic, body: false, brand: { select: brandRefPublic } },
        orderBy: [{ sortOrder: 'asc' }, { publishedAt: 'desc' }],
        take: 6,
      }),
      this.prisma.websitePost.findMany({
        where: { ...this.live(org.id, opts), type: { in: ['NEWS', 'INSIGHT'] } }, select: postListPublic, orderBy: { publishedAt: 'desc' }, take: 3,
      }),
      this.publishedBrandIds(org.id, opts),
    ]);
    return { page, businessAreas, brands, featured: featured.map((p) => this.maskBrand(p, publishedIds)), news };
  }

  /** 연결된 브랜드가 비공개면 브랜드 정보를 숨긴다 */
  private maskBrand<T extends { brand?: { id: string } | null }>(item: T, publishedBrandIds: Set<string>) {
    return { ...item, brand: item.brand && publishedBrandIds.has(item.brand.id) ? item.brand : null };
  }

  private async publishedBrandIds(orgId: string, opts?: ReadOpts) {
    const rows = await this.prisma.brand.findMany({ where: this.live(orgId, opts), select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }

  async businessAreas(opts?: ReadOpts) {
    const org = await this.org();
    return this.prisma.businessArea.findMany({ where: this.live(org.id, opts), select: areaPublic, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async businessArea(slug: string, opts?: ReadOpts) {
    const org = await this.org();
    const area = await this.prisma.businessArea.findFirst({ where: { ...this.live(org.id, opts), slug }, select: { ...areaPublic, body: true, content: true } });
    if (!area) throw new NotFoundException('사업 영역을 찾을 수 없습니다.');
    return area;
  }

  async brands(opts?: ReadOpts) {
    const org = await this.org();
    return this.prisma.brand.findMany({ where: this.live(org.id, opts), select: brandPublic, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async brand(slug: string, opts?: ReadOpts) {
    const org = await this.org();
    const brand = await this.prisma.brand.findFirst({ where: { ...this.live(org.id, opts), slug }, select: brandPublic });
    if (!brand) throw new NotFoundException('브랜드를 찾을 수 없습니다.');
    const portfolio = await this.prisma.portfolioItem.findMany({
      where: { ...this.live(org.id, opts), brandId: brand.id },
      select: { ...portfolioPublic, body: false },
      orderBy: [{ sortOrder: 'asc' }, { publishedAt: 'desc' }],
    });
    return { ...brand, portfolio };
  }

  async portfolio(q: PublicPortfolioQueryDto, opts?: ReadOpts) {
    const org = await this.org();
    const where: Prisma.PortfolioItemWhereInput = { ...this.live(org.id, opts), ...(q.featured ? { featured: q.featured === 'true' } : {}) };
    if (q.brand) where.brand = { ...this.live(org.id, opts), slug: q.brand };
    const [items, publishedIds] = await Promise.all([
      this.prisma.portfolioItem.findMany({
        where, select: { ...portfolioPublic, brand: { select: brandRefPublic } }, orderBy: [{ sortOrder: 'asc' }, { publishedAt: 'desc' }], take: 200,
      }),
      this.publishedBrandIds(org.id, opts),
    ]);
    return items.map((i) => this.maskBrand(i, publishedIds));
  }

  async posts(q: PublicPostsQueryDto, opts?: ReadOpts) {
    const org = await this.org();
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 12;
    const where: Prisma.WebsitePostWhereInput = { ...this.live(org.id, opts), type: q.type ? q.type : { in: ['NEWS', 'INSIGHT'] } };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.websitePost.findMany({ where, select: postListPublic, orderBy: { publishedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.websitePost.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /** 본문(body)은 저장된 텍스트 그대로 반환 — 서버에서 HTML 로 렌더링하지 않는다 */
  async post(type: PostType, slug: string, opts?: ReadOpts) {
    const org = await this.org();
    const post = await this.prisma.websitePost.findFirst({
      where: { ...this.live(org.id, opts), type, slug },
      select: { ...postListPublic, body: true, images: true, content: true, seoTitle: true, seoDescription: true },
    });
    if (!post) throw new NotFoundException('게시물을 찾을 수 없습니다.');
    return post;
  }

  async sitemap() {
    const org = await this.org();
    const [pages, brands, businessAreas, posts, portfolio] = await Promise.all([
      this.prisma.websitePage.findMany({ where: { organizationId: org.id, status: 'PUBLISHED', key: { not: 'site' } }, select: { key: true, updatedAt: true } }),
      this.prisma.brand.findMany({ where: this.live(org.id), select: { slug: true, updatedAt: true } }),
      this.prisma.businessArea.findMany({ where: this.live(org.id), select: { slug: true, updatedAt: true } }),
      this.prisma.websitePost.findMany({ where: this.live(org.id), select: { type: true, slug: true, updatedAt: true }, take: 5000 }),
      this.prisma.portfolioItem.findMany({ where: this.live(org.id), select: { slug: true, updatedAt: true }, take: 200 }),
    ]);
    return { pages, brands, businessAreas, posts, portfolio };
  }

  /** 문의 양식 정보: 서명 토큰(작성 시간 검사용)과 현재 개인정보 안내문 버전 */
  inquiryForm() {
    return { token: issueFormToken(), consentVersion: INQUIRY_CONSENT_VERSION, minFillSeconds: MIN_FILL_MS / 1000 };
  }

  /**
   * 공개 문의 접수. 원본 IP 는 저장하지 않고 솔트 해시만 저장.
   * 봇 의심(허니팟·너무 빠른 제출)은 성공처럼 응답하고 저장하지 않는다. 링크가 많은 문의는 스팸 상태로 저장(알림 없음).
   */
  async createInquiry(dto: CreateInquiryDto, meta: { ip: string; userAgent?: string }): Promise<{ ok: true }> {
    // 허니팟이 채워졌으면 봇으로 간주: 성공처럼 응답하고 저장하지 않음
    if (dto.website && dto.website.trim() !== '') {
      this.logger.warn('허니팟 필드가 채워진 문의를 폐기했습니다.');
      return { ok: true };
    }
    const token = verifyFormToken(dto.formToken);
    if (!token.ok) {
      throw new BadRequestException(
        token.reason === 'expired'
          ? '문의 양식이 만료되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.'
          : '문의 양식 정보가 올바르지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.',
      );
    }
    if (dto.consentVersion !== INQUIRY_CONSENT_VERSION) {
      throw new BadRequestException('개인정보 수집·이용 안내가 변경되었습니다. 페이지를 새로고침한 뒤 다시 동의해 주세요.');
    }
    if (token.ageMs < MIN_FILL_MS) {
      this.logger.warn('작성 시간이 너무 짧은 문의를 폐기했습니다.');
      return { ok: true };
    }
    const org = await this.org();
    const ipHash = meta.ip ? hashIp(meta.ip, loadConfig().ipHashSalt) : null;
    // 같은 IP(해시) 접수 제한 — 서버리스 인스턴스 간에도 동작하도록 DB 기준
    if (ipHash) {
      const recent = await this.prisma.contactInquiry.count({
        where: { organizationId: org.id, ipHash, createdAt: { gt: new Date(Date.now() - RATE_WINDOW_MS) } },
      });
      if (recent >= inquiryRateLimit()) throw new HttpException('문의가 너무 자주 접수되었습니다. 잠시 후 다시 시도해 주세요.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const spam = countLinks(dto.message) > MAX_LINKS;
    const inquiry = await this.prisma.contactInquiry.create({
      data: {
        organizationId: org.id,
        name: dto.name,
        email: dto.email.toLowerCase(),
        phone: dto.phone || null,
        company: dto.company || null,
        category: dto.category ?? 'GENERAL',
        message: dto.message,
        status: spam ? 'SPAM' : 'NEW',
        consentAt: new Date(),
        consentVersion: INQUIRY_CONSENT_VERSION,
        ipHash,
        userAgent: meta.userAgent?.slice(0, 255),
      },
      select: { id: true, category: true, company: true },
    });
    if (spam) return { ok: true };
    // 자동화에는 개인정보(이름·연락처·내용)를 넘기지 않는다
    this.automation?.emit(org.id, 'inquiry.received', { inquiryId: inquiry.id, category: inquiry.category, categoryLabel: CATEGORY_LABEL[inquiry.category] ?? inquiry.category, company: inquiry.company }, null);
    try {
      const recipients = await this.inquiries.handlerIds(org.id);
      await this.notify.send({
        organizationId: org.id,
        userIds: recipients,
        type: NotificationType.SYSTEM,
        // 알림에는 개인정보(이름·연락처·내용)를 담지 않는다
        title: '새 홈페이지 문의가 접수되었습니다.',
        body: `분류: ${CATEGORY_LABEL[inquiry.category] ?? inquiry.category}`,
        link: `/admin/cms/inquiries?id=${inquiry.id}`,
      });
    } catch (e) {
      this.logger.error(`문의 알림 발송 실패: ${(e as Error).message}`);
    }
    return { ok: true };
  }
}
