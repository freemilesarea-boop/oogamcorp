import { ForbiddenException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { AuthContext } from '../../common/auth/auth.types';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AttendanceCloseService } from './attendance-close.service';
import { dateOnly, type LeaveTypeKey } from './attendance-rules';
import { AttendanceScope } from './attendance-scope.service';
import { AttendanceService, type DayRow } from './attendance.service';

/** 급여용 휴가 열 (반차는 오전·오후를 합쳐 0.5일씩) */
const LEAVE_COLUMNS: { key: string; label: string; types: LeaveTypeKey[]; paid: boolean }[] = [
  { key: 'annual', label: '연차(일)', types: ['ANNUAL'], paid: true },
  { key: 'half', label: '반차(일)', types: ['HALF_AM', 'HALF_PM'], paid: true },
  { key: 'sick', label: '병가(일)', types: ['SICK'], paid: true },
  { key: 'family', label: '경조사(일)', types: ['FAMILY_EVENT'], paid: true },
  { key: 'official', label: '공가(일)', types: ['OFFICIAL'], paid: true },
  { key: 'other', label: '기타 휴가(일)', types: ['OTHER'], paid: true },
  { key: 'unpaid', label: '무급휴가(일)', types: ['UNPAID'], paid: false },
];

const W = ['일', '월', '화', '수', '목', '금', '토'];
/** 분 → 엑셀 시간 값(일 단위). 셀 서식 [h]:mm 로 보인다 */
const t = (min: number) => min / 1440;
const DUR = '[h]:mm';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * 급여 정산용 월 근태 엑셀 (attendance.manage 전용).
 * 문자열 셀은 공유 문자열로 저장되어 수식으로 실행되지 않는다.
 */
