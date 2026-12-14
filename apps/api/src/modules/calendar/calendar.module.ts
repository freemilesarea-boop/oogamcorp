import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { CalendarController } from './calendar.controller';
import { CalendarFeedPublicController, CalendarSyncController } from './calendar-sync.controller';
import { CalendarResourcesService } from './calendar-resources.service';
import { CalendarSyncService } from './calendar-sync.service';
import { CalendarService } from './calendar.service';
import { GoogleApi } from './google/google-api';
import { GoogleCalendarController } from './google/google-calendar.controller';
import { GoogleCalendarService } from './google/google-calendar.service';

/** 일정·참석자·응답 + 업무 마감일 오버레이 + 구글 캘린더 iCal 연동(구독 주소·가져오기) + 구글 캘린더 양방향 동기화 */
@Module({
  imports: [ProjectsModule],
  controllers: [GoogleCalendarController, CalendarController, CalendarSyncController, CalendarFeedPublicController],
  providers: [CalendarService, CalendarSyncService, CalendarResourcesService, GoogleApi, GoogleCalendarService],
  exports: [GoogleCalendarService, CalendarService],
})
export class CalendarModule {}
