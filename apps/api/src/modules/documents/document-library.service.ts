import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DocumentAccessService } from './document-access.service';

const RECENT_LIMIT = 20;
const FAVORITE_LIMIT = 100;
const POSITION_STEP = 1024;

export interface PageItem {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  workspaceId: string;
  updatedAt: Date;
}

/** 내 즐겨찾기 · 최근 본 문서 · 백링크 (모두 지금 열람 가능한 문서만 보여 준다) */
@Injectable()
export class DocumentLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
  ) {}

  private async visibleItems(auth: AuthContext, ids: string[]): Promise<Map<string, PageItem>> {
    if (!ids.length) return new Map();
    const { pages, level } = await this.docAccess.accessMap(auth);
    const out = new Map<string, PageItem>();
    for (const id of ids) {
      const p = pages.get(id);
      if (!p || p.deletedAt || !level(id)) continue;
      out.set(id, { id: p.id, title: p.title, icon: p.icon, parentId: p.parentId, workspaceId: p.workspaceId, updatedAt: p.updatedAt });
    }
    return out;
  }

  async favorites(auth: AuthContext) {
    const rows = await this.prisma.pageFavorite.findMany({ where: { userId: auth.userId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], take: FAVORITE_LIMIT });
    const items = await this.visibleItems(auth, rows.map((r) => r.pageId));
    return rows.map((r) => items.get(r.pageId)).filter(Boolean) as PageItem[];
  }

  async addFavorite(auth: AuthContext, pageId: string) {
    await this.docAccess.require(auth, pageId, 'view');
    const last = await this.prisma.pageFavorite.findFirst({ where: { userId: auth.userId }, orderBy: { position: 'desc' }, select: { position: true } });
    await this.prisma.pageFavorite.upsert({
      where: { userId_pageId: { userId: auth.userId, pageId } },
      update: {},
      create: { userId: auth.userId, pageId, position: (last?.position ?? 0) + POSITION_STEP },
    });
    return { favorite: true };
  }

  async removeFavorite(auth: AuthContext, pageId: string) {
    await this.prisma.pageFavorite.deleteMany({ where: { userId: auth.userId, pageId } });
    return { favorite: false };
  }

  async isFavorite(auth: AuthContext, pageId: string) {
    return (await this.prisma.pageFavorite.count({ where: { userId: auth.userId, pageId } })) > 0;
  }

  /** 즐겨찾기 순서 바꾸기: 전달한 순서대로 다시 매긴다 */
  async reorderFavorites(auth: AuthContext, pageIds: string[]) {
    const mine = await this.prisma.pageFavorite.findMany({ where: { userId: auth.userId }, select: { pageId: true } });
    const set = new Set(mine.map((m) => m.pageId));
    const ordered = pageIds.filter((id) => set.has(id));
    await this.prisma.$transaction(ordered.map((pageId, i) => this.prisma.pageFavorite.update({ where: { userId_pageId: { userId: auth.userId, pageId } }, data: { position: (i + 1) * POSITION_STEP } })));
    return this.favorites(auth);
  }

  async recordVisit(auth: AuthContext, pageId: string) {
    const now = new Date();
    await this.prisma.pageVisit.upsert({
      where: { userId_pageId: { userId: auth.userId, pageId } },
      update: { visitedAt: now, viewCount: { increment: 1 } },
      create: { userId: auth.userId, pageId, visitedAt: now },
    });
  }

  async recent(auth: AuthContext) {
    const rows = await this.prisma.pageVisit.findMany({ where: { userId: auth.userId }, orderBy: { visitedAt: 'desc' }, take: RECENT_LIMIT * 2 });
    const items = await this.visibleItems(auth, rows.map((r) => r.pageId));
    return rows
      .map((r) => {
        const it = items.get(r.pageId);
        return it ? { ...it, visitedAt: r.visitedAt } : null;
      })
      .filter(Boolean)
      .slice(0, RECENT_LIMIT);
  }

  /** 이 문서를 @문서 로 언급한 문서들 (내가 볼 수 있는 것만) */
  async backlinks(auth: AuthContext, pageId: string) {
    await this.docAccess.require(auth, pageId, 'view');
    const rows = await this.prisma.pageLink.findMany({ where: { targetId: pageId }, select: { sourceId: true }, take: 500 });
    const items = await this.visibleItems(auth, rows.map((r) => r.sourceId));
    return [...items.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }
}
