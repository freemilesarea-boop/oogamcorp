import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { ApprovalSettingsController } from './approval-settings.controller';
import { ApprovalSettingsService } from './approval-settings.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsRepository } from './approvals.repository';
import { ApprovalsService } from './approvals.service';

/** 전자결재: 결재 요청·결재선·승인/반려/보완 요청·재상신·취소 (지출 결의·예산 승인 연동) + 결재 양식·전결 규정 */
@Module({
  imports: [FinanceModule],
  controllers: [ApprovalSettingsController, ApprovalsController],
  providers: [ApprovalsRepository, ApprovalsService, ApprovalSettingsService],
  exports: [ApprovalsService, ApprovalSettingsService],
})
export class ApprovalsModule {}
