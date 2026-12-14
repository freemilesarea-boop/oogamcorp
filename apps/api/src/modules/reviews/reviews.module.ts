import { Module } from '@nestjs/common';
import { FeedbackService } from './feedback.service';
import { ReviewsAdminService } from './reviews-admin.service';
import { ReviewsCronService } from './reviews-cron.service';
import { ReviewsNotifier } from './reviews-notifier.service';
import { ReviewsOrgService } from './reviews-org.service';
import { FeedbackController, ReviewsAdminController, ReviewsController, ReviewsCronController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

/** 12단계: 인사평가·피드백 (평가 주기·양식·자기/동료/매니저 평가·보정·결과 공개, 상시 피드백, 1:1) — 백오피스 */
@Module({
  controllers: [ReviewsCronController, ReviewsAdminController, FeedbackController, ReviewsController],
  providers: [ReviewsService, ReviewsAdminService, FeedbackService, ReviewsNotifier, ReviewsOrgService, ReviewsCronService],
})
export class ReviewsModule {}
