import { Module } from '@nestjs/common';
import { CalendarModule } from '../calendar/calendar.module';
import { AttendanceScope } from './attendance-scope.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { LeaveService } from './leave.service';

/** 출퇴근·근태 + 연차/월차(회계연도) + 휴가 신청·승인 */
@Module({
  imports: [CalendarModule],
  controllers: [AttendanceController],
  providers: [AttendanceScope, AttendanceService, LeaveService],
  exports: [AttendanceService, LeaveService],
})
export class AttendanceModule {}
