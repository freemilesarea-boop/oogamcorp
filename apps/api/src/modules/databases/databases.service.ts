import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Database, DatabaseProperty, DbPropertyType, EntityType, Prisma } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { orderByArg, pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EntityAccessService } from '../access/entity-access.service';
import {
  CreateDatabaseDto, CreatePropertyDto, CreateViewDto, DatabaseQueryDto, UpdateDatabaseDto, UpdatePropertyDto, UpdateViewDto, ViewPreferenceDto,
} from './dto/database.dto';
import { ComputedService } from './computed.service';
import { COMPUTED_TYPES } from './formula/computed';
import { sanitizeViewConfig, validateViewConfig } from './query';
import { assertSupportedType, cfg, convertValue, normalizeConfig, type PropertyConfig } from './schema';
import { applyBuiltinTemplate, builtinTemplate, VIEW_NAMES } from './templates';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const REF_TYPES: DbPropertyType[] = ['PERSON', 'FILE', 'RELATION'];

/** 데이터베이스·속성·뷰 관리. 모든 접근은 EntityAccessService.can(DATABASE) 기준 */
@Injectable()
export class DatabasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entityAccess: EntityAccessService,
    private readonly activity: ActivityService,
    private readonly audit: AuditService,
    private readonly computed: ComputedService,
  ) {}

  /** 데이터베이스 조회 + 접근 확인 (열람 불가 시 404 로 존재 은닉, 편집 불가 시 403) */
  async requireDb(auth: AuthContext, id: string, need: 'view' | 'edit'): Promise<Database> {
    const db = await this.prisma.database.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!db || !(await this.entityAccess.can(auth, 'DATABASE', id, 'view'))) throw new NotFoundException('데이터베이스를 찾을 수 없습니다.');
    if (need === 'edit' && !(await this.entityAccess.can(auth, 'DATABASE', id, 'edit'))) {
      throw new ForbiddenException('데이터베이스 편집 권한이 없습니다.');
    }
    return db;
  }

  canEdit(auth: AuthContext, id: string) {
    return this.entityAccess.can(auth, 'DATABASE', id, 'edit');
  }

  /** 속성 목록 (수식·롤업은 최신 결과 타입·오류가 config 에 반영됨) */
  async properties(databaseId: string, tx: Prisma.TransactionClient = this.prisma) {
    return this.computed.annotateProps(await this.computed.rawProps(databaseId, tx));
  }

  async grantedDatabaseIds(auth: AuthContext): Promise<string[]> {
    const grants = await this.prisma.resourceGrant.findMany({
      where: {
        organizationId: auth.organizationId,
        resourceType: 'DATABASE',
        OR: [{ userId: auth.userId }, ...(auth.departmentId ? [{ departmentId: auth.departmentId }] : [])],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
      },
      select: { resourceId: true },
    });
    return grants.map((g) => g.resourceId);
  }

  /** EntityAccessService.can(DATABASE) 와 동일한 열람 조건 (워크스페이스 구성원 또는 명시 부여) */
  async visibleWhere(auth: AuthContext): Promise<Prisma.DatabaseWhereInput> {
    const [granted, hidden] = await Promise.all([this.grantedDatabaseIds(auth), this.entityAccess.hiddenDatabaseIds(auth)]);
    return {
      organizationId: auth.organizationId,
      deletedAt: null,
      OR: [
        { workspace: { members: { some: { userId: auth.userId } } } },
        ...(granted.length ? [{ id: { in: granted } }] : []),
      ],
      // 소속 문서를 볼 수 없는 데이터베이스 제외
      ...(hidden.length ? { id: { notIn: hidden } } : {}),
    };
  }

  /** 소속 문서 확인: 편집 권한이 있는 일반 문서여야 한다. 반환: 문서 */
  private async requireParentPage(auth: AuthContext, pageId: string) {
    const page = await this.prisma.page.findFirst({ where: { id: pageId, organizationId: auth.organizationId, deletedAt: null } });
    const lvl = page ? await this.entityAccess.pageLevel(auth, page) : null;
    if (!page || !lvl) throw new NotFoundException('문서를 찾을 수 없습니다.');
    if (lvl !== 'EDIT' && lvl !== 'FULL') throw new ForbiddenException('이 문서를 편집할 권한이 없습니다.');
    if (page.isTemplate) throw new BadRequestException('템플릿 문서에는 데이터베이스를 넣을 수 없습니다.');
    return page;
  }

  // ───────────── Databases ─────────────
  async list(auth: AuthContext, q: DatabaseQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where: Prisma.DatabaseWhereInput = {
      AND: [
        await this.visibleWhere(auth),
        q.workspaceId ? { workspaceId: q.workspaceId } : {},
        q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {},
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.database.findMany({
        where,
        skip,
        take,
        orderBy: orderByArg(q, ['createdAt', 'updatedAt', 'name'] as const, 'updatedAt'),
        include: {
          workspace: { select: { id: true, name: true } },
          _count: { select: { rows: { where: { deletedAt: null } }, properties: true } },
        },
      }),
      this.prisma.database.count({ where }),
    ]);
    return paginated(
      items.map(({ _count, ...d }) => ({ ...d, rowCount: _count.rows, propertyCount: _count.properties })),
      total,
      page,
      pageSize,
    );
  }

  async create(auth: AuthContext, dto: CreateDatabaseDto) {
    const parent = dto.parentPageId ? await this.requireParentPage(auth, dto.parentPageId) : null;
    if (parent && dto.workspaceId && dto.workspaceId !== parent.workspaceId) throw new BadRequestException('소속 문서와 다른 워크스페이스입니다.');
    const workspaceId = parent?.workspaceId ?? dto.workspaceId;
    const ws = workspaceId
      ? await this.prisma.workspace.findFirst({ where: { id: workspaceId, organizationId: auth.organizationId } })
      : await this.prisma.workspace.findFirst({ where: { organizationId: auth.organizationId, isDefault: true } });
    if (!ws) throw new BadRequestException('워크스페이스를 찾을 수 없습니다.');
    const builtin = dto.template ? builtinTemplate(dto.template) : null;
    if (dto.template && !builtin) throw new BadRequestException('template: 존재하지 않는 데이터베이스 템플릿입니다.');
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ws.id, userId: auth.userId } } });
    if (!member || member.role === 'VIEWER') throw new ForbiddenException('이 워크스페이스에 데이터베이스를 만들 권한이 없습니다.');
    return this.prisma.$transaction(async (tx) => {
      const db = await tx.database.create({
        data: {
          organizationId: auth.organizationId,
          workspaceId: ws.id,
          name: dto.name,
          description: dto.description ?? builtin?.description,
          icon: dto.icon ?? builtin?.icon,
          parentPageId: parent?.id ?? null,
          isInline: !!parent && !!dto.isInline,
          createdById: auth.userId,
        },
      });
      if (builtin) await applyBuiltinTemplate(tx, db.id, builtin, auth.userId, dto.viewType);
      else {
        await tx.databaseProperty.create({ data: { databaseId: db.id, name: '이름', type: 'TITLE', isPrimary: true, position: 0 } });
        const viewType = dto.viewType ?? 'TABLE';
        // 보드·캘린더 등은 바로 쓸 수 있게 기본 속성을 함께 만든다
        let config: Record<string, unknown> = {};
        if (viewType === 'BOARD') {
          const st = await tx.databaseProperty.create({ data: { databaseId: db.id, name: '상태', type: 'STATUS', position: 1, config: json(normalizeConfig('STATUS', {})) } });
          config = { groupBy: st.id };
        } else if (viewType === 'CALENDAR' || viewType === 'TIMELINE') {
          const dp = await tx.databaseProperty.create({ data: { databaseId: db.id, name: '날짜', type: 'DATE', position: 1, config: {} } });
          config = { datePropertyId: dp.id };
        }
        if (viewType !== 'TABLE') await tx.databaseView.create({ data: { databaseId: db.id, name: VIEW_NAMES[viewType], type: viewType, position: 0, config: json(config) } });
        await tx.databaseView.create({ data: { databaseId: db.id, name: '표', type: 'TABLE', position: viewType === 'TABLE' ? 0 : 1, config: {} } });
      }
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: db.id, action: 'database.created', actorId: auth.userId, changes: { name: dto.name, parentPageId: parent?.id, template: dto.template } }, tx);
      await this.audit.forUser(auth, 'database.created', { entityType: 'database', entityId: db.id }, tx);
      return db;
    });
  }

  async get(auth: AuthContext, id: string) {
    const db = await this.requireDb(auth, id, 'view');
    const [properties, views, rowCount, canEdit, workspace, parentPage] = await Promise.all([
      this.properties(id),
      this.listViews(auth, id, true),
      this.prisma.databaseRow.count({ where: { databaseId: id, deletedAt: null } }),
      this.entityAccess.can(auth, 'DATABASE', id, 'edit'),
      this.prisma.workspace.findUnique({ where: { id: db.workspaceId }, select: { id: true, name: true } }),
      // 소속 문서 (열람 권한 확인은 requireDb 에서 이미 함께 됨)
      db.parentPageId ? this.prisma.page.findUnique({ where: { id: db.parentPageId }, select: { id: true, title: true, icon: true } }) : null,
    ]);
    return { ...db, workspace, parentPage, properties, views, rowCount, access: { canEdit } };
  }

  async update(auth: AuthContext, id: string, dto: UpdateDatabaseDto) {
    const before = await this.requireDb(auth, id, 'edit');
    const data: { name?: string; description?: string | null; icon?: string | null; parentPageId?: string | null; isInline?: boolean } = { name: dto.name, description: dto.description, icon: dto.icon };
    if (dto.parentPageId !== undefined && dto.parentPageId !== before.parentPageId) {
      if (dto.parentPageId) {
        const page = await this.requireParentPage(auth, dto.parentPageId);
        if (page.workspaceId !== before.workspaceId) throw new BadRequestException('다른 워크스페이스의 문서로는 옮길 수 없습니다.');
      }
      data.parentPageId = dto.parentPageId;
      // 다른 문서로 옮기면 인라인 블록이 아닌 전체 페이지 데이터베이스가 된다
      data.isInline = false;
    }
    const changes = ActivityService.diff(before as unknown as Record<string, unknown>, data);
    const updated = await this.prisma.database.update({ where: { id }, data });
    if (Object.keys(changes).length) {
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: id, action: 'database.updated', actorId: auth.userId, changes });
    }
    return updated;
  }

  async remove(auth: AuthContext, id: string) {
    await this.requireDb(auth, id, 'edit');
    await this.prisma.database.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: id, action: 'database.deleted', actorId: auth.userId });
    await this.audit.forUser(auth, 'database.deleted', { entityType: 'database', entityId: id });
    return { ok: true };
  }

  /** 휴지통: 편집할 수 있었던(워크스페이스 구성원·편집 부여 — EntityAccessService 와 같은 기준) 삭제된 데이터베이스 */
  async trash(auth: AuthContext) {
    if (!auth.permissions.has('databases.write')) return [];
    const granted = await this.prisma.resourceGrant.findMany({
      where: {
        organizationId: auth.organizationId, resourceType: 'DATABASE', access: { in: ['EDIT', 'FULL'] },
        OR: [{ userId: auth.userId }, ...(auth.departmentId ? [{ departmentId: auth.departmentId }] : [])],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
      },
      select: { resourceId: true },
    });
    const hidden = await this.entityAccess.hiddenDatabaseIds(auth, { need: 'edit', deleted: true });
    const items = await this.prisma.database.findMany({
      where: {
        organizationId: auth.organizationId,
        deletedAt: { not: null },
        ...(hidden.length ? { id: { notIn: hidden } } : {}),
        OR: [
          { workspace: { members: { some: { userId: auth.userId } } } },
          ...(granted.length ? [{ id: { in: granted.map((g) => g.resourceId) } }] : []),
        ],
      },
      orderBy: { deletedAt: 'desc' },
      take: 200,
      include: { workspace: { select: { id: true, name: true } }, _count: { select: { rows: { where: { deletedAt: null } } } } },
    });
    return items.map(({ _count, ...d }) => ({ id: d.id, name: d.name, icon: d.icon, workspace: d.workspace, deletedAt: d.deletedAt, rowCount: _count.rows }));
  }

  async restore(auth: AuthContext, id: string) {
    const list = await this.trash(auth);
    if (!list.some((d) => d.id === id)) throw new NotFoundException('휴지통에서 데이터베이스를 찾을 수 없습니다.');
    await this.prisma.database.update({ where: { id }, data: { deletedAt: null } });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: id, action: 'database.restored', actorId: auth.userId });
    await this.audit.forUser(auth, 'database.restored', { entityType: 'database', entityId: id });
    return { ok: true };
  }

  activityLog(auth: AuthContext, id: string) {
    return this.requireDb(auth, id, 'view').then(() => this.activity.list(auth.organizationId, EntityType.DATABASE, id));
  }

  // ───────────── Properties ─────────────
  private async assertRelationTarget(auth: AuthContext, config: PropertyConfig) {
    if (!config.targetDatabaseId) return;
    const target = await this.prisma.database.findFirst({ where: { id: config.targetDatabaseId, organizationId: auth.organizationId, deletedAt: null } });
    if (!target || !(await this.entityAccess.can(auth, 'DATABASE', target.id, 'view'))) {
      throw new BadRequestException('config.targetDatabaseId: 같은 조직의 접근 가능한 데이터베이스만 연결할 수 있습니다.');
    }
  }

  async createProperty(auth: AuthContext, databaseId: string, dto: CreatePropertyDto) {
    await this.requireDb(auth, databaseId, 'edit');
    assertSupportedType(dto.type);
    if (dto.type === 'TITLE') throw new BadRequestException('제목(TITLE) 속성은 데이터베이스당 하나만 존재할 수 있습니다.');
    let config = normalizeConfig(dto.type, dto.config);
    await this.assertRelationTarget(auth, config);
    const name = dto.name.trim();
    if (COMPUTED_TYPES.includes(dto.type)) {
      config = (await this.computed.validate(auth, await this.computed.rawProps(databaseId), { id: '__new__', name, type: dto.type, config })) as PropertyConfig;
    }
    const dup = await this.prisma.databaseProperty.count({ where: { databaseId, name } });
    if (dup) throw new BadRequestException('같은 이름의 속성이 이미 있습니다.');
    const max = await this.prisma.databaseProperty.aggregate({ where: { databaseId }, _max: { position: true } });
    const prop = await this.prisma.databaseProperty.create({
      data: { databaseId, name, type: dto.type, config: json(config), position: dto.position ?? (max._max.position ?? 0) + 1 },
    });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: databaseId, action: 'property.created', actorId: auth.userId, changes: { name, type: dto.type } });
    await this.computed.refresh(databaseId);
    return (await this.properties(databaseId)).find((x) => x.id === prop.id) ?? prop;
  }

  /**
   * 속성 수정. 타입 변경 시 트랜잭션 안에서 기존 셀을 새 타입으로 변환하고,
   * 변환할 수 없는 셀은 지운다. 선택 옵션 삭제 시 해당 옵션을 참조하는 셀도 정리한다.
   */
  async updateProperty(auth: AuthContext, databaseId: string, propertyId: string, dto: UpdatePropertyDto) {
    await this.requireDb(auth, databaseId, 'edit');
    const prop = await this.prisma.databaseProperty.findFirst({ where: { id: propertyId, databaseId } });
    if (!prop) throw new NotFoundException('속성을 찾을 수 없습니다.');
    const typeChanged = !!dto.type && dto.type !== prop.type;
    if (typeChanged) {
      if (prop.type === 'TITLE') throw new BadRequestException('제목(TITLE) 속성의 타입은 변경할 수 없습니다.');
      if (dto.type === 'TITLE') throw new BadRequestException('제목(TITLE) 속성은 데이터베이스당 하나만 존재할 수 있습니다.');
      assertSupportedType(dto.type!);
    }
    const newType = dto.type ?? prop.type;
    const prevConfig = cfg(prop);
    let newConfig: PropertyConfig;
    if (dto.config !== undefined) newConfig = normalizeConfig(newType, dto.config);
    else if (typeChanged) {
      // SELECT ↔ MULTI_SELECT 는 옵션 유지, 그 외에는 기본 설정
      const optTypes: DbPropertyType[] = ['SELECT', 'MULTI_SELECT', 'STATUS'];
      const carry = optTypes.includes(newType) && optTypes.includes(prop.type) && prevConfig.options?.length
        ? { options: prevConfig.options.map(({ group, ...o }) => (newType === 'STATUS' ? { ...o, group: group ?? 'todo' } : o)) }
        : {};
      newConfig = normalizeConfig(newType, carry as Record<string, unknown>);
    } else newConfig = prevConfig;
    await this.assertRelationTarget(auth, newConfig);
    const renamed = !!dto.name && dto.name.trim() !== prop.name;
    if (renamed) {
      const dup = await this.prisma.databaseProperty.count({ where: { databaseId, name: dto.name!.trim(), id: { not: propertyId } } });
      if (dup) throw new BadRequestException('같은 이름의 속성이 이미 있습니다.');
    }
    if (COMPUTED_TYPES.includes(newType)) {
      const others = await this.computed.rawProps(databaseId);
      newConfig = (await this.computed.validate(auth, others, { id: propertyId, name: dto.name?.trim() ?? prop.name, type: newType, config: newConfig })) as PropertyConfig;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (renamed) await this.computed.renameInFormulas(tx, databaseId, prop.name, dto.name!.trim());
      let converted = 0;
      let cleared = 0;
      const cells = await tx.databaseCell.findMany({ where: { propertyId } });
      if (typeChanged) {
        const options = [...(newConfig.options ?? [])];
        const ensureOption = (name: string) => {
          const n = name.trim().slice(0, 100);
          if (!n) return undefined;
          const found = options.find((o) => o.name === n);
          if (found) return found.id;
          if (options.length >= 200) return undefined;
          const id = Math.random().toString(36).slice(2, 10);
          options.push(newType === 'STATUS' ? { id, name: n, color: 'gray', group: 'todo' } : { id, name: n, color: 'gray' });
          return id;
        };
        for (const cell of cells) {
          const next = REF_TYPES.includes(prop.type) ? undefined : convertValue(cell.value, prop, { type: newType, config: newConfig }, ensureOption);
          if (next === undefined) {
            await tx.databaseCell.delete({ where: { id: cell.id } });
            cleared += 1;
          } else {
            await tx.databaseCell.update({ where: { id: cell.id }, data: { value: next } });
            converted += 1;
          }
        }
        if (newType === 'SELECT' || newType === 'MULTI_SELECT' || newType === 'STATUS') newConfig = { ...newConfig, options };
      } else if (dto.config !== undefined) {
        if (newType === 'SELECT' || newType === 'MULTI_SELECT' || newType === 'STATUS') {
          const valid = new Set((newConfig.options ?? []).map((o) => o.id));
          for (const cell of cells) {
            if (newType !== 'MULTI_SELECT' && !valid.has(cell.value as string)) {
              await tx.databaseCell.delete({ where: { id: cell.id } });
              cleared += 1;
            } else if (newType === 'MULTI_SELECT' && Array.isArray(cell.value)) {
              const kept = (cell.value as string[]).filter((v) => valid.has(v));
              if (kept.length === 0) {
                await tx.databaseCell.delete({ where: { id: cell.id } });
                cleared += 1;
              } else if (kept.length !== (cell.value as string[]).length) {
                await tx.databaseCell.update({ where: { id: cell.id }, data: { value: kept } });
                converted += 1;
              }
            }
          }
        } else if (newType === 'RELATION' && newConfig.targetDatabaseId !== prevConfig.targetDatabaseId) {
          cleared = (await tx.databaseCell.deleteMany({ where: { propertyId } })).count;
        }
      }
      const updated = await tx.databaseProperty.update({
        where: { id: propertyId },
        data: { name: dto.name?.trim(), type: newType, config: json(newConfig), position: dto.position },
      });
      await this.activity.record({
        organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: databaseId, action: 'property.updated', actorId: auth.userId,
        changes: { propertyId, name: updated.name, ...(typeChanged ? { type: { from: prop.type, to: newType }, converted, cleared } : {}) },
      }, tx);
      return { ...updated, converted, cleared };
    });
    await this.computed.refresh(databaseId);
    const annotated = (await this.properties(databaseId)).find((x) => x.id === propertyId);
    return { ...result, ...(annotated ? { config: annotated.config } : {}), converted: result.converted, cleared: result.cleared };
  }

  async removeProperty(auth: AuthContext, databaseId: string, propertyId: string) {
    await this.requireDb(auth, databaseId, 'edit');
    const prop = await this.prisma.databaseProperty.findFirst({ where: { id: propertyId, databaseId } });
    if (!prop) throw new NotFoundException('속성을 찾을 수 없습니다.');
    if (prop.type === 'TITLE') throw new BadRequestException('제목(TITLE) 속성은 삭제할 수 없습니다.');
    await this.prisma.databaseProperty.delete({ where: { id: propertyId } });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.DATABASE, entityId: databaseId, action: 'property.deleted', actorId: auth.userId, changes: { name: prop.name, type: prop.type } });
    await this.computed.refresh(databaseId);
    return { ok: true };
  }

  async reorderProperties(auth: AuthContext, databaseId: string, orderedIds: string[]) {
    await this.requireDb(auth, databaseId, 'edit');
    const props = await this.properties(databaseId);
    const ids = new Set(props.map((p) => p.id));
    if (orderedIds.some((id) => !ids.has(id))) throw new BadRequestException('이 데이터베이스의 속성이 아닌 항목이 포함되어 있습니다.');
    await this.prisma.$transaction(orderedIds.map((id, i) => this.prisma.databaseProperty.update({ where: { id }, data: { position: i } })));
    return this.properties(databaseId);
  }

  // ───────────── Views ─────────────
  /** 뷰 목록. blockId 가 없으면 데이터베이스 자체 뷰, 있으면 그 연결 보기 블록의 뷰만 */
  async listViews(auth: AuthContext, databaseId: string, skipCheck = false, blockId?: string) {
    if (!skipCheck) await this.requireDb(auth, databaseId, 'view');
    const [views, props] = await Promise.all([
      this.prisma.databaseView.findMany({
        where: { databaseId, blockId: blockId ?? null, OR: [{ ownerId: null }, { ownerId: auth.userId }] },
        include: { preferences: { where: { userId: auth.userId }, select: { config: true, updatedAt: true } } },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      this.properties(databaseId),
    ]);
    return views.map(({ preferences, ...v }) => ({
      ...v,
      config: sanitizeViewConfig(v.config, props),
      personal: v.ownerId !== null,
      preference: preferences[0] ? sanitizeViewConfig(preferences[0].config, props) : null,
    }));
  }

  private async requireView(auth: AuthContext, databaseId: string, viewId: string, need: 'view' | 'edit') {
    const view = await this.prisma.databaseView.findFirst({ where: { id: viewId, databaseId, OR: [{ ownerId: null }, { ownerId: auth.userId }] } });
    if (!view) throw new NotFoundException('뷰를 찾을 수 없습니다.');
    // 연결 보기 블록의 뷰는 그 블록 안에서만 쓰이므로 열람 권한으로 수정할 수 있다 (데이터는 바뀌지 않음)
    if (need === 'edit' && view.ownerId === null && !view.blockId) await this.requireDb(auth, databaseId, 'edit');
    return view;
  }

  private defaultViewConfig(type: CreateViewDto['type'], props: DatabaseProperty[]) {
    if (type === 'BOARD') {
      // 상태 속성이 있으면 상태 기준(할 일/진행 중/완료), 없으면 첫 선택 속성
      const sel = props.find((p) => p.type === 'STATUS') ?? props.find((p) => p.type === 'SELECT');
      return sel ? { groupBy: sel.id } : {};
    }
    if (type === 'CALENDAR' || type === 'TIMELINE') {
      const date = props.find((p) => p.type === 'DATE');
      return date ? { datePropertyId: date.id } : {};
    }
    return {};
  }

  async createView(auth: AuthContext, databaseId: string, dto: CreateViewDto) {
    await this.requireDb(auth, databaseId, dto.personal || dto.blockId ? 'view' : 'edit');
    const props = await this.properties(databaseId);
    const config = dto.config ? validateViewConfig(dto.config, props, dto.type) : this.defaultViewConfig(dto.type, props);
    const max = await this.prisma.databaseView.aggregate({ where: { databaseId }, _max: { position: true } });
    const view = await this.prisma.databaseView.create({
      data: { databaseId, name: dto.name, type: dto.type, config: json(config), ownerId: dto.personal ? auth.userId : null, blockId: dto.blockId ?? null, position: (max._max.position ?? 0) + 1 },
    });
    return { ...view, personal: !!dto.personal, preference: null };
  }

  async updateView(auth: AuthContext, databaseId: string, viewId: string, dto: UpdateViewDto) {
    await this.requireDb(auth, databaseId, 'view');
    const view = await this.requireView(auth, databaseId, viewId, 'edit');
    const props = await this.properties(databaseId);
    const config = dto.config !== undefined ? validateViewConfig(dto.config, props, dto.type ?? view.type) : undefined;
    const updated = await this.prisma.databaseView.update({
      where: { id: viewId },
      data: { name: dto.name, type: dto.type, position: dto.position, config: config !== undefined ? json(config) : undefined },
    });
    return { ...updated, personal: updated.ownerId !== null };
  }

  async removeView(auth: AuthContext, databaseId: string, viewId: string) {
    await this.requireDb(auth, databaseId, 'view');
    const view = await this.requireView(auth, databaseId, viewId, 'edit');
    if (view.ownerId === null && !view.blockId) {
      const shared = await this.prisma.databaseView.count({ where: { databaseId, ownerId: null, blockId: view.blockId } });
      if (shared <= 1) throw new BadRequestException('마지막 공유 뷰는 삭제할 수 없습니다.');
    }
    await this.prisma.databaseView.delete({ where: { id: viewId } });
    return { ok: true };
  }

  /** 사용자별 뷰 설정 (공유 뷰 위에 덮어쓰는 개인 필터/정렬/열 너비) */
  async upsertPreference(auth: AuthContext, databaseId: string, viewId: string, dto: ViewPreferenceDto) {
    await this.requireDb(auth, databaseId, 'view');
    const view = await this.requireView(auth, databaseId, viewId, 'view');
    const props = await this.properties(databaseId);
    const config = json(validateViewConfig(dto.config, props, view.type));
    return this.prisma.databaseViewPreference.upsert({
      where: { viewId_userId: { viewId, userId: auth.userId } },
      create: { viewId, userId: auth.userId, config },
      update: { config },
    });
  }

  async clearPreference(auth: AuthContext, databaseId: string, viewId: string) {
    await this.requireDb(auth, databaseId, 'view');
    await this.requireView(auth, databaseId, viewId, 'view');
    await this.prisma.databaseViewPreference.deleteMany({ where: { viewId, userId: auth.userId } });
    return { ok: true };
  }
}
