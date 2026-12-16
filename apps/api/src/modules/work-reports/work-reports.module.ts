import { Module } from '@nestjs/common';
import { WorkReportsController } from './work-reports.controller';
import { WorkReportsService } from './work-reports.service';

/** 16단계: 주간·월간 업무 보고 (지난 기간 대비 변화율, 링크·사진 첨부, 코멘트) */
@Module({ controllers: [WorkReportsController], providers: [WorkReportsService] })
export class WorkReportsModule {}
