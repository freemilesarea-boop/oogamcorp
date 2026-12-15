import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PrismaService } from '../../common/prisma/prisma.service';

// ── DTO ──
export class WorkspaceMemberInputDto {
  @IsUUID() userId!: string;
  @IsOptional() @IsEnum(WorkspaceRole) role?: WorkspaceRole;
}

export class CreateWorkspaceDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(16) icon?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) description?: string | null;
  /** 처음 함께할 구성원 (만든 사람은 자동으로 관리자) */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => WorkspaceMemberInputDto) members?: WorkspaceMemberInputDto[];
}

export class UpdateWorkspaceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(16) icon?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) description?: string | null;
}

export class AddWorkspaceMembersDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => WorkspaceMemberInputDto) members!: WorkspaceMemberInputDto[];
}

export class UpdateWorkspaceMemberDto {
  @IsEnum(WorkspaceRole) role!: WorkspaceRole;
}

/** 팀스페이스 주소용 slug (이름과 무관한 짧은 임의값 — 한글 이름도 충돌 없이) */
function newSlug() {
  return `ts-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 워크스페이스 = 노션의 팀스페이스.
 * - 기본 워크스페이스: 모든 직원이 자동 구성원 (가입 시 추가), 삭제·구성원 제외 불가
 * - 팀스페이스: 문서 작성 권한(docs.write)이 있으면 누구나 만들 수 있고, 만든 사람이 관리자
 * - 관리(이름·구성원·삭제): 팀스페이스 관리자 또는 docs.manage
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext) {
    const all = auth.permissions.has('docs.manage');
    const rows = await this.prisma.workspace.findMany({
      where: { organizationId: auth.organizationId, ...(all ? {} : { members: { some: { userId: auth.userId } } }) },
      include: {
        members: { where: { userId: auth.userId }, select: { role: true } },
        _count: { select: { members: true, pages: { where: { deletedAt: null, databaseRowId: null } } } },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(({ members, _count, ...w }) => ({
      ...w,
      role: members[0]?.role ?? null,
      memberCount: _count.members,
      pageCount: _count.pages,
      canManage: all || members[0]?.role === 'ADMIN',
    }));
  }

  async get(auth: AuthContext, id: string) {
    const ws = await this.prisma.workspace.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { _count: { select: { members: true, pages: { where: { deletedAt: null, databaseRowId: null } } } } },
    });
    if (!ws) throw new NotFoundException('워크스페이스를 찾을 수 없습니다.');
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId: auth.userId } } });
    const all = auth.permissions.has('docs.manage');
    if (!member && !all) throw new NotFoundException('워크스페이스를 찾을 수 없습니다.');
    const { _count, ...rest } = ws;
    return { ...rest, role: member?.role ?? null, memberCount: _count.members, pageCount: _count.pages, canManage: all || member?.role === 'ADMIN' };
  }

  /** 관리 권한 확인 (팀스페이스 관리자 또는 docs.manage). 구성원이 아니면 존재를 숨긴다 */
  private async requireManage(auth: AuthContext, id: string) {
    const ws = await this.prisma.workspace.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!ws) throw new NotFoundException('워크스페이스를 찾을 수 없습니다.');
    if (auth.permissions.has('docs.manage')) return ws;
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId: auth.userId } } });
    if (!member) throw new NotFoundException('워크스페이스를 찾을 수 없습니다.');
    if (member.role !== 'ADMIN') throw new ForbiddenException('팀스페이스 관리자만 변경할 수 있습니다.');
    return ws;
  }

  /** 조직의 활성 구성원인지 확인 */
  private async assertOrgUsers(auth: AuthContext, userIds: string[]) {
    if (!userIds.length) return;
    const ok = await this.prisma.membership.count({
      where: { organizationId: auth.organizationId, userId: { in: userIds }, employmentStatus: { not: 'RESIGNED' }, user: { deletedAt: null } },
    });
    if (ok !== new Set(userIds).size) throw new BadRequestException('조직에 속하지 않은 사용자가 포함되어 있습니다.');
  }

  async create(auth: AuthContext, dto: CreateWorkspaceDto) {
    const others = (dto.members ?? []).filter((m) => m.userId !== auth.userId);
    await this.assertOrgUsers(auth, others.map((m) => m.userId));
    const byUser = new Map(others.map((m) => [m.userId, m.role ?? 'MEMBER']));
    const ws = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workspace.create({
        data: {
          organizationId: auth.organizationId, name: dto.name.trim(), slug: newSlug(), icon: dto.icon ?? null, description: dto.description?.trim() || null,
          members: { create: [{ userId: auth.userId, role: 'ADMIN' }, ...[...byUser].map(([userId, role]) => ({ userId, role }))] },
        },
      });
      await this.audit.forUser(auth, 'workspace.created', { entityType: 'workspace', entityId: created.id, metadata: { name: created.name, members: byUser.size + 1 } }, tx);
      return created;
    });
    return this.get(auth, ws.id);
  }

  async update(auth: AuthContext, id: string, dto: UpdateWorkspaceDto) {
    await this.requireManage(auth, id);
    const data = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
      ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
    };
    await this.prisma.workspace.update({ where: { id }, data });
    await this.audit.forUser(auth, 'workspace.updated', { entityType: 'workspace', entityId: id, metadata: data });
    return this.get(auth, id);
  }

  /** 비어 있는 팀스페이스만 삭제 (문서·데이터베이스는 먼저 옮기거나 휴지통에서 완전 삭제) */
  async remove(auth: AuthContext, id: string) {
    const ws = await this.requireManage(auth, id);
    if (ws.isDefault) throw new BadRequestException('기본 워크스페이스는 삭제할 수 없습니다.');
    const [pages, dbs] = await Promise.all([
      this.prisma.page.count({ where: { workspaceId: id } }),
      this.prisma.database.count({ where: { workspaceId: id } }),
    ]);
    if (pages || dbs) throw new BadRequestException('문서나 데이터베이스가 남아 있습니다. 다른 팀스페이스로 옮기거나 휴지통에서 완전히 삭제한 뒤 다시 시도하세요.');
    await this.prisma.workspace.delete({ where: { id } });
    await this.audit.forUser(auth, 'workspace.deleted', { entityType: 'workspace', entityId: id, metadata: { name: ws.name } });
    return { ok: true };
  }

  async members(auth: AuthContext, id: string) {
    await this.get(auth, id);
    const rows = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: id },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((m) => ({ userId: m.userId, role: m.role, joinedAt: m.createdAt, user: m.user }));
  }

  async addMembers(auth: AuthContext, id: string, dto: AddWorkspaceMembersDto) {
    const ws = await this.requireManage(auth, id);
    if (ws.isDefault) throw new BadRequestException('기본 워크스페이스에는 모든 직원이 자동으로 참여합니다.');
    const ids = dto.members.map((m) => m.userId);
    await this.assertOrgUsers(auth, ids);
    await this.prisma.$transaction(dto.members.map((m) => this.prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: id, userId: m.userId } },
      create: { workspaceId: id, userId: m.userId, role: m.role ?? 'MEMBER' },
      update: m.role ? { role: m.role } : {},
    })));
    await this.audit.forUser(auth, 'workspace.members_added', { entityType: 'workspace', entityId: id, metadata: { userIds: ids } });
    return this.members(auth, id);
  }

  async updateMember(auth: AuthContext, id: string, userId: string, dto: UpdateWorkspaceMemberDto) {
    await this.requireManage(auth, id);
    const m = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId } } });
    if (!m) throw new NotFoundException('구성원을 찾을 수 없습니다.');
    if (m.role === 'ADMIN' && dto.role !== 'ADMIN') await this.assertNotLastAdmin(id, userId);
    await this.prisma.workspaceMember.update({ where: { id: m.id }, data: { role: dto.role } });
    await this.audit.forUser(auth, 'workspace.member_role_changed', { entityType: 'workspace', entityId: id, metadata: { userId, from: m.role, to: dto.role } });
    return this.members(auth, id);
  }

  /** 구성원 제외 (본인은 관리자가 아니어도 스스로 나갈 수 있다) */
  async removeMember(auth: AuthContext, id: string, userId: string) {
    const self = userId === auth.userId;
    const ws = self
      ? await this.prisma.workspace.findFirst({ where: { id, organizationId: auth.organizationId } })
      : await this.requireManage(auth, id);
    if (!ws) throw new NotFoundException('워크스페이스를 찾을 수 없습니다.');
    if (ws.isDefault) throw new BadRequestException('기본 워크스페이스에서는 나갈 수 없습니다.');
    const m = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId } } });
    if (!m) throw new NotFoundException('구성원을 찾을 수 없습니다.');
    if (m.role === 'ADMIN') await this.assertNotLastAdmin(id, userId);
    await this.prisma.workspaceMember.delete({ where: { id: m.id } });
    await this.audit.forUser(auth, self ? 'workspace.left' : 'workspace.member_removed', { entityType: 'workspace', entityId: id, metadata: { userId } });
    return { ok: true };
  }

  private async assertNotLastAdmin(workspaceId: string, userId: string) {
    const admins = await this.prisma.workspaceMember.count({ where: { workspaceId, role: 'ADMIN', userId: { not: userId } } });
    if (!admins) throw new BadRequestException('팀스페이스에는 관리자가 한 명 이상 있어야 합니다. 다른 사람을 먼저 관리자로 지정하세요.');
  }
}

@ApiTags('Workspaces')
@RequirePermissions('workspace.access')
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  list(@CurrentUser() u: AuthContext) {
    return this.workspaces.list(u);
  }

  @RequirePermissions('workspace.access', 'docs.write')
  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateWorkspaceDto) {
    return this.workspaces.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.workspaces.get(u, id);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWorkspaceDto) {
    return this.workspaces.update(u, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.workspaces.remove(u, id);
  }

  @Get(':id/members')
  members(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.workspaces.members(u, id);
  }

  @Post(':id/members')
  addMembers(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddWorkspaceMembersDto) {
    return this.workspaces.addMembers(u, id, dto);
  }

  @Put(':id/members/:userId')
  updateMember(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateWorkspaceMemberDto) {
    return this.workspaces.updateMember(u, id, userId, dto);
  }

  @Delete(':id/members/:userId')
  removeMember(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.workspaces.removeMember(u, id, userId);
  }
}

@Module({ controllers: [WorkspacesController], providers: [WorkspacesService], exports: [WorkspacesService] })
export class WorkspacesModule {}
