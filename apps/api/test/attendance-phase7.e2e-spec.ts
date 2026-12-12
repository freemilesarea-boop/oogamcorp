import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import type { Response } from 'superagent';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';
import { DEFAULT_POLICY, addDays, eachDate, isWorkday, kstAt, kstDate, normalizePolicy } from '../src/modules/attendance/attendance-rules';
import { LeavePromotionService } from '../src/modules/attendance/leave-promotion.service';

const HOL = DEFAULT_POLICY.holidays;
const today = kstDate(new Date());
const thisMonth = today.slice(0, 7);
const prevMonth = (() => {
  const [y, m] = thisMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
})();
const monthDays = (month: string) => eachDate(`${month}-01`, addDays(`${month}-01`, 40)).filter((d) => d.startsWith(month));
const prevWorkdays = monthDays(prevMonth).filter((d) => isWorkday(d, HOL));
const prevWeekend = monthDays(prevMonth).find((d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))!;
/** 다음 해 근무일 (촉진 계획·지정용 — 언제 돌려도 미래 날짜) */
const Y = Number(today.slice(0, 4)) + 1;
const futureWorkdays = eachDate(`${Y}-03-02`, `${Y}-03-31`).filter((d) => isWorkday(d, HOL));

function binary(res: Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

async function grant(orgId: string, userId: string, year: number, days: number) {
  await prisma.leaveLedger.create({ data: { organizationId: orgId, userId, year, kind: 'ADJUST', days: new Prisma.Decimal(days), note: '테스트' } });
}

describe('Attendance phase 7: leave promotion, month close, payroll export', () => {
  let app: INestApplication;
  let orgId: string;
  let exec: Client;
  let lead: Client;
  let emp: Client;
  let emp2: Client;
  let ownerId: string;
  let execId: string;
  let leadId: string;
  let empId: string;
  let emp2Id: string;
  let goneId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원', name: '임원' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원A' });
    const e2 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원B' });
    const g = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '퇴사자' });
    execId = ex.id;
    leadId = l.id;
    empId = e.id;
    emp2Id = e2.id;
    goneId = g.id;
    const tech = await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } });
    await prisma.department.update({ where: { id: tech.id }, data: { managerId: leadId } });
    await prisma.membership.updateMany({ where: { userId: goneId }, data: { employmentStatus: 'RESIGNED' } });
    await prisma.membership.updateMany({ where: { userId: { in: [leadId, empId, emp2Id, goneId] } }, data: { hireDate: new Date('2025-01-02T00:00:00Z') } });
    exec = await login(app, ex.email);
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    emp2 = await login(app, e2.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('연차 사용 촉진', () => {
    let svc: LeavePromotionService;
    const policy = normalizePolicy({});
    beforeAll(async () => {
      svc = app.get(LeavePromotionService);
      await grant(orgId, empId, Y, 5);
      await grant(orgId, goneId, Y, 3); // 퇴사자 — 제외
      await grant(orgId, ownerId, Y, 3); // 대표 — 제외 역할
      // 사원B 는 0일 → 대상 아님
    });

    it('round 1 notifies only eligible staff with unused leave, once', async () => {
      const r = await svc.runRound(orgId, Y, 1, policy, `${Y}-07-01`, null);
      expect(r).toMatchObject({ notified: 1, skipped: 0 });
      const rows = await prisma.leavePromotion.findMany({ where: { year: Y } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: empId, round: 1, kind: 'NOTICE', createdById: null });
      expect(Number(rows[0].unusedDays)).toBe(5);
      expect(rows[0].dueDate?.toISOString().slice(0, 10)).toBe(`${Y}-07-11`);
      expect(rows[0].deliveredAt).not.toBeNull();
      const n = await prisma.notification.findMany({ where: { userId: empId, type: 'SYSTEM', title: { contains: '연차 사용 촉진' } } });
      expect(n).toHaveLength(1);
      expect(n[0].title).toContain('5일');

      const again = await svc.runRound(orgId, Y, 1, policy, `${Y}-07-02`, null);
      expect(again).toMatchObject({ notified: 0, skipped: 1 });
      // 크론 경로도 멱등 (한 해 뒤 날짜로 돌리면 그해 차수만 본다)
      await svc.runDue(`${Y}-07-03`);
      expect(await prisma.leavePromotion.count({ where: { year: Y, kind: 'NOTICE', round: 1 } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: empId, title: { contains: '연차 사용 촉진' } } })).toBe(1);
      // 촉진일이 아니면 아무것도 안 한다
      expect((await svc.runDue(`${Y}-08-20`)).organizations).toBe(0);
    });

    it('employee sees the notice and submits planned dates', async () => {
      const mine = await emp.get(`/attendance/leave/promotion/mine?year=${Y}`);
      expect(mine.status).toBe(200);
      expect(mine.body.canSubmitPlan).toBe(true);
      expect(mine.body.records).toHaveLength(1);
      expect((await emp2.get(`/attendance/leave/promotion/mine?year=${Y}`)).body.canSubmitPlan).toBe(false);
      expect((await emp2.post('/attendance/leave/promotion/plan', { year: Y, dates: [futureWorkdays[0]] })).status).toBe(400);

      expect((await emp.post('/attendance/leave/promotion/plan', { year: Y, dates: [`${Y}-03-06`, `${Y}-03-07`].filter((d) => !isWorkday(d, HOL)) })).status).toBe(400);
      expect((await emp.post('/attendance/leave/promotion/plan', { year: Y, dates: futureWorkdays.slice(0, 6) })).status).toBe(400); // 5일보다 많음
      expect((await emp.post('/attendance/leave/promotion/plan', { year: Y, dates: [`${Y - 1}-12-01`] })).status).toBe(400);
      const ok = await emp.post('/attendance/leave/promotion/plan', { year: Y, dates: futureWorkdays.slice(0, 2), memo: '3월 초에 쉬겠습니다' });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ kind: 'PLAN', round: 1, dates: futureWorkdays.slice(0, 2), unusedDays: 5 });
      expect(ok.body.deliveredAt).toBeTruthy();
      const n = await prisma.notification.findMany({ where: { userId: leadId, title: { startsWith: '연차 사용 계획 제출' } } });
      expect(n).toHaveLength(1);
    });

    it('managers only: overview, manual run, designation, export', async () => {
      expect((await emp.get(`/attendance/leave/promotion?year=${Y}`)).status).toBe(403);
      expect((await lead.get(`/attendance/leave/promotion?year=${Y}`)).status).toBe(403);
      const ov = await exec.get(`/attendance/leave/promotion?year=${Y}`);
      expect(ov.status).toBe(200);
      const row = ov.body.rows.find((r: { member: { userId: string } }) => r.member.userId === empId);
      expect(row).toMatchObject({ unusedNow: 5, needsDesignation: true, plan: { dates: futureWorkdays.slice(0, 2) } });
      expect(row.notice1.dueDate).toBe(`${Y}-07-11`);
      expect(ov.body.rows.some((r: { member: { userId: string } }) => r.member.userId === ownerId)).toBe(false);

      expect((await emp.post('/attendance/leave/promotion/run', { round: 1 })).status).toBe(403);
      // 올해: 아직 1차가 없으면 2차 거부
      expect((await exec.post('/attendance/leave/promotion/run', { round: 2 })).status).toBe(400);
      await grant(orgId, emp2Id, Y - 1, 1);
      const run1 = await exec.post('/attendance/leave/promotion/run', { round: 1 });
      expect(run1.status).toBe(200);
      expect(run1.body).toMatchObject({ year: Y - 1, round: 1, notified: 1 });
      expect((await exec.post('/attendance/leave/promotion/run', { round: 1 })).body).toMatchObject({ notified: 0, skipped: 1 });
      expect(await prisma.auditLog.count({ where: { action: 'leave.promotion_run' } })).toBe(2);

      // 다음 해 2차: 남은 직원에게 통보 + 관리자에게 지정 대상 알림
      const r2 = await svc.runRound(orgId, Y, 2, policy, `${Y}-11-01`, null);
      expect(r2.notified).toBe(1);
      expect(await prisma.notification.count({ where: { userId: execId, title: { contains: '사용 시기 지정 대상' } } })).toBe(1);
      expect((await svc.runRound(orgId, Y, 2, policy, `${Y}-11-02`, null)).notified).toBe(0);

      const dates = futureWorkdays.slice(5, 8);
      expect((await emp.post('/attendance/leave/promotion/designate', { userId: empId, year: Y, dates })).status).toBe(403);
      expect((await exec.post('/attendance/leave/promotion/designate', { userId: emp2Id, year: Y, dates })).status).toBe(409); // 1차 통보 없음
      const d = await exec.post('/attendance/leave/promotion/designate', { userId: empId, year: Y, dates, memo: '프로젝트 종료 후' });
      expect(d.status).toBe(201);
      expect(d.body).toMatchObject({ kind: 'DESIGNATION', round: 2, dates, auto: false });
      const note = await prisma.notification.findFirstOrThrow({ where: { userId: empId, title: { startsWith: '[연차 사용 시기 지정]' } } });
      expect(note.body).toContain(dates[0]);
      const after = (await exec.get(`/attendance/leave/promotion?year=${Y}`)).body.rows.find((r: { member: { userId: string } }) => r.member.userId === empId);
      expect(after.needsDesignation).toBe(false);

      expect((await emp.get(`/attendance/leave/promotion/export?year=${Y}`)).status).toBe(403);
      const csv = await exec.get(`/attendance/leave/promotion/export?year=${Y}`);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      for (const k of ['촉진 통보', '사용 계획 제출', '사용 시기 지정', '자동(시스템)', '임원', `${Y}-07-11`]) expect(csv.text).toContain(k);
      expect(await prisma.auditLog.count({ where: { action: { in: ['leave.promotion_designated', 'leave.promotion_exported', 'leave.promotion_plan_submitted'] } } })).toBe(3);
    });
  });

  describe('월말 마감', () => {
    let pendingId: string;
    const [d1, d2, d3] = prevWorkdays;
    const body = (d: string, reason: string) => ({ workDate: d, clockInAt: kstAt(d, '09:00').toISOString(), clockOutAt: kstAt(d, '18:00').toISOString(), reason });

    it('only managers close past months', async () => {
      const c = await emp.post('/attendance/corrections', body(d1, '출근 누락'));
      expect(c.status).toBe(201);
      pendingId = c.body.id;
      expect((await emp.post('/attendance/close', { month: prevMonth })).status).toBe(403);
      expect((await lead.post('/attendance/close', { month: prevMonth })).status).toBe(403);
      expect((await exec.post('/attendance/close', { month: thisMonth })).status).toBe(400);
      const r = await exec.post('/attendance/close', { month: prevMonth });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ month: prevMonth, closed: true, closedBy: '임원' });
      expect((await exec.post('/attendance/close', { month: prevMonth })).status).toBe(409);
      const m = await emp.get(`/attendance/month?month=${prevMonth}`);
      expect(m.body.close).toMatchObject({ closed: true, closedBy: '임원' });
      expect((await emp.get(`/attendance/close?month=${prevMonth}`)).body.closed).toBe(true);
    });

    it('blocks creating and approving corrections in a closed month; rejecting is allowed', async () => {
      const blocked = await emp.post('/attendance/corrections', body(d2, '퇴근 누락'));
      expect(blocked.status).toBe(409);
      expect(blocked.body.message ?? blocked.text).toContain('마감');
      expect((await lead.post(`/attendance/corrections/${pendingId}/decide`, { decision: 'APPROVE' })).status).toBe(409);
      expect(await prisma.attendanceRecord.count({ where: { userId: empId, workDate: new Date(`${d1}T00:00:00Z`) } })).toBe(0);
      expect((await lead.post(`/attendance/corrections/${pendingId}/decide`, { decision: 'REJECT', note: '마감됨' })).status).toBe(200);
      // 이번 달 출퇴근은 그대로
      expect((await emp2.post('/attendance/clock-in', {})).status).toBe(200);
    });

    it('reopen requires a reason and is audited', async () => {
      expect((await emp.post('/attendance/close/reopen', { month: prevMonth, reason: '정정 필요' })).status).toBe(403);
      expect((await exec.post('/attendance/close/reopen', { month: prevMonth })).status).toBe(400);
      const r = await exec.post('/attendance/close/reopen', { month: prevMonth, reason: '사원A 출근 누락 정정' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ closed: false, reopenedBy: '임원', reopenReason: '사원A 출근 누락 정정' });
      expect((await exec.post('/attendance/close/reopen', { month: prevMonth, reason: '두 번' })).status).toBe(409);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'attendance.month_reopened' } });
      expect(log.metadata).toMatchObject({ month: prevMonth, reason: '사원A 출근 누락 정정' });
      expect(await prisma.auditLog.count({ where: { action: 'attendance.month_closed' } })).toBe(1);
      const c = await emp.post('/attendance/corrections', body(d3, '다시 열린 뒤'));
      expect(c.status).toBe(201);
      expect((await lead.post(`/attendance/corrections/${c.body.id}/decide`, { decision: 'APPROVE' })).status).toBe(200);
    });
  });

  describe('급여용 엑셀', () => {
    // 다음 날도 근무일인 날 (자정 넘긴 근무가 휴일에 걸치지 않게)
    const w1 = prevWorkdays.find((d, i) => i >= 3 && prevWorkdays[i + 1] === addDays(d, 1))!;
    const [w2, wLate, wUnpaid, wHalf] = prevWorkdays.slice(11, 15);
    beforeAll(async () => {
      const rec = (d: string, inHm: string, outDate: string, outHm: string) => prisma.attendanceRecord.create({
        data: { organizationId: orgId, userId: empId, workDate: new Date(`${d}T00:00:00Z`), clockInAt: kstAt(d, inHm), clockOutAt: kstAt(outDate, outHm) },
      });
      await rec(w1, '10:00', addDays(w1, 1), '01:00'); // 자정 넘김: 야간 3시간
      await rec(prevWeekend, '10:00', prevWeekend, '20:00'); // 휴일 근무
      await rec(wLate, '11:30', wLate, '20:30'); // 지각
      const leave = (type: 'SICK' | 'UNPAID' | 'HALF_AM', d: string, days: number) => prisma.leaveRequest.create({
        data: { organizationId: orgId, userId: empId, type, startDate: new Date(`${d}T00:00:00Z`), endDate: new Date(`${d}T00:00:00Z`), days: new Prisma.Decimal(days), status: 'APPROVED' },
      });
      await leave('SICK', w2, 1);
      await leave('UNPAID', wUnpaid, 1);
      await leave('HALF_AM', wHalf, 0.5);
      await exec.post('/attendance/close', { month: prevMonth });
    });

    it('is manager-only', async () => {
      expect((await emp.get(`/attendance/export/payroll?month=${prevMonth}`)).status).toBe(403);
      expect((await lead.get(`/attendance/export/payroll?month=${prevMonth}`)).status).toBe(403);
    });

    it('parses back with exceljs and matches the month summary', async () => {
      const res = await exec.get(`/attendance/export/payroll?month=${prevMonth}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      expect(res.headers['content-disposition']).toContain(`attendance-payroll-${prevMonth}.xlsx`);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as Buffer);
      const [sum, detail] = wb.worksheets;
      expect(sum.name).toBe(`급여 집계 ${prevMonth}`);
      const header = (sum.getRow(1).values as unknown[]).slice(1) as string[];
      const col = (h: string) => header.indexOf(h) + 1;
      let row: ExcelJS.Row | undefined;
      sum.eachRow((r, i) => { if (i > 1 && r.getCell(1).value === '사원A') row = r; });
      expect(row).toBeDefined();
      const names: unknown[] = [];
      sum.eachRow((r, i) => { if (i > 1) names.push(r.getCell(1).value); });
      expect(names).not.toContain('퇴사자'); // 그 달 기록 없는 퇴사자는 뺀다

      const m = await exec.get(`/attendance/month?month=${prevMonth}&userId=${empId}`);
      const s = m.body.summary;
      // [h]:mm 서식 셀은 exceljs 가 날짜(1899-12-30 기준)로 읽어 온다
      const mins = (h: string) => {
        const v = row!.getCell(col(h)).value;
        return Math.round(v instanceof Date ? (v.getTime() - Date.UTC(1899, 11, 30)) / 60_000 : Number(v) * 1440);
      };
      expect(mins('총 근무시간')).toBe(s.workMinutes);
      expect(mins('연장')).toBe(s.overtimeMinutes);
      expect(mins('야간')).toBe(s.nightMinutes);
      expect(mins('휴일')).toBe(s.holidayMinutes);
      expect(s.nightMinutes).toBe(180);
      expect(s.holidayMinutes).toBe(540);
      expect(row!.getCell(col('근무일')).value).toBe(s.workDays);
      expect(row!.getCell(col('출근일')).value).toBe(s.attendedDays);
      expect(row!.getCell(col('지각(회)')).value).toBe(s.lateCount);
      expect(s.lateCount).toBe(1);
      expect(row!.getCell(col('결근(일)')).value).toBe(s.absentCount);
      expect(row!.getCell(col('조퇴·근무부족(회)')).value).toBe(s.shortCount);
      expect(row!.getCell(col('병가(일)')).value).toBe(1);
      expect(row!.getCell(col('무급휴가(일)')).value).toBe(1);
      expect(row!.getCell(col('반차(일)')).value).toBe(0.5);
      expect(row!.getCell(col('유급 휴가 계(일)')).value).toBe(1.5);
      expect(s.leaveDays).toBe(2.5);

      expect(detail.name).toBe(`일별 상세 ${prevMonth}`);
      let empDays = 0;
      detail.eachRow((r, i) => { if (i > 1 && r.getCell(1).value === '사원A') empDays++; });
      expect(empDays).toBe(monthDays(prevMonth).length);
      expect(await prisma.auditLog.count({ where: { action: 'attendance.payroll_exported' } })).toBe(1);
    });

    it('open months are marked 미마감', async () => {
      const res = await exec.get(`/attendance/export/payroll?month=${thisMonth}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as Buffer);
      expect(wb.worksheets[0].name).toBe(`급여 집계 ${thisMonth} (미마감)`);
    });

    it('team month and CSV carry night/holiday minutes', async () => {
      const t = await exec.get(`/attendance/team/month?month=${prevMonth}`);
      const r = t.body.rows.find((x: { member: { userId: string } }) => x.member.userId === empId);
      expect(r.summary).toMatchObject({ nightMinutes: 180, holidayMinutes: 540 });
      expect(t.body.close.closed).toBe(true);
      const csv = await exec.get(`/attendance/export?month=${prevMonth}`);
      expect(csv.text.split('\r\n')[0]).toContain('야간(분),휴일(분)');
    });
  });

  it('policy stores promotion dates', async () => {
    expect((await exec.put('/attendance/policy', { promotionFirstDate: '13-01' })).status).toBe(400);
    const ok = await exec.put('/attendance/policy', { promotionFirstDate: '06-20', promotionSecondDate: '10-25', promotionReplyDays: 14 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ promotionFirstDate: '06-20', promotionSecondDate: '10-25', promotionReplyDays: 14 });
  });
});
