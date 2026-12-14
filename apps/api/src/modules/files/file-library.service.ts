import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DocumentAccessService, LEVEL_RANK } from '../documents/document-access.service';
import { fileCategory, mimesOfCategory } from './file-policy';
import { FileLibraryQueryDto } from './files.dto';
import { BLOCKED_SCAN, FilesService, presentFile } from './files.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 파일 모아보기 (문서 트리·워크스페이스 단위) + 편집기 블록용 일괄 상태 조회.
 * 문서 접근 규칙은 DocumentAccessService.accessMap(일괄 계산) 을 그대로 사용한다.
 */
@Injectable()
export class FileLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
    private readonly files: FilesService,
  ) {}

  async library(auth: AuthContext, q: FileLibraryQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const map = await this.docAccess.accessMap(auth, q.workspaceId ? { workspaceId: q.workspaceId } : {});
    const visible = (id: string) => {
      const p = map.pages.get(id);
      return !!p && !p.deletedAt && !!map.level(id);
    };
    let pageIds: string[];
    if (q.pageId) {
      if (!visible(q.pageId)) return paginated([], 0, page, pageSize);
      pageIds = [q.pageId, ...DocumentAccessService.descendants(map.pages, q.pageId, (p) => !p.deletedAt)].filter(visible);
    } else {
      pageIds = [...map.pages.keys()].filter(visible);
    }
    if (!pageIds.length) return paginated([], 0, page, pageSize);

    const where: Prisma.FileWhereInput = {
      organizationId: auth.organizationId,
      deletedAt: null,
      targetType: 'PAGE',
      targetId: { in: pageIds },
      ...(q.type ? { mimeType: { in: mimesOfCategory(q.type) } } : {}),
      ...(q.uploadedById ? { uploadedById: q.uploadedById } : {}),
      ...(q.q ? { originalName: { contains: q.q, mode: 'insensitive' as const } } : {}),
    };
    const sortField = ['createdAt', 'originalName', 'size', 'downloadCount'].includes(q.sort ?? '') ? q.sort! : 'createdAt';
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.file.findMany({ where, skip, take, orderBy: [{ [sortField]: q.order ?? 'desc' }, { id: 'asc' }] }),
      this.prisma.file.count({ where }),
      this.prisma.file.aggregate({ where, _sum: { size: true } }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.uploadedById))] } }, select: { id: true, name: true } });
    const userBy = new Map(users.map((u) => [u.id, u]));
    const canWrite = auth.permissions.has('files.write');
    const items = rows.map((r) => {
      const p = r.targetId ? map.pages.get(r.targetId) : undefined;
      const level = r.targetId ? map.level(r.targetId) : null;
      return {
        ...presentFile(r),
        category: fileCategory(r.detectedMime ?? r.mimeType),
        lastDownloadedAt: r.lastDownloadedAt,
        uploadedBy: userBy.get(r.uploadedById) ?? null,
        page: p ? { id: p.id, title: p.title, icon: p.icon } : null,
        canDelete: canWrite && (r.uploadedById === auth.userId || (!!level && LEVEL_RANK[level] >= LEVEL_RANK.EDIT)),
      };
    });
    return { ...paginated(items, total, page, pageSize), totalSize: sum._sum.size ?? 0 };
  }

  /**
   * 편집기 블록용 일괄 상태: ok / deleted / blocked(검사 미완료·감염) / missing(없음·권한 없음).
   * 존재 여부를 숨기기 위해 권한 없는 파일은 missing 으로만 응답한다.
   */
  async batch(auth: AuthContext, idsRaw: string) {
    const ids = [...new Set(idsRaw.split(',').map((s) => s.trim()).filter(Boolean))];
    if (ids.length > 100) throw new BadRequestException('한 번에 100개까지 조회할 수 있습니다.');
    if (ids.some((i) => !UUID.test(i))) throw new BadRequestException('잘못된 파일 ID 입니다.');
    const rows = ids.length ? await this.prisma.file.findMany({ where: { id: { in: ids }, organizationId: auth.organizationId } }) : [];
    const by = new Map(rows.map((r) => [r.id, r]));
    const targetMemo = new Map<string, boolean>();
    const canView = async (r: (typeof rows)[number]) => {
      if (!auth.permissions.has('files.read')) return false;
      if (r.uploadedById === auth.userId) return true;
      if (!r.targetType || !r.targetId) return false;
      const k = `${r.targetType}:${r.targetId}`;
      if (!targetMemo.has(k)) targetMemo.set(k, await this.files.canView(auth, { ...r, deletedAt: null }));
      return targetMemo.get(k)!;
    };
    const out: Record<string, { status: 'ok' | 'deleted' | 'blocked' | 'missing'; name?: string; size?: number; mime?: string }> = {};
    for (const id of ids) {
      const r = by.get(id);
      if (!r) {
        out[id] = { status: 'missing' };
        continue;
      }
      // 삭제된 파일: 업로더 본인 또는 대상 열람 가능하면 "삭제됨" 을 알려 준다
      const viewable = await canView(r);
      if (!viewable) out[id] = { status: 'missing' };
      else if (r.deletedAt) out[id] = { status: 'deleted', name: r.originalName };
      else out[id] = { status: BLOCKED_SCAN.includes(r.scanStatus) ? 'blocked' : 'ok', name: r.originalName, size: r.size, mime: r.detectedMime ?? r.mimeType };
    }
    return out;
  }
}
