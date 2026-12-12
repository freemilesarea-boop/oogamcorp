import { Module } from '@nestjs/common';
import { CalendarModule } from '../calendar/calendar.module';
import { AttendanceCloseService } from './attendance-close.service';
import { AttendanceScope } from './attendance-scope.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { LeavePromotionService } from './leave-promotion.service';
import { LeaveService } from './leave.service';
import { PayrollExportService } from './payroll-export.service';

/** 출퇴근·근태 + 연차/월차(회계연도) + 휴가 신청·승인 + 연차 사용 촉진·월말 마감·급여 엑셀 */
@Module({
  imports: [CalendarModule],
  controllers: [AttendanceController],
  providers: [AttendanceScope, AttendanceCloseService, AttendanceService, LeaveService, LeavePromotionService, PayrollExportService],
  exports: [AttendanceService, LeaveService],
})
export class AttendanceModule {}
