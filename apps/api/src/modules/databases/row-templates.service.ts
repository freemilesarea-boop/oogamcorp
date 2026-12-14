import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityType, Prisma } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DatabasesService } from './databases.service';
import { CreateTemplateDto, UpdateTemplateDto } from './dto/database.dto';
import { normalizeBody } from './row-pages.service';
import { RowsService } from './rows.service';

const MAX_TEMPLATES = 50;

/** 행 템플릿 (새 항목의 기본 속성 값 + 본문). 조회는 열람 권한, 변경은 데이터베이스 편집 권한 */
@Injectable()
export class RowTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dbs: DatabasesService,
    private readonly rows: RowsService,
    private readonly activity: ActivityService,
  ) {}

  async list(auth: AuthContext, databaseId: string) {
    await this.dbs.requireDb(auth, databaseId, 'view');
    return this.prisma.databaseTemplate.findMany({ where: { databaseId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  private async cells(auth: AuthContext, databaseId: string, raw: Record<string, unknown> | undefined) {
    const props = await this.dbs.properties(databaseId);
    const values = await this.rows.validateCells(auth, props, raw ?? {});
    return Object.fromEntries([...values].filter(([, v]) => v !== null)) as Prisma.InputJsonObject;
  }

  async create(auth: AuthContext, databaseId: string, dto: CreateTemplateDto) {
    await this.dbs.requireDb(auth, databaseId, 'edit');
    const count = await this.prisma.databaseTemplate.count({ where: { databaseId } });
    if (count >= MAX_TEMPLATES) throw new BadRequestException(`행 템플릿은 데이터베이스당 ${MAX_TEMPLATES}개까지 만들 수 있습니다.`);
    const cells = await this.cells(auth, databaseId, dto.cells);
    const content = dto.content ? normalizeBody(dto.content).content : undefined;
    const tpl = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.databaseTemplate.updateMany({ where: { databaseId }, data: { isDefault: false } });
      return tx.databaseTemplate.create({
        data: { databaseId, name: dto.name.trim(), icon: dto.icon ?? null, cells, content, isDefault: !!dto.isDefault, position: count, createdById: auth.userId },
      });
    });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: databaseId, action: 'template.created', actorId: auth.userId, changes: { name: tpl.name } });
    return tpl;
  }

  private async require(databaseId: string, id: string) {
    const tpl = await this.prisma.databaseTemplate.findFirst({ where: { id, databaseId } });
    if (!tpl) throw new NotFoundException('행 템플릿을 찾을 수 없습니다.');
    return tpl;
  }

  async update(auth: AuthContext, databaseId: string, id: string, dto: UpdateTemplateDto) {
    await this.dbs.requireDb(auth, databaseId, 'edit');
    await this.require(databaseId, id);
    const cells = dto.cells !== undefined ? await this.cells(auth, databaseId, dto.cells) : undefined;
    const content = dto.content === undefined ? undefined : dto.content === null ? Prisma.DbNull : normalizeBody(dto.content).content;
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.databaseTemplate.updateMany({ where: { databaseId, id: { not: id } }, data: { isDefault: false } });
      return tx.databaseTemplate.update({
        where: { id },
        data: { name: dto.name?.trim(), icon: dto.icon, cells, content, isDefault: dto.isDefault, position: dto.position },
      });
    });
  }

  async remove(auth: AuthContext, databaseId: string, id: string) {
    await this.dbs.requireDb(auth, databaseId, 'edit');
    const tpl = await this.require(databaseId, id);
    await this.prisma.databaseTemplate.delete({ where: { id } });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: databaseId, action: 'template.deleted', actorId: auth.userId, changes: { name: tpl.name } });
    return { ok: true };
  }
}
