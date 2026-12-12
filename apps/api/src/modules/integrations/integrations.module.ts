import { Module } from '@nestjs/common';
import { IntegrationTokensService } from './integration-tokens.service';
import { IntegrationsController } from './integrations.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** 외부 연동(토큰) + 받은 리포트 */
@Module({
  controllers: [IntegrationsController, ReportsController],
  providers: [IntegrationTokensService, ReportsService],
})
export class IntegrationsModule {}
