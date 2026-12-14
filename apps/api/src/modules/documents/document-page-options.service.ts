import { ForbiddenException, Injectable } from '@nestjs/common';
import { EntityType, Prisma } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DocumentAccessService, LEVEL_RANK } from './document-access.service';
import { PageOptionsDto } from './dto/document-share.dto';

type Meta = { ip?: string; userAgent?: string };
const userSummary = { select: { id: true, name: true, email: true, avatarUrl: true } } as const;

/**
 * 페이지 옵션(전체 너비·작은 글씨·잠금)과 페이지 정보(조회 수·최근 본 사람·마지막 편집).
 * 옵션 변경은 편집 권한(EDIT 이상 + docs.write) 필요. 잠금 해제도 편집 권한자만 할 수 있다.
 * 잠금은 REST 저장·동기화·버전 복원·제목 변경·공동 편집 서버 연결에서 서버가 강제한다(page-lock.ts).
 */
@Injectable()
export class DocumentPageOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
    private readonly audit: AuditService,
    private readonly activity: ActivityService,
  ) {}

  async setOptions(auth: AuthContext, pageId: string, dto: PageOptionsDto, meta: Meta) {
    const { page, level } = await this.docAccess.require(auth, pageId, 'view');
    if (LEVEL_RANK[level] < LEVEL_RANK.EDIT || !auth.permissions.has('docs.write')) throw new ForbiddenException('이 문서를 편집할 수 있는 사용자만 페이지 옵션을 바꿀 수 있습니다.');
    const data: Prisma.PageUncheckedUpdateInput = {};
    if (dto.fullWidth !== undefined) data.fullWidth = dto.fullWidth;
    if (dto.smallText !== undefined) data.smallText = dto.smallText;
    const lockChange = dto.locked !== undefined && dto.locked !== !!page.lockedAt;
    if (lockChange) {
      data.lockedAt = dto.locked ? new Date() : null;
      data.lockedById = dto.locked ? auth.userId : null;
    }
    // 옵션 변경은 본문 수정이 아니므로 version 은 그대로 (updatedAt 만 갱신)
    const updated = Object.keys(data).length
      ? await this.prisma.page.update({ where: { id: pageId }, data, select: { id: true, fullWidth: true, smallText: true, lockedAt: true, lockedById: true } })
      : { id: page.id, fullWidth: page.fullWidth, smallText: page.smallText, lockedAt: page.lockedAt, lockedById: page.lockedById };
    if (lockChange) {
      await this.audit.forUser(auth, dto.locked ? 'page.locked' : 'page.unlocked', { entityType: 'page', entityId: pageId, metadata: { title: page.title }, ...meta });
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.PAGE, entityId: pageId, action: dto.locked ? 'page.locked' : 'page.unlocked', actorId: auth.userId });
    }
    const lockedBy = updated.lockedById ? await this.prisma.user.findUnique({ where: { id: updated.lockedById }, ...userSummary }) : null;
    return { ...updated, lockedBy };
  }

  /** 페이지 정보: 조회 수(누적)·본 사람 수·최근 본 사람·작성/마지막 편집 */
  async info(auth: AuthContext, pageId: string) {
    const { page } = await this.docAccess.require(auth, pageId, 'view');
    const [agg, recent, comments, children] = await Promise.all([
      this.prisma.pageVisit.aggregate({ where: { pageId }, _sum: { viewCount: true }, _count: { _all: true } }),
      this.prisma.pageVisit.findMany({ where: { pageId }, orderBy: { visitedAt: 'desc' }, take: 10, select: { userId: true, visitedAt: true, viewCount: true } }),
      this.prisma.comment.count({ where: { organizationId: auth.organizationId, targetType: 'PAGE', targetId: pageId, deletedAt: null } }),
      this.prisma.page.count({ where: { parentId: pageId, deletedAt: null } }),
    ]);
    const ids = [...new Set([page.createdById, page.updatedById, page.lockedById, ...recent.map((r) => r.userId)].filter(Boolean) as string[])];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, ...userSummary });
    const u = new Map(users.map((x) => [x.id, x]));
    const text = page.contentText ?? '';
    return {
      views: agg._sum.viewCount ?? 0,
      viewers: agg._count._all,
      recentViewers: recent.map((r) => ({ user: u.get(r.userId) ?? null, visitedAt: r.visitedAt, views: r.viewCount })).filter((r) => r.user),
      createdAt: page.createdAt,
      createdBy: u.get(page.createdById) ?? null,
      updatedAt: page.updatedAt,
      updatedBy: page.updatedById ? u.get(page.updatedById) ?? null : null,
      lockedAt: page.lockedAt,
      lockedBy: page.lockedById ? u.get(page.lockedById) ?? null : null,
      version: page.version,
      characters: text.replace(/\s/g, '').length,
      words: text.split(/\s+/).filter(Boolean).length,
      comments,
      children,
    };
  }
}
