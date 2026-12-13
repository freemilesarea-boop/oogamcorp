import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../../common/auth/access.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { addDays, daysBetween, EXPIRING_DAYS, kstToday, ymd } from './asset-utils';

export type AlertKind = 'WARRANTY' | 'LICENSE' | 'INSPECTION';

/** 알림 기준(남은 일수). 보증·라이선스는 30일·7일 전, 점검은 7일 전·당일(지난 경우 포함) */
export const ALERT_THRESHOLDS: Record<AlertKind, number[]> = { WARRANTY: [EXPIRING_DAYS, 7], LICENSE: [EXPIRING_DAYS, 7], INSPECTION: [7, 0] };
const KIND_LABEL: Record<AlertKind, string> = { WARRANTY: '보증 만료', LICENSE: '라이선스 만료', INSPECTION: '점검 예정' };

/**
 * 자산 만료·점검 알림 (Vercel Cron, 매일 09:30 KST). 여러 번 실행해도 결과가 같다.
 * (자산, 종류, 기준일, 기준 일수)마다 asset_alerts 에 먼저 기록(ON CONFLICT DO NOTHING)한 요청만 알림을 보낸다 —
 * 동시 실행·재실행에도 같은 기준으로 두 번 보내지 않고, 날짜가 바뀌면(보증 연장·다음 점검) 새로 보낸다.
 * 받는 사람: assets.manage 권한자 전원. 폐기·분실 자산은 제외.
 */
@Injectable()
export class AssetCronService {
  private readonly logger = new Logger(AssetCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
  ) {}

  /** 새로 넘은 기준만 기록하고 돌려준다 */
  private async claim(assetId: string, kind: AlertKind, due: Date, thresholds: number[]): Promise<number[]> {
    if (!thresholds.length) return [];
    const rows = await this.prisma.$queryRaw<{ threshold: number }[]>`
      INSERT INTO asset_alerts ("id", "assetId", "kind", "dueDate", "threshold")
      SELECT gen_random_uuid(), ${assetId}::uuid, ${kind}, ${ymd(due)}::date, t
      FROM unnest(${thresholds}::int[]) AS t
      ON CONFLICT ("assetId", "kind", "dueDate", "threshold") DO NOTHING
      RETURNING "threshold"`;
    return rows.map((r) => r.threshold);
  }

  async run(now = new Date()) {
    const today = kstToday(now);
    const soon = addDays(today, EXPIRING_DAYS);
    const result = { date: ymd(today), checked: 0, notified: 0 };
    const assets = await this.prisma.asset.findMany({
      where: {
        status: { notIn: ['DISPOSED', 'LOST'] },
        OR: [
          { warrantyEndDate: { gte: today, lte: soon } },
          { licenseExpiryDate: { gte: today, lte: soon } },
          { nextInspectionDate: { lte: addDays(today, Math.max(...ALERT_THRESHOLDS.INSPECTION)) } },
        ],
      },
      select: { id: true, organizationId: true, tag: true, name: true, warrantyEndDate: true, licenseExpiryDate: true, nextInspectionDate: true },
      orderBy: { tag: 'asc' },
      take: 5000,
    });
    const managers = new Map<string, string[]>();
    for (const a of assets) {
      result.checked += 1;
      const checks: [AlertKind, Date | null][] = [['WARRANTY', a.warrantyEndDate], ['LICENSE', a.licenseExpiryDate], ['INSPECTION', a.nextInspectionDate]];
      for (const [kind, due] of checks) {
        if (!due) continue;
        const daysLeft = daysBetween(today, due);
        // 보증·라이선스는 이미 지난 만료일은 알리지 않는다 (점검은 지난 것도 '당일' 기준으로 한 번)
        if (kind !== 'INSPECTION' && daysLeft < 0) continue;
        const crossed = ALERT_THRESHOLDS[kind].filter((t) => daysLeft <= t);
        if (!crossed.length) continue;
        try {
          const fresh = await this.claim(a.id, kind, due, crossed);
          if (!fresh.length) continue;
          if (!managers.has(a.organizationId)) managers.set(a.organizationId, await this.access.usersWithPermission(a.organizationId, 'assets.manage'));
          const recipients = managers.get(a.organizationId)!;
          if (!recipients.length) continue;
          const when = daysLeft > 0 ? `${daysLeft}일 남음` : daysLeft === 0 ? '오늘' : `${-daysLeft}일 지남`;
          await this.notify.send({
            organizationId: a.organizationId,
            userIds: recipients,
            type: 'SYSTEM',
            title: `${KIND_LABEL[kind]}: ${a.name} (${a.tag}) — ${ymd(due)}`,
            body: `${KIND_LABEL[kind]}일까지 ${when}. 자산 상세에서 확인하세요.`,
            link: `/admin/assets/${a.id}`,
            entityType: 'ASSET',
            entityId: a.id,
          });
          result.notified += 1;
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') continue; // 실행 중 삭제된 자산
          this.logger.error(`자산 알림 실패 ${a.id} ${kind}: ${(e as Error).message}`);
        }
      }
    }
    return result;
  }
}
