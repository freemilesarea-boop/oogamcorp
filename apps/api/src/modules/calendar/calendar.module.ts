import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { CalendarController } from './calendar.controller';
import { CalendarFeedPublicController, CalendarSyncController } from './calendar-sync.controller';
import { CalendarResourcesService } from './calendar-resources.service';
import { CalendarSyncService } from './calendar-sync.service';
import { CalendarService } from './calendar.service';

/** 일정·참석자·응답 + 업무 마감일 오버레이 + 구글 캘린더 iCal 연동(구독 주소·가져오기) */
@Module({
  imports: [ProjectsModule],
  controllers: [CalendarController, CalendarSyncController, CalendarFeedPublicController],
  providers: [CalendarService, CalendarSyncService, CalendarResourcesService],
})
export class CalendarModule {}
