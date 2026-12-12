import type { ModuleRef } from '@nestjs/core';
import type { AuthContext } from '../../common/auth/auth.types';
import { AttendanceService } from '../attendance/attendance.service';
import { LeaveService } from '../attendance/leave.service';

export interface AttendancePending { leave: number; corrections: number; total: number }

/**
 * 근태 승인 대기 건수 (휴가 신청 + 출퇴근 정정 중 내가 결정할 수 있는 것).
 * 근태 모듈이 앱에 없으면(배포 구성) 또는 attendance.use 권한이 없으면 null — 전자결재는 근태 없이도 동작한다.
 * 근태 모듈 동작은 바꾸지 않고, 기존 서비스의 'approvals' 보기 결과를 센다.
 */
export async function attendancePending(moduleRef: ModuleRef, auth: AuthContext): Promise<AttendancePending | null> {
  if (!auth.permissions.has('attendance.use')) return null;
  let leave: LeaveService;
  let att: AttendanceService;
  try {
    leave = moduleRef.get(LeaveService, { strict: false });
    att = moduleRef.get(AttendanceService, { strict: false });
  } catch {
    return null;
  }
  if (!leave || !att) return null;
  const [l, c] = await Promise.all([
    leave.list(auth, 'approvals', {}),
    att.listCorrections(auth, { view: 'approvals' }),
  ]);
  return { leave: l.length, corrections: c.length, total: l.length + c.length };
}
