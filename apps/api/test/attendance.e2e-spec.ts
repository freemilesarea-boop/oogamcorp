import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';
import { LeaveService } from '../src/modules/attendance/leave.service';

describe('Attendance & leave', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let lead: Client;
  let emp: Client;
  let other: Client;
  let ownerId: string;
  let leadId: string;
  let empId: string;
  let otherId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '타팀' });
    leadId = l.id;
    empId = e.id;
    otherId = o.id;
    const tech = await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } });
    await prisma.department.update({ where: { id: tech.id }, data: { managerId: leadId } });
    await prisma.membership.updateMany({ where: { userId: { in: [leadId, empId, otherId] } }, data: { hireDate: new Date('2026-12-11T00:00:00Z') } });
    exec = await login(app, ex.email);
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('clock in/out', () => {
    it('clocks in once, records IP, and clocks out', async () => {
      const t0 = await emp.get('/attendance/today');
      expect(t0.status).toBe(200);
      expect(t0.body.record).toBeNull();
      expect(t0.body.policy.latestStart).toBe('11:00');
      expect((await emp.post('/attendance/clock-out', {})).status).toBe(400);
      const a = await emp.post('/attendance/clock-in', {});
      expect(a.status).toBe(200);
      expect(a.body.record.clockInAt).toBeTruthy();
      expect((await emp.post('/attendance/clock-in', {})).status).toBe(409);
      const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { userId: empId } });
      expect(rec.clockInIp).toBeTruthy();
      const b = await emp.post('/attendance/clock-out', { note: '야근' });
      expect(b.status).toBe(200);
      expect(b.body.record.clockOutAt).toBeTruthy();
    });

    it('scopes who can see whose records', async () => {
      const month = new Date().toISOString().slice(0, 7);
      expect((await emp.get(`/attendance/month?month=${month}`)).status).toBe(200);
      expect((await other.get(`/attendance/month?month=${month}&userId=${empId}`)).status).toBe(403);
      expect((await lead.get(`/attendance/month?month=${month}&userId=${empId}`)).status).toBe(200);
      expect((await lead.get(`/attendance/month?month=${month}&userId=${otherId}`)).status).toBe(403);
      expect((await exec.get(`/attendance/month?month=${month}&userId=${otherId}`)).status).toBe(200);
      const team = await lead.get(`/attendance/team/month?month=${month}`);
      expect(team.status).toBe(200);
      const ids = team.body.rows.map((r: { member: { userId: string } }) => r.member.userId);
      expect(ids).toContain(empId);
      expect(ids).not.toContain(otherId);
      const board = await exec.get('/attendance/team/board');
      expect(board.status).toBe(200);
    });

    it('exports CSV for managers only', async () => {
      const month = new Date().toISOString().slice(0, 7);
      const res = await exec.get(`/attendance/export?month=${month}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.text).toContain('사원');
      expect((await emp.get(`/attendance/export?month=${month}`)).status).toBe(403);
    });

    it('policy is readable by all, editable only by managers', async () => {
      expect((await emp.get('/attendance/policy')).status).toBe(200);
      expect((await emp.put('/attendance/policy', { latestStart: '12:00' })).status).toBe(403);
      expect((await exec.put('/attendance/policy', { officeIps: ['not-an-ip'] })).status).toBe(400);
      const ok = await exec.put('/attendance/policy', { officeIps: ['203.0.113.'] });
      expect(ok.status).toBe(200);
      expect(ok.body.officeIps).toEqual(['203.0.113.']);
    });
  });

  describe('corrections', () => {
    let id: string;
    it('employee requests a fix; department lead approves', async () => {
      const res = await emp.post('/attendance/corrections', { workDate: '2026-12-10', clockInAt: '2026-12-10T00:30:00.000Z', clockOutAt: '2026-12-10T09:30:00.000Z', reason: '출근 버튼을 깜빡함' });
      expect(res.status).toBe(201);
      id = res.body.id;
      expect((await emp.post('/attendance/corrections', { workDate: '2026-12-10', clockInAt: '2026-12-10T00:30:00.000Z', reason: '중복' })).status).toBe(409);
      const n = await prisma.notification.findMany({ where: { userId: leadId, type: 'APPROVAL_REQUESTED' } });
      expect(n.length).toBeGreaterThan(0);
      expect((await other.post(`/attendance/corrections/${id}/decide`, { decision: 'APPROVE' })).status).toBe(403);
      expect((await emp.post(`/attendance/corrections/${id}/decide`, { decision: 'APPROVE' })).status).toBe(403);
      const ok = await lead.post(`/attendance/corrections/${id}/decide`, { decision: 'APPROVE' });
      expect(ok.status).toBe(200);
      expect((await prisma.attendanceCorrection.findUniqueOrThrow({ where: { id } })).status).toBe('APPROVED');
      const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { userId: empId, workDate: new Date('2026-12-10T00:00:00Z') } });
      expect(rec.adjusted).toBe(true);
      expect(rec.clockInAt?.toISOString()).toBe('2026-12-10T00:30:00.000Z');
      expect((await lead.post(`/attendance/corrections/${id}/decide`, { decision: 'APPROVE' })).status).toBe(409);
      expect((await lead.get('/attendance/corrections?view=approvals')).body).toHaveLength(0);
      expect((await emp.get('/attendance/corrections')).body[0]).toMatchObject({ status: 'APPROVED' });
    });

    it('rejects future dates and bad ranges', async () => {
      expect((await emp.post('/attendance/corrections', { workDate: '2030-01-02', clockInAt: '2030-01-02T00:30:00.000Z', reason: '미래' })).status).toBe(400);
      expect((await emp.post('/attendance/corrections', { workDate: '2026-12-09', clockInAt: '2026-12-09T09:00:00.000Z', clockOutAt: '2026-12-09T01:00:00.000Z', reason: '역순' })).status).toBe(400);
    });
  });

  describe('leave', () => {
    it('managers set balances; employees cannot', async () => {
      expect((await emp.post('/attendance/leave/set-balance', { userId: empId, year: 2027, remaining: 30, note: '셀프' })).status).toBe(403);
      const r = await exec.post('/attendance/leave/set-balance', { userId: empId, year: 2027, remaining: 2, note: '초기 잔여' });
      expect(r.status).toBe(200);
      expect(r.body.remaining).toBe(2);
      const again = await exec.post('/attendance/leave/set-balance', { userId: empId, year: 2027, remaining: 2, note: '그대로' });
      expect(again.body.remaining).toBe(2);
      expect(await prisma.leaveLedger.count({ where: { userId: empId, year: 2027 } })).toBe(1);
    });

    let reqId: string;
    it('requests leave (weekend excluded), blocks overlap and overdraw', async () => {
      // 2027-03-05(금) ~ 03-08(월) → 근무일 2일
      const res = await emp.post('/attendance/leave/requests', { type: 'ANNUAL', startDate: '2027-03-05', endDate: '2027-03-08', reason: '가족 여행' });
      expect(res.status).toBe(201);
      expect(res.body.days).toBe(2);
      expect(res.body.status).toBe('PENDING');
      reqId = res.body.id;
      const bal = await emp.get('/attendance/leave/balance?year=2027');
      expect(bal.body.pending).toBe(2);
      expect(bal.body.available).toBe(0);
      expect((await emp.post('/attendance/leave/requests', { type: 'HALF_AM', startDate: '2027-03-15', endDate: '2027-03-15' })).status).toBe(400);
      expect((await emp.post('/attendance/leave/requests', { type: 'SICK', startDate: '2027-03-08', endDate: '2027-03-09' })).status).toBe(409);
      expect((await emp.post('/attendance/leave/requests', { type: 'ANNUAL', startDate: '2027-12-31', endDate: '2028-01-03' })).status).toBe(400);
      expect((await emp.post('/attendance/leave/requests', { type: 'HALF_AM', startDate: '2027-03-15', endDate: '2027-03-16' })).status).toBe(400);
    });

    it('approver sees it; approval deducts and adds a calendar event', async () => {
      const box = await lead.get('/attendance/leave/requests?view=approvals');
      expect(box.body.map((r: { id: string }) => r.id)).toContain(reqId);
      expect((await other.get('/attendance/leave/requests?view=approvals')).body).toHaveLength(0);
      expect((await other.post(`/attendance/leave/requests/${reqId}/decide`, { decision: 'APPROVE' })).status).toBe(403);
      const ok = await lead.post(`/attendance/leave/requests/${reqId}/decide`, { decision: 'APPROVE', note: '잘 다녀와요' });
      expect(ok.body).toMatchObject({ status: 'APPROVED' });
      expect(ok.body.status).toBe('APPROVED');
      const bal = await emp.get('/attendance/leave/balance?year=2027');
      expect(bal.body).toMatchObject({ remaining: 0, used: 2, pending: 0 });
      const r = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: reqId } });
      const ev = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: r.calendarEventId! } });
      expect(ev).toMatchObject({ kind: 'LEAVE', allDay: true, leaveType: '연차', createdById: empId });
      const n = await prisma.notification.findMany({ where: { userId: empId, type: 'APPROVAL_COMPLETED', title: { startsWith: '휴가' } } });
      expect(n.length).toBe(1);
    });

    it('sick leave does not deduct; cancel restores annual leave', async () => {
      const s = await emp.post('/attendance/leave/requests', { type: 'SICK', startDate: '2027-04-06', endDate: '2027-04-06' });
      expect(s.status).toBe(201);
      await lead.post(`/attendance/leave/requests/${s.body.id}/decide`, { decision: 'APPROVE' });
      expect((await emp.get('/attendance/leave/balance?year=2027')).body.remaining).toBe(0);
      const c = await emp.post(`/attendance/leave/requests/${reqId}/cancel`, {});
      expect(c.status).toBe(200);
      expect(c.body.status).toBe('CANCELLED');
      expect((await emp.get('/attendance/leave/balance?year=2027')).body.remaining).toBe(2);
      const r = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: reqId } });
      const ev = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: r.calendarEventId! } });
      expect(ev.deletedAt).not.toBeNull();
      expect((await emp.post(`/attendance/leave/requests/${reqId}/cancel`, {})).status).toBe(409);
    });

    it('rejection notifies the requester', async () => {
      const h = await emp.post('/attendance/leave/requests', { type: 'HALF_PM', startDate: '2027-05-04', endDate: '2027-05-04' });
      expect(h.body).toMatchObject({ days: 0.5 });
      const rj = await exec.post(`/attendance/leave/requests/${h.body.id}/decide`, { decision: 'REJECT', note: '바쁜 시기' });
      expect(rj.body.status).toBe('REJECTED');
      const n = await prisma.notification.findMany({ where: { userId: empId, type: 'APPROVAL_CHANGES_REQUESTED' } });
      expect(n.length).toBe(1);
    });

    it('owner with no approver is auto-approved', async () => {
      await owner.post('/attendance/leave/adjust', { userId: ownerId, year: 2027, days: 3, note: '대표 연차' });
      const r = await owner.post('/attendance/leave/requests', { type: 'ANNUAL', startDate: '2027-06-01', endDate: '2027-06-01' });
      expect(r.status).toBe(201);
      expect(r.body.status).toBe('APPROVED');
    });

    it('ledger and overview', async () => {
      const l = await emp.get('/attendance/leave/ledger?year=2027');
      expect(l.status).toBe(200);
      expect(l.body.map((x: { kind: string }) => x.kind)).toEqual(['ADJUST', 'USE', 'RESTORE']);
      expect((await emp.get(`/attendance/leave/ledger?year=2027&userId=${otherId}`)).status).toBe(403);
      const ov = await lead.get('/attendance/leave/overview?year=2027');
      expect(ov.body.rows.map((r: { member: { userId: string } }) => r.member.userId)).toContain(empId);
    });
  });

  describe('accrual', () => {
    it('grants monthly and annual leave idempotently, skipping OWNER', async () => {
      const svc = app.get(LeaveService);
      const first = await svc.runAccrual('2027-03-15');
      expect(first.granted).toBeGreaterThan(0);
      const again = await svc.runAccrual('2027-03-15');
      expect(again.granted).toBe(0);
      const keys = (await prisma.leaveLedger.findMany({ where: { userId: empId, kind: 'GRANT' }, orderBy: { sourceKey: 'asc' } })).map((g) => g.sourceKey);
      // 2026-12-11 입사 → 2027-01-11, 02-11, 03-11 월차 + 2027 회계연도 비례 연차
      expect(keys).toEqual(expect.arrayContaining(['annual:2027', 'monthly:1', 'monthly:2', 'monthly:3']));
      expect(keys).not.toContain('monthly:4');
      expect(await prisma.leaveLedger.count({ where: { userId: ownerId, kind: 'GRANT' } })).toBe(0);
    });

    it('cron requires the secret', async () => {
      const request = (await import('supertest')).default;
      const res = await request(app.getHttpServer()).get('/api/v1/attendance/cron');
      expect([401, 404]).toContain(res.status);
    });
  });
});
