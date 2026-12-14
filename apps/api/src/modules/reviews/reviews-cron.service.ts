import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstToday, ymd } from '../hr/hr-common';
import { dueFieldOf, inReminderWindow } from './review-rules';
import { ReviewsNotifier } from './reviews-notifier.service';

/**
 * 인사평가 크론 (매일 아침). 여러 번 실행해도 결과가 같다.
 *  1) 진행 중 단계의 '단계 시작' 알림이 아직 기록되지 않았으면 보낸다 (단계 진행 직후 발송 실패 대비)
 *  2) 작성 단계(자기·동료·매니저)의 마감 2일 전 ~ 마감일: 미제출자에게 '마감 임박' 알림 한 번
 * 발송 여부는 review_reminders(주기, 단계, 종류) 유일 제약으로 먼저 선점해 동시 실행에도 한 번만 보낸다.
 */
@Injectable()
export class ReviewsCronService {
  private readonly logger = new Logger(ReviewsCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: ReviewsNotifier,
  ) {}

  async run(now = new Date()) {
    const today = kstToday(now);
    const result = { today, cycles: 0, started: 0, dueReminders: 0, recipients: 0 };
    const cycles = await this.prisma.reviewCycle.findMany({ where: { status: { in: ['SELF', 'PEER', 'MANAGER', 'RELEASED'] } }, take: 500 });
    for (const c of cycles) {
      result.cycles += 1;
      try {
        const started = await this.notifier.stageStarted(c);
        if (started !== null && started > 0) {
          result.started += 1;
          result.recipients += started;
        }
        const field = dueFieldOf(c.status);
        const due = field ? ymd(c[field]) : null;
        if (due && c.status !== 'RELEASED' && inReminderWindow(due, today)) {
          const sent = await this.notifier.dueSoon(c);
          if (sent !== null) {
            result.dueReminders += 1;
            result.recipients += sent;
          }
        }
      } catch (e) {
        this.logger.error(`평가 크론 실패 ${c.id}: ${(e as Error).message}`);
      }
    }
    return result;
  }
}