@Injectable()
export class PayrollExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AttendanceScope,
    private readonly att: AttendanceService,
    private readonly closes: AttendanceCloseService,
    private readonly audit: AuditService,
  ) {}

  async build(auth: AuthContext, month: string): Promise<{ buffer: Buffer; filename: string; closed: boolean }> {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('급여용 근태 엑셀은 근태 관리자만 내려받을 수 있습니다.');
    const [members, policy, close] = await Promise.all([
      this.scope.members(auth, { includeSelf: true, includeResigned: true }),
      this.scope.policy(auth.organizationId),
      this.closes.status(auth.organizationId, month),
    ]);
    const statuses = new Map(
      (await this.prisma.membership.findMany({ where: { organizationId: auth.organizationId, userId: { in: members.map((m) => m.userId) } }, select: { userId: true, employmentStatus: true } }))
        .map((m) => [m.userId, m.employmentStatus]),
    );
    const monthEnd = lastDay(month);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'OOGAM';
    wb.created = new Date();
    const suffix = close.closed ? '' : ' (미마감)';
    const sum = wb.addWorksheet(`급여 집계 ${month}${suffix}`, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    const detail = wb.addWorksheet(`일별 상세 ${month}`, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });

    sum.columns = [
      { header: '이름', key: 'name', width: 12 },
      { header: '이메일', key: 'email', width: 26 },
      { header: '부서', key: 'dept', width: 12 },
      { header: '직함', key: 'title', width: 10 },
      { header: '근무일', key: 'workDays', width: 8 },
      { header: '출근일', key: 'attended', width: 8 },
      { header: '총 근무시간', key: 'work', width: 11, style: { numFmt: DUR } },
      { header: '연장', key: 'overtime', width: 9, style: { numFmt: DUR } },
      { header: '야간', key: 'night', width: 9, style: { numFmt: DUR } },
      { header: '휴일', key: 'holiday', width: 9, style: { numFmt: DUR } },
      { header: '지각(회)', key: 'late', width: 8 },
      { header: '조퇴·근무부족(회)', key: 'short', width: 14 },
      { header: '결근(일)', key: 'absent', width: 8 },
      { header: '퇴근누락(회)', key: 'missingOut', width: 11 },
      ...LEAVE_COLUMNS.map((c) => ({ header: c.label, key: c.key, width: 10 })),
      { header: '유급 휴가 계(일)', key: 'paidLeave', width: 13 },
      { header: '비고', key: 'note', width: 36 },
    ];
    detail.columns = [
      { header: '이름', key: 'name', width: 12 },
      { header: '부서', key: 'dept', width: 12 },
      { header: '날짜', key: 'date', width: 11 },
      { header: '요일', key: 'dow', width: 5 },
      { header: '근무일', key: 'workday', width: 7 },
      { header: '출근', key: 'in', width: 9 },
      { header: '퇴근', key: 'out', width: 11 },
      { header: '근무', key: 'work', width: 8, style: { numFmt: DUR } },
      { header: '연장', key: 'overtime', width: 8, style: { numFmt: DUR } },
      { header: '야간', key: 'night', width: 8, style: { numFmt: DUR } },
      { header: '휴일', key: 'holiday', width: 8, style: { numFmt: DUR } },
      { header: '휴가', key: 'leave', width: 10 },
      { header: '지각', key: 'late', width: 6 },
      { header: '근무부족', key: 'short', width: 8 },
      { header: '결근', key: 'absent', width: 6 },
      { header: '퇴근누락', key: 'missingOut', width: 8 },
      { header: '정정', key: 'adjusted', width: 6 },
      { header: '메모', key: 'memo', width: 30 },
    ];

    let exported = 0;
    for (const m of members) {
      if (m.hireDate && m.hireDate > monthEnd) continue;
      const { days, summary } = await this.att.monthFor(auth.organizationId, m.userId, month, policy);
      const resigned = statuses.get(m.userId) === 'RESIGNED';
      if (resigned && summary.attendedDays === 0 && summary.leaveDays === 0) continue;
      exported++;
      const leave = leaveByColumn(days);
      const notes: string[] = [];
      if (m.hireDate && m.hireDate.slice(0, 7) === month) notes.push(`${m.hireDate} 입사`);
      if (resigned) notes.push('퇴사');
      const over = summary.weeks.filter((w) => w.over52);
      if (over.length) notes.push(`주 52시간 초과 ${over.map((w) => w.weekStart).join(', ')} 주`);
      const adjusted = days.filter((d) => d.adjusted).length;
      if (adjusted) notes.push(`정정 ${adjusted}건`);
      sum.addRow({
        name: m.name, email: m.email, dept: m.department ?? '', title: m.title ?? '',
        workDays: summary.workDays, attended: summary.attendedDays,
        work: t(summary.workMinutes), overtime: t(summary.overtimeMinutes), night: t(summary.nightMinutes), holiday: t(summary.holidayMinutes),
        late: summary.lateCount, short: summary.shortCount, absent: summary.absentCount, missingOut: summary.missingOutCount,
        ...leave,
        paidLeave: LEAVE_COLUMNS.filter((c) => c.paid).reduce((a, c) => a + (leave[c.key] ?? 0), 0),
        note: notes.join(' · '),
      });
      for (const d of days) {
        detail.addRow({
          name: m.name, dept: m.department ?? '', date: d.date, dow: W[dateOnly(d.date).getUTCDay()], workday: d.metrics.workday ? 'Y' : '',
          in: d.clockInAt ? hm(d.clockInAt, d.date) : '', out: d.clockOutAt ? hm(d.clockOutAt, d.date) : '',
          work: t(d.metrics.workMinutes), overtime: t(d.metrics.overtimeMinutes), night: t(d.metrics.nightMinutes), holiday: t(d.metrics.holidayMinutes),
          leave: d.leave?.label ?? '', late: d.metrics.late ? 'Y' : '', short: d.metrics.short ? 'Y' : '', absent: d.metrics.absent ? 'Y' : '',
          missingOut: d.metrics.missingOut ? 'Y' : '', adjusted: d.adjusted ? 'Y' : '', memo: d.note ?? '',
        });
      }
    }
    for (const ws of [sum, detail]) {
      ws.getRow(1).font = { bold: true };
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
    }
    const info = wb.addWorksheet('안내');
    info.columns = [{ key: 'k', width: 18 }, { key: 'v', width: 80 }];
    info.addRows([
      { k: '대상 월', v: month },
      { k: '마감', v: close.closed ? `마감됨 — ${close.closedBy ?? ''} ${close.closedAt?.toISOString() ?? ''}` : '미마감 (숫자가 바뀔 수 있습니다)' },
      { k: '근무시간', v: `${policy.earliestStart} 이후부터 계산, 6시간 이상 머문 날 휴게 ${policy.breakMinutes}분 차감, 하루 소정 ${policy.dailyMinutes / 60}시간` },
      { k: '연장', v: '근무일: 소정 근로시간을 넘긴 시간 / 휴일: 하루 소정 근로시간을 넘긴 휴일 근로 (휴일 연장)' },
      { k: '야간', v: '22:00~06:00(한국 시간)에 걸친 근무' },
      { k: '휴일', v: '주말·회사 휴무일 날짜에 걸친 근무' },
      { k: '시간 서식', v: '시간 열은 [h]:mm 서식의 엑셀 시간 값입니다 (×24 = 시간)' },
    ]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit.forUser(auth, 'attendance.payroll_exported', { metadata: { month, members: exported, closed: close.closed } });
    return { buffer, filename: `attendance-payroll-${month}${close.closed ? '' : '-draft'}.xlsx`, closed: close.closed };
  }
}

function leaveByColumn(days: DayRow[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(LEAVE_COLUMNS.map((c) => [c.key, 0]));
  for (const d of days) {
    if (!d.leave || !d.metrics.workday) continue;
    const col = LEAVE_COLUMNS.find((c) => c.types.includes(d.leave!.type));
    if (!col) continue;
    out[col.key] += col.key === 'half' ? 0.5 : 1;
  }
  return out;
}

function lastDay(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function hm(d: Date, workDate: string): string {
  const k = new Date(d.getTime() + 9 * 3600_000).toISOString();
  return `${k.slice(11, 16)}${k.slice(0, 10) !== workDate ? '(+1)' : ''}`;
}
