import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Database, EntityType, Prisma } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { extractText, sanitizeDoc } from '../../common/utils/tiptap';
import { DatabasesService } from './databases.service';

/** 템플릿 본문 최대 크기 (바이트) */
const MAX_BODY_BYTES = 512 * 1024;

/** 본문 JSON 검증·정화 → { content, contentText } */
export function normalizeBody(content: unknown): { content: Prisma.InputJsonObject; contentText: string } {
  if (Buffer.byteLength(JSON.stringify(content ?? null)) > MAX_BODY_BYTES) throw new PayloadTooLargeException('본문이 너무 큽니다.');
  const obj = content as { type?: unknown; content?: unknown } | null;
  if (!obj || obj.type !== 'doc' || (obj.content !== undefined && !Array.isArray(obj.content))) throw new BadRequestException('content: 올바른 문서 형식이 아닙니다.');
  const clean = sanitizeDoc(obj) as Prisma.InputJsonObject;
  return { content: clean, contentText: extractText(clean) };
}

/**
 * 데이터베이스 행 본문 페이지.
 * 행마다 문서(Page) 하나를 연결(pages.databaseRowId)해 문서 편집기·공동 편집·버전 기록을 그대로 쓴다.
 * 접근 권한은 EntityAccessService.pageLevel 이 데이터베이스 권한으로 판단한다 (문서 트리·문서 검색에는 나오지 않음).
 * 페이지는 처음 열 때(편집 권한자) 또는 본문이 있는 행 템플릿으로 만들 때 생성한다.
 */
@Injectable()
export class RowPagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dbs: DatabasesService,
    private readonly activity: ActivityService,
  ) {}

  async createInTx(tx: Prisma.TransactionClient, auth: AuthContext, db: Database, rowId: string, title: string, content?: unknown, icon?: string | null) {
    const body = content ? normalizeBody(content) : { content: { type: 'doc', content: [] } as Prisma.InputJsonObject, contentText: '' };
    return tx.page.create({
      data: {
        organizationId: auth.organizationId,
        workspaceId: db.workspaceId,
        databaseRowId: rowId,
        title: title.slice(0, 300),
        icon: icon ?? null,
        content: body.content,
        contentText: body.contentText,
        createdById: auth.userId,
        updatedById: auth.userId,
      },
      select: { id: true },
    });
  }

  /** 행 본문 페이지 조회(없으면 편집 권한자에게만 생성). 열람만 가능하고 아직 본문이 없으면 pageId=null */
  async ensure(auth: AuthContext, databaseId: string, rowId: string) {
    const db = await this.dbs.requireDb(auth, databaseId, 'view');
    const row = await this.prisma.databaseRow.findFirst({ where: { id: rowId, databaseId, deletedAt: null }, select: { id: true } });
    if (!row) throw new NotFoundException('행을 찾을 수 없습니다.');
    const existing = await this.prisma.page.findUnique({ where: { databaseRowId: rowId }, select: { id: true } });
    if (existing) return { pageId: existing.id, created: false };
    const canEdit = await this.dbs.canEdit(auth, databaseId);
    if (!canEdit || !auth.permissions.has('docs.write')) return { pageId: null, created: false };
    const props = await this.dbs.properties(databaseId);
    const titleProp = props.find((p) => p.type === 'TITLE');
    const titleCell = titleProp ? await this.prisma.databaseCell.findUnique({ where: { rowId_propertyId: { rowId, propertyId: titleProp.id } } }) : null;
    try {
      const page = await this.prisma.$transaction(async (tx) => {
        const p = await this.createInTx(tx, auth, db, rowId, titleCell ? String(titleCell.value) : '');
        await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE_ROW, entityId: rowId, action: 'row.page_created', actorId: auth.userId, changes: { databaseId, pageId: p.id } }, tx);
        return p;
      });
      return { pageId: page.id, created: true };
    } catch (e) {
      // 동시에 두 사람이 처음 연 경우 (databaseRowId 고유 제약)
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.page.findUnique({ where: { databaseRowId: rowId }, select: { id: true } });
        if (again) return { pageId: again.id, created: false };
      }
      throw e;
    }
  }
}
