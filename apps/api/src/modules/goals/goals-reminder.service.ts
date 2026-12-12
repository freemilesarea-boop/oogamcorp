import { Injectable, Logger } from '@nestjs/common';
import { keyResultProgress, type GoalMetricType } from '@oogam/shared';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstYmd } from './goals.service';

/** KST 기준 이번 주 월요일 (YYYY-MM-DD) */
export function kstWeekStart(now: Date = new Date()): string {
  const d = new Date(`${kstYmd(now)}T00:00:00.000Z`);
  const dow = d.getUTCDay(); // 0=일
  d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * 주간 체크인 알림 (매주 월요일 09:10 KST 크론).
 * 진행 중(ACTIVE) 주기의 KR 중 7일 넘게 체크인이 없는 것의 담당자에게 인앱 알림을 한 번 보낸다.
 * KR 마다 알림을 보낸 주(remindedWeekOf)를 기록해 같은 주에 다시 보내지 않는다 — 크론이 여러 번 돌아도 안전.
 */
@Injectable()
export class GoalsReminderService {
  private readonly logger = new Logger(GoalsReminderService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
  ) {}

  async run(now: Date = new Date()) {
    const week = kstWeekStart(now);
    const weekDate = new Date(`${week}T00:00:00.000Z`);
    const cutoff = new Date(now.getTime() - 7 * 86_400_000);
    const krs = await this.prisma.keyResult.findMany({
      where: {
        deletedAt: null,
        objective: { deletedAt: null, status: { notIn: ['DONE', 'CANCELED'] }, cycle: { status: 'ACTIVE' } },
        AND: [
          { OR: [{ remindedWeekOf: null }, { remindedWeekOf: { not: weekDate } }] },
          { OR: [{ lastCheckInAt: { lte: cutoff } }, { lastCheckInAt: null, createdAt: { lte: cutoff } }] },
        ],
      },
      select: {
        id: true, title: true, ownerId: true, metricType: true, startValue: true, targetValue: true, currentValue: true,
        objective: { select: { id: true, organizationId: true, title: true } },
      },
      take: 5000,
    });
    // 이미 목표치에 도달한 숫자형 KR 은 제외 (연결 업무형은 진행률과 무관하게 체크인 대상)
    const due = krs.filter(
      (k) => k.metricType === 'LINKED_TASKS'
        || keyResultProgress({ metricType: k.metricType as GoalMetricType, startValue: Number(k.startValue), targetValue: Number(k.targetValue), currentValue: Number(k.currentValue) }) < 1,
    );
    const groups = new Map<string, typeof due>();
    for (const k of due) {
      const key = `${k.objective.organizationId}:${k.ownerId}`;
      groups.set(key, [...(groups.get(key) ?? []), k]);
    }
    let reminded = 0;
    let keyResults = 0;
    for (const [key, list] of groups) {
      const [organizationId, userId] = key.split(':');
      const member = await this.prisma.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { employmentStatus: true, user: { select: { status: true, deletedAt: true } } },
      });
      const ids = list.map((k) => k.id);
      if (member && member.employmentStatus !== 'RESIGNED' && member.user.status === 'ACTIVE' && !member.user.deletedAt) {
        try {
          const first = list[0];
          await this.notify.send({
            organizationId,
            userIds: [userId],
            type: 'SYSTEM',
            title: list.length === 1 ? `목표 체크인 알림: ${first.title}` : `목표 체크인 알림: 핵심 결과 ${list.length}건`,
            body: `7일 넘게 체크인하지 않은 핵심 결과가 있습니다.\n${list.slice(0, 5).map((k) => `· ${k.objective.title} — ${k.title}`).join('\n')}${list.length > 5 ? `\n외 ${list.length - 5}건` : ''}`,
            link: list.length === 1 ? `/admin/goals/${first.objective.id}` : '/admin/goals?tab=mine',
            entityId: first.objective.id,
          });
          reminded += 1;
          keyResults += ids.length;
        } catch (e) {
          this.logger.error(`체크인 알림 실패: ${(e as Error).message}`);
          continue;
        }
      }
      // 퇴사자 등 받을 수 없는 담당자도 이번 주는 다시 확인하지 않도록 기록
      await this.prisma.keyResult.updateMany({ where: { id: { in: ids } }, data: { remindedWeekOf: weekDate } });
    }
    return { week, reminded, keyResults };
  }
}
