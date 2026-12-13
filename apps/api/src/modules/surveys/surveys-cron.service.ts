import { Injectable, Logger } from '@nestjs/common';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstLabel, SurveysService } from './surveys.service';

/**
 * 설문 크론 (매시간). 여러 번 실행해도 결과가 같다.
 *  1) 마감 시각이 지난 진행 중 설문 마감 (조회 시 지연 마감과 같은 처리)
 *  2) 예약 시작 시각이 된 설문: 대상자에게 '설문 시작' 알림 1번 (openNotifiedAt)
 *  3) 마감 24시간 이내 설문: 미응답 대상자에게 알림 1번 (reminderSentAt 을 먼저 표시해 동시 실행에도 한 번)
 */
@Injectable()
export class SurveysCronService {
  private readonly logger = new Logger(SurveysCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly surveys: SurveysService,
    private readonly notify: NotifyService,
  ) {}

  async run(now = new Date()) {
    const result = { closed: 0, opened: 0, reminded: 0, reminderRecipients: 0 };
    result.closed = (await this.surveys.closeExpired(undefined, now)).length;

    const toOpen = await this.prisma.survey.findMany({
      where: { status: 'OPEN', deletedAt: null, openNotifiedAt: null, OR: [{ opensAt: null }, { opensAt: { lte: now } }] },
      select: { id: true },
      take: 200,
    });
    for (const s of toOpen) {
      try {
        await this.surveys.notifyOpened(s.id, now);
        result.opened += 1;
      } catch (e) {
        this.logger.error(`설문 시작 알림 실패 ${s.id}: ${(e as Error).message}`);
      }
    }

    const soon = await this.prisma.survey.findMany({
      where: {
        status: 'OPEN', kind: 'SURVEY', deletedAt: null, reminderSentAt: null,
        closesAt: { gt: now, lte: new Date(now.getTime() + 24 * 3600_000) },
        OR: [{ opensAt: null }, { opensAt: { lte: now } }],
      },
      take: 200,
    });
    for (const s of soon) {
      try {
        const claimed = await this.prisma.survey.updateMany({ where: { id: s.id, reminderSentAt: null, status: 'OPEN' }, data: { reminderSentAt: now } });
        if (!claimed.count) continue;
        const audience = await this.surveys.audienceUserIds(s);
        const done = new Set((await this.prisma.surveyParticipation.findMany({ where: { surveyId: s.id }, select: { userId: true } })).map((p) => p.userId));
        const pending = audience.filter((u) => !done.has(u));
        await this.notify.send({
          organizationId: s.organizationId, userIds: pending, type: 'SYSTEM',
          title: `[설문 마감 임박] ${s.title}`,
          body: `${kstLabel(s.closesAt!)} 에 마감됩니다. 아직 응답하지 않았습니다.`,
          link: `/admin/surveys/${s.id}`,
        });
        result.reminded += 1;
        result.reminderRecipients += pending.length;
      } catch (e) {
        this.logger.error(`설문 마감 알림 실패 ${s.id}: ${(e as Error).message}`);
      }
    }
    return result;
  }
}
