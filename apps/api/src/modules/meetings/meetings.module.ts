import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';

/** 17단계: 회의록 (참석자·결정 사항·할 일 → 업무 등록, 캘린더 일정에서 불러오기, 사진·링크 첨부) */
@Module({ imports: [ProjectsModule], controllers: [MeetingsController], providers: [MeetingsService] })
export class MeetingsModule {}
