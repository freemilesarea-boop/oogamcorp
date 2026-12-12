import { Injectable, Logger } from '@nestjs/common';
import { AccessService } from '../../common/auth/access.service';
import { AuditService } from '../../common/audit/audit.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { addDays, kstToday, renewEnd, ymd } from './crm-utils';

/**
 * 계약 갱신 관리 (Vercel Cron, 매일 09:20 KST). 여러 번 실행해도 결과가 같다.
 *  1) 종료일이 지난 진행 중 계약: 자동 갱신이면 종료일을 청구 주기(없으면 1년)만큼 연장하고 응대 기록 '자동 갱신'을 남긴다.
 *     자동 갱신이 아니면 '만료'로 바꾼다.
 *  2) 종료일 − 알림 기간 ≤ 오늘인 진행 중 계약: 담당자(없으면 crm.write 권한자 전원)에게 알림 1번 — renewalNotifiedFor 로 중복 방지.
 */
@Injectable()
export class CrmCronService {
  private readonly logger = new Logger(CrmCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  async run(now = new Date()) {
    const today = kstToday(now);
    const result = { date: ymd(today), expired: 0, renewed: 0, notified: 0 };

    // 1) 종료일 지난 진행 중 계약
    const past = await this.prisma.contract.findMany({
      where: { deletedAt: null, status: 'ACTIVE', endDate: { lt: today } },
      select: { id: true, organizationId: true, clientId: true, title: true, endDate: true, autoRenew: true, billingCycle: true, ownerId: true, createdById: true },
      take: 1000,
    });
    for (const c of past) {
      const oldEnd = c.endDate!;
      try {
        if (!c.autoRenew) {
          const res = await this.prisma.contract.updateMany({ where: { id: c.id, status: 'ACTIVE', endDate: oldEnd }, data: { status: 'EXPIRED' } });
          if (res.count) {
            result.expired += 1;
            await this.audit.log({ action: 'crm.contract.expired', organizationId: c.organizationId, entityType: 'contract', entityId: c.id, metadata: { endDate: ymd(oldEnd) } });
          }
          continue;
        }
        let next = renewEnd(oldEnd, c.billingCycle);
        for (let i = 0; next < today && i < 1200; i++) next = renewEnd(next, c.billingCycle);
        await this.prisma.$transaction(async (tx) => {
          const res = await tx.contract.updateMany({ where: { id: c.id, status: 'ACTIVE', endDate: oldEnd }, data: { endDate: next } });
          if (!res.count) return;
          await tx.clientActivity.create({
            data: {
              clientId: c.clientId,
              kind: 'NOTE',
              occurredAt: now,
              summary: `자동 갱신: ${c.title} — 종료일 ${ymd(oldEnd)} → ${ymd(next)}`,
              authorId: c.ownerId ?? c.createdById,
            },
          });
          await this.audit.log({ action: 'crm.contract.renewed', organizationId: c.organizationId, entityType: 'contract', entityId: c.id, metadata: { from: ymd(oldEnd), to: ymd(next) } }, tx);
          result.renewed += 1;
        });
      } catch (e) {
        this.logger.error(`계약 만료 처리 실패 ${c.id}: ${(e as Error).message}`);
      }
    }

    // 2) 만료 예정 알림 (알림 기간은 최대 365일)
    const upcoming = await this.prisma.contract.findMany({
      where: { deletedAt: null, status: 'ACTIVE', endDate: { gte: today, lte: addDays(today, 365) }, client: { deletedAt: null } },
      select: { id: true, organizationId: true, title: true, endDate: true, noticeDays: true, ownerId: true, renewalNotifiedFor: true, client: { select: { name: true } } },
      take: 5000,
    });
    const writers = new Map<string, string[]>();
    for (const c of upcoming) {
      const end = c.endDate!;
      if (addDays(end, -c.noticeDays) > today) continue;
      if (c.renewalNotifiedFor && c.renewalNotifiedFor.getTime() === end.getTime()) continue;
      try {
        // 먼저 '보냄'으로 표시해 동시 실행에서도 한 번만 보낸다
        const claim = await this.prisma.contract.updateMany({
          where: { id: c.id, endDate: end, OR: [{ renewalNotifiedFor: null }, { renewalNotifiedFor: { not: end } }] },
          data: { renewalNotifiedFor: end },
        });
        if (!claim.count) continue;
        let recipients: string[] = [];
        if (c.ownerId) {
          const active = await this.prisma.membership.count({
            where: { organizationId: c.organizationId, userId: c.ownerId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
          });
          if (active) recipients = [c.ownerId];
        }
        if (!recipients.length) {
          if (!writers.has(c.organizationId)) writers.set(c.organizationId, await this.access.usersWithPermission(c.organizationId, 'crm.write'));
          recipients = writers.get(c.organizationId)!;
        }
        await this.notify.send({
          organizationId: c.organizationId,
          userIds: recipients,
          type: 'SYSTEM',
          title: `계약 만료 예정: ${c.client.name} · ${c.title} (${ymd(end)})`,
          body: `종료일까지 ${Math.round((end.getTime() - today.getTime()) / 86_400_000)}일 남았습니다. 갱신 여부를 확인하세요.`,
          link: `/admin/crm/contracts/${c.id}`,
          entityType: 'CONTRACT',
          entityId: c.id,
        });
        result.notified += 1;
      } catch (e) {
        this.logger.error(`계약 만료 알림 실패 ${c.id}: ${(e as Error).message}`);
      }
    }
    return result;
  }
}
