import { Module } from '@nestjs/common';
import { AnnouncementsModule } from '../announcements/announcements.module';
import { SurveysController, SurveysCronController } from './surveys.controller';
import { SurveysCronService } from './surveys-cron.service';
import { SurveysService } from './surveys.service';

/** 11단계: 사내 설문·투표 (익명 보호·공지 빠른 투표·결과·내보내기·마감 알림) */
@Module({
  imports: [AnnouncementsModule],
  controllers: [SurveysCronController, SurveysController],
  providers: [SurveysService, SurveysCronService],
  exports: [SurveysService],
})
export class SurveysModule {}
