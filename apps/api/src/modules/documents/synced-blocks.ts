import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, PayloadTooLargeException, Post, Put, Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsUUID, Min } from 'class-validator';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PrismaService } from '../../common/prisma/prisma.service';
import { extractText, sanitizeDoc } from '../../common/utils/tiptap';
import { DocumentAccessService, LEVEL_RANK } from './document-access.service';
import { assertUnlocked } from './page-lock';

const MAX_BYTES = 256 * 1024;

export class CreateSyncedBlockDto {
  /** 블록을 만드는 문서 (원본) */
  @IsUUID() pageId!: string;
  @IsOptional() @IsObject() content?: Record<string, unknown>;
}

export class SyncedBlockQueryDto {
  /** 블록이 들어 있는 문서 (이 문서 권한으로 판단) */
  @IsUUID() pageId!: string;
}

export class SaveSyncedBlockDto {
  @IsUUID() pageId!: string;
  @IsObject() content!: Record<string, unknown>;
  @Type(() => Number) @IsInt() @Min(1) baseVersion!: number;
}

/** 본문 JSON 에 이 동기화 블록 노드가 있는지 */
export function docHasSyncedBlock(content: unknown, syncId: string): boolean {
  let found = false;
  const walk = (n: unknown) => {
    if (found || !n || typeof n !== 'object') return;
    const obj = n as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (obj.type === 'syncedBlock' && obj.attrs?.syncId === syncId) {
      found = true;
      return;
    }
    if (Array.isArray(obj.content)) for (const c of obj.content) walk(c);
  };
  walk(content);
  return found;
}

/** 동기화 블록 노드를 내용으로 펼친다 (내보내기·공개 보기용, 한 단계만) */
export async function inlineSyncedBlocks(prisma: PrismaService, organizationId: string, content: unknown): Promise<unknown> {
  const ids = new Set<string>();
  const collect = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const obj = n as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (obj.type === 'syncedBlock' && typeof obj.attrs?.syncId === 'string') ids.add(obj.attrs.syncId);
    if (Array.isArray(obj.content)) for (const c of obj.content) collect(c);
  };
  collect(content);
  if (!ids.size) return content;
  const rows = await prisma.syncedBlock.findMany({ where: { id: { in: [...ids].slice(0, 100) }, organizationId }, select: { id: true, content: true } });
  const byId = new Map(rows.map((r) => [r.id, ((r.content as { content?: unknown[] } | null)?.content ?? []) as unknown[]]));
  const replace = (n: unknown): unknown[] => {
    if (!n || typeof n !== 'object') return [n];
    const obj = n as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (obj.type === 'syncedBlock') return byId.get(String(obj.attrs?.syncId)) ?? [];
    if (Array.isArray(obj.content)) return [{ ...obj, content: obj.content.flatMap(replace) }];
    return [obj];
  };
  return replace(content)[0];
}

/**
 * 동기화 블록: 내용은 synced_blocks 한 곳에 두고, 여러 문서의 syncedBlock 노드가 같은 내용을 보여 주고 편집한다.
 * 권한: 요청에 담긴 문서(pageId)에 실제로 그 노드가 있고(원본 문서는 항상 허용), 그 문서를 볼 수(편집은 편집할 수) 있어야 한다.
 * — 블록 id 만 알아서는 남의 블록을 읽을 수 없다.
 */
