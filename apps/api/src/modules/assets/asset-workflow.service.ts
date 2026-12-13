import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ASSET_STATUS_LABEL, parseDate } from './asset-utils';
import { AssetsRepository } from './assets.repository';
import { AssetsService } from './assets.service';
import { AssignDto, ChangeStatusDto, CreateMaintenanceDto, ReturnDto, TransferDto } from './dto/assets.dto';

const MY_LINK = '/admin/me/assets';

/** 열린 지급 기록 부분 고유 인덱스 위반(동시 지급) → 409 */
function isOpenAssignmentConflict(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

/**
 * 지급·반납·이관·상태 변경·점검 기록.
 * 불변식: 자산은 동시에 한 명에게만 지급된다 — (1) 상태 조건부 UPDATE(IN_STOCK → ASSIGNED)로 경쟁 요청 중 하나만 통과하고,
 * (2) asset_assignments 의 부분 고유 인덱스(returnedAt IS NULL)가 DB 수준에서 최종 보장한다.
 * 폐기(DISPOSED)는 되돌릴 수 없는 최종 상태다.
 */
@Injectable()
export class AssetWorkflowService {
  private readonly logger = new Logger(AssetWorkflowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: AssetsRepository,
    private readonly assets: AssetsService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  private async notifyUser(auth: AuthContext, userId: string, title: string, body: string, assetId: string) {
    try {
      await this.notify.send({ organizationId: auth.organizationId, userIds: [userId], actorId: auth.userId, type: 'SYSTEM', title, body, link: MY_LINK, entityType: 'ASSET', entityId: assetId });
    } catch (e) {
      this.logger.error(`자산 알림 실패: ${(e as Error).message}`);
    }
  }

  async assign(auth: AuthContext, id: string, dto: AssignDto) {
    const a = await this.repo.find(auth, id);
    if (a.status === 'DISPOSED') throw new ConflictException('폐기된 자산은 지급할 수 없습니다.');
    if (a.status === 'ASSIGNED') throw new ConflictException('이미 지급 중인 자산입니다. 반납하거나 이관하세요.');
    if (a.status !== 'IN_STOCK') throw new ConflictException(`${ASSET_STATUS_LABEL[a.status]} 상태의 자산은 지급할 수 없습니다. 먼저 재고로 바꾸세요.`);
    await this.repo.assertMember(auth, dto.userId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.asset.updateMany({ where: { id, organizationId: auth.organizationId, status: 'IN_STOCK' }, data: { status: 'ASSIGNED', assigneeId: dto.userId } });
        if (!res.count) throw new ConflictException('다른 사용자가 먼저 자산 상태를 바꿨습니다. 새로고침 후 다시 시도하세요.');
        const x = await tx.assetAssignment.create({
          data: { organizationId: auth.organizationId, assetId: id, userId: dto.userId, note: dto.note ?? null, assignedById: auth.userId },
        });
        await this.audit.forUser(auth, 'asset.assigned', { entityType: 'asset', entityId: id, metadata: { tag: a.tag, userId: dto.userId, assignmentId: x.id } }, tx);
      });
    } catch (e) {
      if (isOpenAssignmentConflict(e)) throw new ConflictException('이미 지급 중인 자산입니다.');
      throw e;
    }
    await this.notifyUser(auth, dto.userId, `자산이 지급되었습니다: ${a.name} (${a.tag})`, '내 정보 > 내 자산에서 확인하세요.', id);
    return this.assets.get(auth, id);
  }

  async return(auth: AuthContext, id: string, dto: ReturnDto) {
    const a = await this.repo.find(auth, id);
    if (a.status !== 'ASSIGNED') throw new ConflictException('지급 중인 자산이 아닙니다.');
    const next = dto.nextStatus ?? 'IN_STOCK';
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.assetAssignment.findFirst({ where: { assetId: id, returnedAt: null } });
      const res = await tx.asset.updateMany({ where: { id, status: 'ASSIGNED' }, data: { status: next, assigneeId: null } });
      if (!res.count || !open) throw new ConflictException('다른 사용자가 먼저 자산 상태를 바꿨습니다. 새로고침 후 다시 시도하세요.');
      await tx.assetAssignment.update({
        where: { id: open.id },
        data: { returnedAt: new Date(), returnCondition: dto.condition, returnNote: dto.note ?? null, returnedById: auth.userId },
      });
      await this.audit.forUser(auth, 'asset.returned', {
        entityType: 'asset', entityId: id, metadata: { tag: a.tag, userId: open.userId, condition: dto.condition, nextStatus: next, assignmentId: open.id },
      }, tx);
    });
    return this.assets.get(auth, id);
  }

  /** 이관: 현재 사용자 기록을 닫고 새 사용자에게 바로 지급 (한 트랜잭션) */
  async transfer(auth: AuthContext, id: string, dto: TransferDto) {
    const a = await this.repo.find(auth, id);
    if (a.status !== 'ASSIGNED' || !a.assigneeId) throw new ConflictException('지급 중인 자산만 이관할 수 있습니다.');
    if (a.assigneeId === dto.userId) throw new BadRequestException('이미 이 직원에게 지급된 자산입니다.');
    await this.repo.assertMember(auth, dto.userId);
    const users = await this.repo.users([a.assigneeId, dto.userId]);
    const fromId = a.assigneeId;
    try {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.asset.updateMany({ where: { id, status: 'ASSIGNED', assigneeId: fromId }, data: { assigneeId: dto.userId } });
        if (!res.count) throw new ConflictException('다른 사용자가 먼저 자산 상태를 바꿨습니다. 새로고침 후 다시 시도하세요.');
        const closed = await tx.assetAssignment.updateMany({
          where: { assetId: id, returnedAt: null },
          data: { returnedAt: new Date(), returnNote: `이관: ${users.get(dto.userId)?.name ?? ''} 님에게`, returnedById: auth.userId },
        });
        if (!closed.count) throw new ConflictException('열린 지급 기록이 없습니다.');
        const x = await tx.assetAssignment.create({
          data: { organizationId: auth.organizationId, assetId: id, userId: dto.userId, note: dto.note ?? `이관: ${users.get(fromId)?.name ?? ''} 님에게서`, assignedById: auth.userId },
        });
        await this.audit.forUser(auth, 'asset.transferred', { entityType: 'asset', entityId: id, metadata: { tag: a.tag, from: fromId, to: dto.userId, assignmentId: x.id } }, tx);
      });
    } catch (e) {
      if (isOpenAssignmentConflict(e)) throw new ConflictException('이미 지급 중인 자산입니다.');
      throw e;
    }
    await this.notifyUser(auth, dto.userId, `자산이 이관되었습니다: ${a.name} (${a.tag})`, `${users.get(fromId)?.name ?? '이전 사용자'} 님에게서 이관되었습니다.`, id);
    return this.assets.get(auth, id);
  }

  /**
   * 상태 변경: 재고 ↔ 수리 중, 분실(→ 찾으면 재고), 폐기(최종).
   * 지급 중인 자산을 분실·폐기하면 열린 지급 기록을 함께 닫는다. 지급 중 → 수리는 반납(다음 상태: 수리 중)으로 처리한다.
   */
  async changeStatus(auth: AuthContext, id: string, dto: ChangeStatusDto) {
    const a = await this.repo.find(auth, id);
    if (a.status === 'DISPOSED') throw new ConflictException('폐기된 자산은 상태를 바꿀 수 없습니다.');
    if (a.status === dto.status) throw new BadRequestException(`이미 ${ASSET_STATUS_LABEL[a.status]} 상태입니다.`);
    if ((dto.status === 'LOST' || dto.status === 'DISPOSED') && !dto.reason) throw new BadRequestException(`${ASSET_STATUS_LABEL[dto.status]} 사유를 입력하세요.`);
    if (a.status === 'ASSIGNED' && (dto.status === 'IN_STOCK' || dto.status === 'IN_REPAIR')) {
      throw new ConflictException('지급 중인 자산은 먼저 반납 처리하세요.');
    }
    const from = a.status;
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.asset.updateMany({
        where: { id, status: from },
        data: {
          status: dto.status,
          assigneeId: null,
          ...(dto.status === 'LOST' || dto.status === 'DISPOSED' ? { statusReason: dto.reason } : { statusReason: null }),
          ...(dto.status === 'DISPOSED' ? { disposedAt: new Date() } : {}),
        },
      });
      if (!res.count) throw new ConflictException('다른 사용자가 먼저 자산 상태를 바꿨습니다. 새로고침 후 다시 시도하세요.');
      let closedUserId: string | null = null;
      if (from === 'ASSIGNED') {
        const open = await tx.assetAssignment.findFirst({ where: { assetId: id, returnedAt: null } });
        if (open) {
          closedUserId = open.userId;
          await tx.assetAssignment.update({
            where: { id: open.id },
            data: { returnedAt: new Date(), returnNote: `${ASSET_STATUS_LABEL[dto.status]} 처리: ${dto.reason ?? ''}`.trim(), returnedById: auth.userId },
          });
        }
      }
      const action = dto.status === 'LOST' ? 'asset.lost' : dto.status === 'DISPOSED' ? 'asset.disposed' : 'asset.status_changed';
      await this.audit.forUser(auth, action, {
        entityType: 'asset', entityId: id, metadata: { tag: a.tag, from, to: dto.status, reason: dto.reason ?? null, ...(closedUserId ? { closedAssignmentUserId: closedUserId } : {}) },
      }, tx);
    });
    return this.assets.get(auth, id);
  }

  // ───────────── 점검·수리 기록 ─────────────

  /** 다음 점검 예정일 = 가장 최근(날짜순) 기록의 다음 예정일 */
  private async syncNextInspection(tx: Prisma.TransactionClient, assetId: string) {
    const latest = await tx.assetMaintenance.findFirst({ where: { assetId }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], select: { nextDueDate: true } });
    await tx.asset.update({ where: { id: assetId }, data: { nextInspectionDate: latest?.nextDueDate ?? null } });
  }

  async addMaintenance(auth: AuthContext, id: string, dto: CreateMaintenanceDto) {
    if (dto.cost !== undefined && dto.cost !== null && !auth.permissions.has('assets.cost')) throw new ForbiddenException('비용을 입력할 권한이 없습니다.');
    const a = await this.repo.find(auth, id);
    if (a.status === 'DISPOSED') throw new ConflictException('폐기된 자산에는 기록을 추가할 수 없습니다.');
    const date = parseDate(dto.date, '날짜');
    const next = dto.nextDueDate ? parseDate(dto.nextDueDate, '다음 점검일') : null;
    if (next && next < date) throw new BadRequestException('다음 점검일은 기록 날짜 이후여야 합니다.');
    await this.prisma.$transaction(async (tx) => {
      const m = await tx.assetMaintenance.create({
        data: { assetId: id, date, type: dto.type, cost: dto.cost ?? null, vendor: dto.vendor ?? null, note: dto.note ?? null, nextDueDate: next, createdById: auth.userId },
      });
      await this.syncNextInspection(tx, id);
      await this.audit.forUser(auth, 'asset.maintenance.added', { entityType: 'asset', entityId: id, metadata: { tag: a.tag, maintenanceId: m.id, type: dto.type, date: dto.date } }, tx);
    });
    return this.assets.get(auth, id);
  }

  async removeMaintenance(auth: AuthContext, id: string, maintenanceId: string) {
    const a = await this.repo.find(auth, id);
    const m = await this.prisma.assetMaintenance.findFirst({ where: { id: maintenanceId, assetId: id } });
    if (!m) throw new NotFoundException('기록을 찾을 수 없습니다.');
    await this.prisma.$transaction(async (tx) => {
      await tx.assetMaintenance.delete({ where: { id: maintenanceId } });
      await this.syncNextInspection(tx, id);
      await this.audit.forUser(auth, 'asset.maintenance.deleted', { entityType: 'asset', entityId: id, metadata: { tag: a.tag, maintenanceId, type: m.type } }, tx);
    });
    return this.assets.get(auth, id);
  }
}

