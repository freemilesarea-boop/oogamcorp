import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { IntegrationTokensService } from './integration-tokens.service';
import { IntegrationsController } from './integrations.controller';
import { ReportWorkflowService } from './report-workflow.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** 외부 연동(토큰) + 받은 리포트 (+ 9단계 처리 흐름) */
@Module({
  imports: [ProjectsModule],
  controllers: [IntegrationsController, ReportsController],
  providers: [IntegrationTokensService, ReportsService, ReportWorkflowService],
})
export class IntegrationsModule {}
