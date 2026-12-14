import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { EntityType, PageShareLink } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { ActivityService } from '../../common/activity/activity.service';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hashPassword } from '../auth/password';
import { DocumentAccessService, LEVEL_RANK } from './document-access.service';
import { PublicLinkDto } from './dto/document-share.dto';

type Meta = { ip?: string; userAgent?: string };

/** 추측 불가능한 공개 링크 토큰 (256비트, URL 안전) */
export function newShareToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 공개 링크가 지금 유효한지 (취소·만료 아님) */
export function linkActive(l: Pick<PageShareLink, 'revokedAt' | 'expiresAt'> | null | undefined, now = new Date()): boolean {
  return !!l && !l.revokedAt && (!l.expiresAt || l.expiresAt.getTime() > now.getTime());
}

/**
 * 공개 웹 공유 링크 관리 (사내 쪽).
 * - 만들기·설정 변경: 문서 편집 권한(EDIT 이상) + docs.write + docs.share_public
 * - 취소: 문서 편집 권한(EDIT 이상) — 외부 공개는 누구든 편집자가 바로 내릴 수 있어야 한다
 * - 만들기·변경·취소는 감사 로그에 남는다.
 * 페이지당 유효한 링크는 하나. 취소하면 즉시 접근이 막히고, 다시 켜면 새 토큰이 발급된다(예전 주소는 계속 404).
 */
@Injectable()
export class DocumentPublicLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
    private readonly audit: AuditService,
    private readonly activity: ActivityService,
  ) {}

  private active(pageId: string) {
    return this.prisma.pageShareLink.findFirst({ where: { pageId, revokedAt: null }, orderBy: { createdAt: 'desc' } });
  }

  private present(l: PageShareLink | null, canManage: boolean, canPublish: boolean) {
    const base = { canManage, canPublish };
    if (!l) return { ...base, link: null };
    const active = linkActive(l);
    return {
      ...base,
      link: {
        id: l.id,
        // 토큰(주소)은 편집 권한자에게만 보여 준다
        token: canManage ? l.token : null,
        url: canManage ? `/s/${l.token}` : null,
        includeSubpages: l.includeSubpages,
        expiresAt: l.expiresAt,
        hasPassword: !!l.passwordHash,
        active,
        expired: !active && !l.revokedAt,
        viewCount: l.viewCount,
        lastViewedAt: l.lastViewedAt,
        createdAt: l.createdAt,
        createdById: l.createdById,
      },
    };
  }

  async get(auth: AuthContext, pageId: string) {
    const { level } = await this.docAccess.require(auth, pageId, 'view');
    const canManage = LEVEL_RANK[level] >= LEVEL_RANK.EDIT && auth.permissions.has('docs.write');
    return this.present(await this.active(pageId), canManage, canManage && auth.permissions.has('docs.share_public'));
  }

  private assertPublisher(auth: AuthContext, level: keyof typeof LEVEL_RANK) {
    if (LEVEL_RANK[level] < LEVEL_RANK.EDIT || !auth.permissions.has('docs.write')) throw new ForbiddenException('이 문서를 편집할 수 있는 사용자만 웹에 공개할 수 있습니다.');
    if (!auth.permissions.has('docs.share_public')) throw new ForbiddenException('문서를 외부에 공개할 권한(docs.share_public)이 없습니다.');
  }

  /** 공개 켜기 또는 설정 변경 (이미 켜져 있으면 같은 주소 유지) */
  async upsert(auth: AuthContext, pageId: string, dto: PublicLinkDto, meta: Meta) {
    const { page, level } = await this.docAccess.require(auth, pageId, 'view');
    this.assertPublisher(auth, level);
    if (page.isTemplate) throw new BadRequestException('템플릿 문서는 웹에 공개할 수 없습니다.');
    let expiresAt: Date | null | undefined;
    if (dto.expiresAt === null) expiresAt = null;
    else if (dto.expiresAt !== undefined) {
      expiresAt = new Date(dto.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) throw new BadRequestException('만료일은 현재 이후여야 합니다.');
    }
    let passwordHash: string | null | undefined;
    if (dto.password === null || dto.password === '') passwordHash = null;
    else if (dto.password !== undefined) passwordHash = await hashPassword(dto.password);

    const existing = await this.active(pageId);
    let link: PageShareLink;
    if (existing && linkActive(existing)) {
      link = await this.prisma.pageShareLink.update({
        where: { id: existing.id },
        data: { includeSubpages: dto.includeSubpages, expiresAt, passwordHash },
      });
      await this.audit.forUser(auth, 'page.public_link.updated', {
        entityType: 'page', entityId: pageId,
        metadata: { linkId: link.id, includeSubpages: link.includeSubpages, expiresAt: link.expiresAt, password: passwordHash === undefined ? 'unchanged' : passwordHash ? 'set' : 'removed' },
        ...meta,
      });
    } else {
      // 만료된 이전 링크는 취소 처리하고 새 토큰 발급
      if (existing) await this.prisma.pageShareLink.update({ where: { id: existing.id }, data: { revokedAt: new Date(), revokedById: auth.userId } });
      link = await this.prisma.pageShareLink.create({
        data: {
          organizationId: auth.organizationId,
          pageId,
          token: newShareToken(),
          includeSubpages: dto.includeSubpages ?? false,
          expiresAt: expiresAt ?? null,
          passwordHash: passwordHash ?? null,
          createdById: auth.userId,
        },
      });
      await this.audit.forUser(auth, 'page.public_link.created', {
        entityType: 'page', entityId: pageId,
        metadata: { linkId: link.id, title: page.title, includeSubpages: link.includeSubpages, expiresAt: link.expiresAt, password: !!link.passwordHash },
        ...meta,
      });
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.PAGE, entityId: pageId, action: 'page.published', actorId: auth.userId, changes: { includeSubpages: link.includeSubpages } });
    }
    return this.present(link, true, true);
  }

  /** 공개 중지 — 즉시 접근 차단 */
  async revoke(auth: AuthContext, pageId: string, meta: Meta) {
    const { level } = await this.docAccess.require(auth, pageId, 'view');
    if (LEVEL_RANK[level] < LEVEL_RANK.EDIT || !auth.permissions.has('docs.write')) throw new ForbiddenException('이 문서를 편집할 수 있는 사용자만 공개를 중지할 수 있습니다.');
    const rows = await this.prisma.pageShareLink.findMany({ where: { pageId, revokedAt: null }, select: { id: true } });
    if (!rows.length) return { ok: true, revoked: 0 };
    await this.prisma.pageShareLink.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { revokedAt: new Date(), revokedById: auth.userId } });
    await this.audit.forUser(auth, 'page.public_link.revoked', { entityType: 'page', entityId: pageId, metadata: { linkIds: rows.map((r) => r.id) }, ...meta });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.PAGE, entityId: pageId, action: 'page.unpublished', actorId: auth.userId });
    return { ok: true, revoked: rows.length };
  }
}
