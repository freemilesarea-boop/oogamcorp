import { INestApplication } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { resetConfigCache } from '../src/config/configuration';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const DAY = 86400_000;
/** 한국 날짜 (UTC 자정) */
const kstDay = (now = new Date()) => {
  const k = new Date(now.getTime() + 9 * 3600_000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** 8단계: 알림 분류·일괄 처리·개인 설정·아침 요약, 대시보드 '오늘' */
describe('Notifications phase 8', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let emp: Client;
  let other: Client;
  let ownerId: string;
  let empId: string;
  let otherId: string;
  let leadId: string;
  const today = kstDay();
  const dayStartKst = new Date(today.getTime() - 9 * 3600_000);

  const notif = (userId: string, type: NotificationType, title: string, readAt: Date | null = null) =>
    prisma.notification.create({ data: { organizationId: orgId, userId, type, title, readAt }, select: { id: true } }).then((n) => n.id);

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크' });
    empId = e.id;
    otherId = o.id;
    leadId = l.id;
    emp = await login(app, e.email);
    other = await login(app, o.email);
  });
  afterAll(async () => {
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  describe('list filters', () => {
    beforeAll(async () => {
      await prisma.notification.deleteMany({ where: { userId: empId } });
      await notif(empId, 'TASK_ASSIGNED', '업무 배정');
      await notif(empId, 'MENTION', '멘션');
      await notif(empId, 'APPROVAL_REQUESTED', '결재 요청');
      await notif(empId, 'ANNOUNCEMENT', '공지');
      await notif(empId, 'SYSTEM', '시스템');
    });

    it('filters by comma-separated types and keeps single type working', async () => {
      const work = await emp.get('/notifications?types=TASK_ASSIGNED,TASK_DUE,MENTION,COMMENT');
      expect(work.status).toBe(200);
      expect(work.body.items.map((n: { title: string }) => n.title).sort()).toEqual(['멘션', '업무 배정'].sort());
      expect((await emp.get('/notifications?type=ANNOUNCEMENT')).body.items.map((n: { title: string }) => n.title)).toEqual(['공지']);
      const sys = await emp.get('/notifications?excludeTypes=TASK_ASSIGNED,TASK_DUE,MENTION,COMMENT,APPROVAL_REQUESTED,APPROVAL_COMPLETED,APPROVAL_CHANGES_REQUESTED,ANNOUNCEMENT');
      expect(sys.body.items.map((n: { title: string }) => n.title)).toEqual(['시스템']);
      expect((await emp.get('/notifications?types=NOPE')).status).toBe(400);
    });
  });

  describe('bulk actions', () => {
    it('bulk-read and bulk-delete only touch own notifications', async () => {
      await prisma.notification.deleteMany({ where: { userId: { in: [empId, otherId] } } });
      const mine = [await notif(empId, 'SYSTEM', 'a'), await notif(empId, 'SYSTEM', 'b'), await notif(empId, 'SYSTEM', 'c')];
      const theirs = await notif(otherId, 'SYSTEM', 'x');

      const r = await emp.post('/notifications/bulk-read', { ids: [mine[0], mine[1], theirs] });
      expect(r.status).toBe(200);
      expect(r.body.updated).toBe(2);
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: theirs } })).readAt).toBeNull();
      expect((await emp.get('/notifications/unread-count')).body.count).toBe(1);

      const d = await emp.post('/notifications/bulk-delete', { ids: [mine[2], theirs] });
      expect(d.status).toBe(200);
      expect(d.body.deleted).toBe(1);
      expect(await prisma.notification.count({ where: { id: theirs } })).toBe(1);

      // 검증: 빈 목록·uuid 아님·500개 초과·알 수 없는 필드
      expect((await emp.post('/notifications/bulk-read', { ids: [] })).status).toBe(400);
      expect((await emp.post('/notifications/bulk-read', { ids: ['nope'] })).status).toBe(400);
      expect((await emp.post('/notifications/bulk-delete', { ids: Array.from({ length: 501 }, () => mine[0]) })).status).toBe(400);
      expect((await emp.post('/notifications/bulk-delete', { ids: [mine[0]], userId: otherId })).status).toBe(400);
    });

    it('deletes all read notifications (own only)', async () => {
      await prisma.notification.deleteMany({ where: { userId: { in: [empId, otherId] } } });
      await notif(empId, 'SYSTEM', 'read-1', new Date());
      await notif(empId, 'SYSTEM', 'read-2', new Date());
      await notif(empId, 'SYSTEM', 'unread');
      await notif(otherId, 'SYSTEM', 'other-read', new Date());
      const r = await emp.del('/notifications/read');
      expect(r.status).toBe(200);
      expect(r.body.deleted).toBe(2);
      expect((await emp.get('/notifications')).body.items.map((n: { title: string }) => n.title)).toEqual(['unread']);
      expect(await prisma.notification.count({ where: { userId: otherId } })).toBe(1);
    });
  });

  describe('preferences', () => {
    it('returns defaults and updates own preferences', async () => {
      const g = await other.get('/notifications/preferences');
      expect(g.status).toBe(200);
      expect(g.body).toEqual(expect.objectContaining({ digestEnabled: true, digestHour: 8, pushMutedTypes: [], emailEnabled: true }));

      const p = await other.put('/notifications/preferences', { digestEnabled: false, pushMutedTypes: ['ANNOUNCEMENT', 'COMMENT', 'COMMENT'] });
      expect(p.status).toBe(200);
      expect(p.body.digestEnabled).toBe(false);
      expect(p.body.pushMutedTypes.sort()).toEqual(['ANNOUNCEMENT', 'COMMENT']);
      expect((await other.get('/notifications/preferences')).body.pushMutedTypes.sort()).toEqual(['ANNOUNCEMENT', 'COMMENT']);
      // 다른 사용자에게는 영향 없음
      expect((await emp.get('/notifications/preferences')).body.digestEnabled).toBe(true);

      expect((await other.put('/notifications/preferences', { pushMutedTypes: ['BOGUS'] })).status).toBe(400);
      expect((await other.put('/notifications/preferences', { digestHour: 24 })).status).toBe(400);
      expect((await other.put('/notifications/preferences', { userId: empId })).status).toBe(400);
    });
  });

  describe('dashboard today + digest', () => {
    let approvalId: string;

    beforeAll(async () => {
      // 업무: 지난 마감 1, 오늘 마감 1, 다음 주 1 (emp 담당)
      const mk = async (title: string, due: Date) => {
        const t = await prisma.task.create({ data: { organizationId: orgId, title, createdById: empId, dueDate: due } });
        await prisma.taskAssignee.create({ data: { taskId: t.id, userId: empId } });
      };
      await mk('지난 업무', new Date(today.getTime() - 2 * DAY));
      await mk('오늘 업무', today);
      await mk('다음 주 업무', new Date(today.getTime() + 7 * DAY));

      // 일정: 오늘 회의(emp 참석), 오늘 종일, 내일 회의, 어제 종일, 거절한 회의
      const ev = (body: object) => owner.post('/calendar/events', body);
      const at = (h: number) => new Date(dayStartKst.getTime() + h * 3600_000).toISOString();
      expect((await ev({ title: '오늘 회의', startAt: at(10), endAt: at(11), attendeeIds: [empId] })).status).toBe(201);
      expect((await emp.post('/calendar/events', { title: '오늘 종일', startAt: ymd(today), endAt: ymd(today), allDay: true })).status).toBe(201);
      expect((await ev({ title: '내일 회의', startAt: at(34), endAt: at(35), attendeeIds: [empId] })).status).toBe(201);
      expect((await emp.post('/calendar/events', { title: '어제 종일', startAt: ymd(new Date(today.getTime() - DAY)), endAt: ymd(new Date(today.getTime() - DAY)), allDay: true })).status).toBe(201);
      const declined = await ev({ title: '거절한 회의', startAt: at(14), endAt: at(15), attendeeIds: [empId] });
      expect((await emp.post(`/calendar/events/${declined.body.id}/respond`, { response: 'DECLINED' })).status).toBeLessThan(300);

      // 결재: emp → lead (lead 차례)
      const a = await emp.post('/approvals', { type: 'EXPENSE', title: '간식 구매', content: 'c', amount: '50000', approverIds: [leadId], submit: true });
      expect(a.body.status).toBe('PENDING');
      approvalId = a.body.id;

      // 근태: emp 의 출퇴근 수정 요청 (어제) → owner 가 승인 대기
      const y = ymd(new Date(today.getTime() - DAY));
      const c = await emp.post('/attendance/corrections', { workDate: y, clockInAt: `${y}T00:30:00.000Z`, clockOutAt: `${y}T09:30:00.000Z`, reason: '깜빡함' });
      expect(c.status).toBe(201);
    });

    it('returns the today section on the dashboard', async () => {
      const r = await emp.get('/dashboard');
      expect(r.status).toBe(200);
      const t = r.body.today;
      expect(t.date).toBe(ymd(today));
      expect(t.events.map((e: { title: string }) => e.title)).toEqual(['오늘 종일', '오늘 회의']);
      expect(t.events[1]).toEqual(expect.objectContaining({ allDay: false, organizer: false, kind: 'EVENT' }));
      expect(t.tasks.overdueCount).toBe(1);
      expect(t.tasks.dueTodayCount).toBe(1);
      expect(t.tasks.items.map((x: { title: string; overdue: boolean }) => [x.title, x.overdue])).toEqual([['지난 업무', true], ['오늘 업무', false]]);
      expect(t.approvals).toEqual(expect.objectContaining({ count: 0, items: [] }));
      expect(Array.isArray(t.myLeave)).toBe(true);
      expect(t.clock).toEqual(expect.objectContaining({ date: ymd(today), clockInAt: null, clockOutAt: null }));
      // 기존 필드 유지
      expect(r.body.tasks.overdue).toBe(1);

      const lead = await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: leadId } })).email);
      const lt = (await lead.get('/dashboard')).body.today;
      expect(lt.approvals.count).toBe(1);
      expect(lt.approvals.items[0]).toEqual(expect.objectContaining({ id: approvalId, title: '간식 구매', requester: expect.objectContaining({ id: empId }) }));

      const od = (await owner.get('/dashboard')).body;
      expect(od.today.attendance.total).toBeGreaterThanOrEqual(1);
      expect(od.today.attendance.items[0]).toEqual(expect.objectContaining({ kind: 'CORRECTION', label: '출퇴근 수정 요청' }));
      expect(od.approvals.attendanceCount).toBe(od.today.attendance.total);
    });

    it('digest cron: 404 without CRON_SECRET, 401 without valid secret', async () => {
      delete process.env.CRON_SECRET;
      resetConfigCache();
      expect((await emp.get('/notifications/digest/cron')).status).toBe(404);
      process.env.CRON_SECRET = 'digest-secret';
      resetConfigCache();
      expect((await emp.agent.get('/api/v1/notifications/digest/cron')).status).toBe(401);
      expect((await emp.agent.get('/api/v1/notifications/digest/cron').set('Authorization', 'Bearer wrong')).status).toBe(401);
    });

    it('sends one SYSTEM digest per eligible user and is idempotent', async () => {
      process.env.CRON_SECRET = 'digest-secret';
      resetConfigCache();
      await prisma.notification.deleteMany({ where: { title: '오늘의 업무 요약' } });
      // emp 는 SYSTEM 푸시를 꺼도 인앱 요약은 받는다 / other 는 요약 끔(앞 테스트)
      await emp.put('/notifications/preferences', { pushMutedTypes: ['SYSTEM'] });
      const run = () => emp.agent.get('/api/v1/notifications/digest/cron').set('Authorization', 'Bearer digest-secret');
      const r1 = await run();
      expect(r1.status).toBe(200);
      expect(r1.body.date).toBe(ymd(today));

      const digests = await prisma.notification.findMany({ where: { title: '오늘의 업무 요약' }, orderBy: { createdAt: 'asc' } });
      const byUser = new Map(digests.map((d) => [d.userId, d]));
      expect(digests.length).toBe(byUser.size); // 사용자당 1건
      const e = byUser.get(empId)!;
      expect(e.type).toBe('SYSTEM');
      expect(e.link).toBe('/admin');
      expect(e.body).toBe('마감 지남 1 · 오늘 마감 1 · 일정 2');
      expect(byUser.get(leadId)?.body).toMatch(/결재 대기 1/);
      expect(byUser.get(ownerId)?.body).toMatch(/근태 승인 1/);
      expect(byUser.has(otherId)).toBe(false); // 요약 끔
      expect(r1.body.sent).toBe(digests.length);

      const r2 = await run();
      expect(r2.status).toBe(200);
      expect(r2.body.sent).toBe(0);
      expect(await prisma.notification.count({ where: { title: '오늘의 업무 요약' } })).toBe(digests.length);
    });
  });
});
