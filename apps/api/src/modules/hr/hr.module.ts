import { Module } from '@nestjs/common';
import { CertificatesController } from './certificates.controller';
import { CertificatesService } from './certificates.service';
import { ChecklistsController, MyChecklistsController } from './checklists.controller';
import { ChecklistsService } from './checklists.service';
import { MyPayslipsController, PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

/**
 * 9단계 인사 고도화: 급여명세서(발행·열람), 입사·퇴사 체크리스트, 재직·경력증명서.
 * 근태 집계는 근태 모듈이 올라와 있을 때만 ModuleRef 로 가져온다 (없으면 빈 값).
 */
@Module({
  controllers: [PayrollController, MyPayslipsController, ChecklistsController, MyChecklistsController, CertificatesController],
  providers: [PayrollService, ChecklistsService, CertificatesService],
})
export class HrModule {}
