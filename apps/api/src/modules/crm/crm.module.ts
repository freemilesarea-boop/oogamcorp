import { Module } from '@nestjs/common';
import { ClientsService } from './clients.service';
import { ContractsService } from './contracts.service';
import { CrmCronService } from './crm-cron.service';
import { CrmController, CrmCronController } from './crm.controller';
import { CrmRepository } from './crm.repository';

/** 9단계: 거래처·계약 관리 (거래처·담당자 연락처·응대 기록·계약·만료 알림) */
@Module({
  controllers: [CrmCronController, CrmController],
  providers: [CrmRepository, ClientsService, ContractsService, CrmCronService],
})
export class CrmModule {}
