import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityType, Prisma } from '@prisma/client';
import { ROLE_RANK } from '@oogam/shared';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateResourceDto, UpdateResourceDto } from './dto/calendar.dto';

const select = { id: true, kind: true, name: true, location: true, capacity: true, description: true, color: true, position: true, archivedAt: true } as const;

/** 회의실·장비 목록. 조회는 누구나, 관리는 매니저 이상 */
@Injectable()
export class CalendarResourcesService {
  constructor(private readonly prisma: PrismaService, private readonly activity: ActivityService) {}

  private assertManager(auth: AuthContext) {
    if (auth.roleRank < ROLE_RANK.MANAGER) throw new ForbiddenException('회의실·장비는 매니저 이상만 관리할 수 있습니다.');
  }

  list(auth: AuthContext, includeArchived = false) {
    return this.prisma.calendarResource.findMany({
      where: { organizationId: auth.organizationId, ...(includeArchived ? {} : { archivedAt: null }) },
      select,
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { kind: 'asc' }, { position: 'asc' }, { name: 'asc' }],
    });
  }

  private async require(auth: AuthContext, id: string) {
    const r = await this.prisma.calendarResource.findFirst({ where: { id, organizationId: auth.organizationId }, select });
    if (!r) throw new NotFoundException('회의실·장비를 찾을 수 없습니다.');
    return r;
  }

  private dup(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('같은 이름이 이미 있습니다.');
    throw e;
  }

  async create(auth: AuthContext, dto: CreateResourceDto) {
    this.assertManager(auth);
    const last = await this.prisma.calendarResource.aggregate({ where: { organizationId: auth.organizationId }, _max: { position: true } });
    const r = await this.prisma.calendarResource
      .create({ data: { organizationId: auth.organizationId, ...dto, name: dto.name.trim(), position: (last._max.position ?? 0) + 1 }, select })
      .catch((e) => this.dup(e));
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.EVENT, entityId: r.id, action: 'resource.created', actorId: auth.userId, changes: { name: r.name } });
    return r;
  }

  async update(auth: AuthContext, id: string, dto: UpdateResourceDto) {
    this.assertManager(auth);
    await this.require(auth, id);
    return this.prisma.calendarResource
      .update({ where: { id }, data: { ...dto, ...(dto.name ? { name: dto.name.trim() } : {}) }, select })
      .catch((e) => this.dup(e));
  }

  /** 보관(삭제 대신): 지난 예약 기록은 남기고 새 예약만 막는다 */
  async archive(auth: AuthContext, id: string, archived: boolean) {
    this.assertManager(auth);
    await this.require(auth, id);
    const r = await this.prisma.calendarResource.update({ where: { id }, data: { archivedAt: archived ? new Date() : null }, select });
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.EVENT, entityId: id, action: archived ? 'resource.archived' : 'resource.restored', actorId: auth.userId, changes: { name: r.name } });
    return r;
  }
}