@Injectable()
export class SyncedBlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
  ) {}

  private normalize(content: unknown) {
    const doc = content ?? { type: 'doc', content: [{ type: 'paragraph' }] };
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_BYTES) throw new PayloadTooLargeException('동기화 블록이 너무 큽니다. 내용을 나누세요.');
    const obj = doc as { type?: unknown; content?: unknown };
    if (obj.type !== 'doc' || (obj.content !== undefined && !Array.isArray(obj.content))) throw new BadRequestException('올바른 블록 형식이 아닙니다.');
    if (docHasAnySynced(obj)) throw new BadRequestException('동기화 블록 안에 동기화 블록을 넣을 수 없습니다.');
    const clean = sanitizeDoc(obj) as Prisma.InputJsonObject;
    return { content: clean, contentText: extractText(clean, 20_000) };
  }

  private async load(auth: AuthContext, id: string, pageId: string, need: 'view' | 'edit') {
    const block = await this.prisma.syncedBlock.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!block) throw new NotFoundException('동기화 블록을 찾을 수 없습니다.');
    const { page, level } = await this.docAccess.require(auth, pageId, need === 'edit' ? 'edit' : 'view');
    if (page.id !== block.sourcePageId && !docHasSyncedBlock(page.content, id)) throw new NotFoundException('동기화 블록을 찾을 수 없습니다.');
    if (need === 'edit') assertUnlocked(page);
    return { block, page, level };
  }

  private async present(block: { id: string; content: unknown; version: number; updatedAt: Date; sourcePageId: string; updatedById: string | null }, canEdit: boolean, auth: AuthContext) {
    const [source, editor, refs] = await Promise.all([
      this.prisma.page.findUnique({ where: { id: block.sourcePageId }, select: { id: true, title: true, icon: true, workspaceId: true, createdById: true, visibility: true, parentId: true, organizationId: true, deletedAt: true } }),
      block.updatedById ? this.prisma.user.findUnique({ where: { id: block.updatedById }, select: { id: true, name: true } }) : null,
      // 이 블록을 담은 문서 수 (원본 포함) — 화면의 "N개 문서에서 동기화 중" 표시용
      this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "pages" WHERE "organizationId" = ${auth.organizationId}::uuid AND "deletedAt" IS NULL AND "content"::text LIKE ${`%"syncId": "${block.id}"%`}`
        .then((r) => Number(r[0]?.n ?? 0)).catch(() => null),
    ]);
    // 원본 문서 제목은 볼 수 있는 사람에게만
    const sourceVisible = source && !source.deletedAt && (await this.docAccess.level(auth, source));
    return {
      id: block.id,
      content: block.content,
      version: block.version,
      updatedAt: block.updatedAt,
      updatedBy: editor,
      canEdit,
      source: sourceVisible ? { id: source.id, title: source.title, icon: source.icon } : null,
      copies: refs,
    };
  }

  async create(auth: AuthContext, dto: CreateSyncedBlockDto) {
    const { page } = await this.docAccess.require(auth, dto.pageId, 'edit');
    assertUnlocked(page);
    const body = this.normalize(dto.content);
    const block = await this.prisma.syncedBlock.create({
      data: { organizationId: auth.organizationId, sourcePageId: page.id, content: body.content, contentText: body.contentText, createdById: auth.userId, updatedById: auth.userId },
    });
    return this.present(block, true, auth);
  }

  async get(auth: AuthContext, id: string, pageId: string) {
    const { block, page, level } = await this.load(auth, id, pageId, 'view');
    return this.present(block, LEVEL_RANK[level] >= LEVEL_RANK.EDIT && !page.lockedAt && auth.permissions.has('docs.write'), auth);
  }

  async save(auth: AuthContext, id: string, dto: SaveSyncedBlockDto) {
    await this.load(auth, id, dto.pageId, 'edit');
    const body = this.normalize(dto.content);
    const res = await this.prisma.syncedBlock.updateMany({
      where: { id, version: dto.baseVersion },
      data: { content: body.content, contentText: body.contentText, version: { increment: 1 }, updatedById: auth.userId },
    });
    if (!res.count) {
      const cur = await this.prisma.syncedBlock.findUnique({ where: { id }, select: { version: true } });
      throw new ConflictException({ statusCode: 409, message: '다른 곳에서 먼저 이 동기화 블록을 고쳤습니다. 최신 내용을 불러옵니다.', currentVersion: cur?.version });
    }
    const block = await this.prisma.syncedBlock.findUniqueOrThrow({ where: { id } });
    return { version: block.version, updatedAt: block.updatedAt };
  }
}

function docHasAnySynced(n: unknown): boolean {
  if (!n || typeof n !== 'object') return false;
  const obj = n as { type?: string; content?: unknown[] };
  if (obj.type === 'syncedBlock') return true;
  return Array.isArray(obj.content) && obj.content.some(docHasAnySynced);
}

@ApiTags('Documents')
@RequirePermissions('docs.read')
@Controller('synced-blocks')
export class SyncedBlocksController {
  constructor(private readonly blocks: SyncedBlocksService) {}

  @RequirePermissions('docs.read', 'docs.write')
  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateSyncedBlockDto) {
    return this.blocks.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: SyncedBlockQueryDto) {
    return this.blocks.get(u, id, q.pageId);
  }

  @RequirePermissions('docs.read', 'docs.write')
  @Put(':id')
  save(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveSyncedBlockDto) {
    return this.blocks.save(u, id, dto);
  }
}
