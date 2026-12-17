import { Module } from '@nestjs/common';
import { BudgetsService } from './budgets.service';
import { BusinessReportsCronService } from './business-reports-cron.service';
import { BusinessReportsExportService } from './business-reports-export.service';
import { BusinessReportsController, BusinessReportsCronController } from './business-reports.controller';
import { BusinessReportsService } from './business-reports.service';
import { BusinessUnitsService } from './business-units.service';
import { FinanceDashboardService } from './dashboard.service';
import { FinanceExportService } from './finance-export.service';
import { FinanceController } from './finance.controller';
import { FinanceRepository } from './finance.repository';
import { RevenueController, RevenueCronController } from './revenue.controller';
import { RevenueService } from './revenue.service';
import { TransactionsService } from './transactions.service';

/** 재무 관리: 사업 구분, 예산(편성·승인·집행), 거래(수입·지출), 대시보드, 경영 리포트, 총 매출 */
@Module({
  controllers: [BusinessReportsCronController, BusinessReportsController, RevenueCronController, RevenueController, FinanceController],
  providers: [FinanceRepository, BusinessUnitsService, BudgetsService, TransactionsService, FinanceDashboardService, FinanceExportService,
    // 10단계: 경영 리포트
    BusinessReportsService, BusinessReportsExportService, BusinessReportsCronService,
    // 총 매출 (서비스 결제 통합)
    RevenueService,
  ],
  exports: [BudgetsService, TransactionsService, RevenueService],
})
export class FinanceModule {}
