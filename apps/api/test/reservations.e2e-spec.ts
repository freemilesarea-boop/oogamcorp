import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { drainPending } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { ReservationsCronService } from '../src/modules/reservations/reservations-cron.service';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const KST = 9 * 3_600_000;
const DAY = 86_400_000;
const kstToday = () => {
  const k = new Date(Date.now() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => ymd(new Date(kstToday().getTime() + n * DAY));
/** n일 뒤 한국 시간 hh:mm (ISO) */
const at = (n: number, hm: string) => new Date(`${plusDays(n)}T${hm}:00+09:00`).toISOString();

/** 11단계: 회의실·장비 예약 */
describe('Reservations (rooms & equipment booking)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let manager: Client;
  let managerId: string;
  let employee: Client;
  let employeeId: string;
  let employee2: Client;
  let employee2Id: string;
  let guest: Client;
  let roomId: string;

  const cron = (secret?: string) => {
    const r = request(app.getHttpServer()).get('/api/v1/reservations/cron');
    return secret ? r.set('Authorization', `Bearer ${secret}`) : r;
  };
  const book = (c: Client, body: Record<string, unknown>) => c.post('/reservations/bookings', { title: '회의', ...body });
  const notes = (userId: string, contains: string) =>
    prisma.notification.findMany({ where: { userId, title: { contains } } });

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const m = await createUser(orgId, 'MANAGER', { name: '김매니저' });
    const e1 = await createUser(orgId, 'EMPLOYEE', { name: '이직원' });
    const e2 = await createUser(orgId, 'EMPLOYEE', { name: '박직원' });
    const g = await createUser(orgId, 'GUEST');
    managerId = m.id;
    employeeId = e1.id;
    employee2Id = e2.id;
    manager = await login(app, m.email);
    employee = await login(app, e1.email);
    employee2 = await login(app, e2.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  describe('resources & permissions', () => {
    it('only reservations.manage can create resources; changes are audit-logged', async () => {
      expect((await employee.post('/reservations/resources', { name: '대회의실' })).status).toBe(403);
      const res = await manager.post('/reservations/resources', { name: '대회의실', location: '본관 3층', capacity: 12, type: 'ROOM' });
      expect(res.status).toBe(201);
      roomId = res.body.id;
      expect(res.body).toMatchObject({ openMinute: 480, closeMinute: 1320, minDurationMin: 30, maxDurationMin: 240, canBook: true });
      const upd = await manager.patch(`/reservations/resources/${roomId}`, { capacity: 14 });
      expect(upd.status).toBe(200);
      const logs = await prisma.auditLog.findMany({ where: { organizationId: orgId, entityId: roomId }, orderBy: { createdAt: 'asc' } });
      expect(logs.map((l) => l.action)).toEqual(['reservation.resource.created', 'reservation.resource.updated']);
      expect((await manager.post('/reservations/resources', { name: '대회의실' })).status).toBe(409);
    });

    it('validates rules and approvers', async () => {
      expect((await manager.post('/reservations/resources', { name: 'X', openMinute: 600, closeMinute: 500 })).status).toBe(400);
      expect((await manager.post('/reservations/resources', { name: 'Y', requiresApproval: true })).status).toBe(400);
    });

    it('everyone (incl. guest) can list resources; inactive ones are hidden from non-managers', async () => {
      expect((await guest.get('/reservations/resources')).status).toBe(200);
      const off = await manager.post('/reservations/resources', { name: '창고 장비', type: 'EQUIPMENT', active: false });
      expect(off.status).toBe(201);
      const list = await employee.get('/reservations/resources');
      expect(list.body.map((r: { name: string }) => r.name)).toEqual(['대회의실']);
      const all = await manager.get('/reservations/resources?inactive=true');
      expect(all.body).toHaveLength(2);
      expect((await employee.get(`/reservations/resources/${off.body.id}`)).status).toBe(404);
    });

    it('unified search finds resources by name/location for everyone', async () => {
      const r = await employee.get('/search?q=본관');
      expect(r.status).toBe(200);
      const g = r.body.groups.find((x: { type: string }) => x.type === 'resources');
      expect(g.items[0]).toMatchObject({ id: roomId, title: '대회의실', href: `/admin/reservations?resource=${roomId}` });
      const inactive = await employee.get('/search?q=창고');
      expect(inactive.body.groups.find((x: { type: string }) => x.type === 'resources')).toBeUndefined();
    });
  });

  describe('overlap & rules', () => {
    it('rejects overlapping bookings with a friendly Korean error; touching boundaries are allowed', async () => {
      const a = await book(employee, { resourceId: roomId, startAt: at(2, '10:00'), endAt: at(2, '11:00'), attendeeIds: [employee2Id] });
      expect(a.status).toBe(201);
      expect(a.body.status).toBe('CONFIRMED');
      const clash = await book(employee2, { resourceId: roomId, startAt: at(2, '10:30'), endAt: at(2, '11:30') });
      expect(clash.status).toBe(409);
      expect(clash.body.message).toContain('이미 예약된 시간입니다');
      expect(clash.body.message).toContain('10:00~11:00');
      const inside = await book(employee2, { resourceId: roomId, startAt: at(2, '10:15'), endAt: at(2, '10:45') });
      expect(inside.status).toBe(409);
      expect((await book(employee2, { resourceId: roomId, startAt: at(2, '11:00'), endAt: at(2, '12:00') })).status).toBe(201);
      expect((await book(employee2, { resourceId: roomId, startAt: at(2, '09:30'), endAt: at(2, '10:00') })).status).toBe(201);
      // 참석자에게 확정 알림
      expect(await notes(employee2Id, '예약이 확정되었습니다')).toHaveLength(1);
    });

    it('enforces bookable hours, duration and advance window', async () => {
      const early = await book(employee, { resourceId: roomId, startAt: at(3, '07:00'), endAt: at(3, '08:00') });
      expect(early.status).toBe(400);
      expect(early.body.message).toContain('08:00~22:00');
      expect((await book(employee, { resourceId: roomId, startAt: at(3, '21:30'), endAt: at(3, '22:30') })).status).toBe(400);
      expect((await book(employee, { resourceId: roomId, startAt: at(3, '21:00'), endAt: at(3, '22:00') })).status).toBe(201);
      const short = await book(employee, { resourceId: roomId, startAt: at(3, '13:00'), endAt: at(3, '13:15') });
      expect(short.status).toBe(400);
      expect(short.body.message).toContain('최소 30분');
      const long = await book(employee, { resourceId: roomId, startAt: at(3, '09:00'), endAt: at(3, '14:00') });
      expect(long.status).toBe(400);
      expect(long.body.message).toContain('최대 4시간');
      const far = await book(employee, { resourceId: roomId, startAt: at(61, '10:00'), endAt: at(61, '11:00') });
      expect(far.status).toBe(400);
      expect(far.body.message).toContain('60일 이내');
      expect((await book(employee, { resourceId: roomId, startAt: at(60, '10:00'), endAt: at(60, '11:00') })).status).toBe(201);
      expect((await book(employee, { resourceId: roomId, startAt: at(-1, '10:00'), endAt: at(-1, '11:00') })).status).toBe(400);
    });

    it('restricts booking to allowed roles/departments', async () => {
      const r = await manager.post('/reservations/resources', { name: '임원 차량', type: 'VEHICLE', allowedRoleKeys: ['EXECUTIVE'] });
      expect(r.status).toBe(201);
      expect((await book(employee, { resourceId: r.body.id, startAt: at(4, '10:00'), endAt: at(4, '11:00') })).status).toBe(403);
      // 관리 권한자는 제한 없음
      expect((await book(manager, { resourceId: r.body.id, startAt: at(4, '10:00'), endAt: at(4, '11:00') })).status).toBe(201);
    });

    it('concurrent requests for the same slot: exactly one succeeds (API)', async () => {
      const clients = [employee, employee2, manager, owner, employee, employee2];
      const results = await Promise.all(clients.map((c) => book(c, { resourceId: roomId, startAt: at(5, '15:00'), endAt: at(5, '16:00') })));
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(clients.length - 1);
      for (const r of results.filter((x) => x.status === 409)) expect(r.body.message).toContain('이미 예약된 시간입니다');
    });

    it('concurrent raw inserts bypassing the service: the DB exclusion constraint lets exactly one through', async () => {
      const startAt = new Date(at(6, '15:00'));
      const endAt = new Date(at(6, '16:30'));
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) =>
          prisma.booking.create({ data: { organizationId: orgId, resourceId: roomId, title: `동시 ${i}`, organizerId: employeeId, startAt, endAt: new Date(endAt.getTime() - i * 60_000) } }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      // 취소·거절된 예약은 제약 대상이 아니다
      const won = (results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value;
      await prisma.booking.update({ where: { id: won.id }, data: { status: 'CANCELED' } });
      await expect(prisma.booking.create({ data: { organizationId: orgId, resourceId: roomId, title: '재예약', organizerId: employeeId, startAt, endAt } })).resolves.toBeTruthy();
    });
  });

  describe('approval flow', () => {
    let approvalRoomId: string;
    it('pending bookings notify approvers and block the slot; approvers confirm or reject', async () => {
      const r = await manager.post('/reservations/resources', { name: '세미나실', requiresApproval: true, approverIds: [managerId] });
      expect(r.status).toBe(201);
      approvalRoomId = r.body.id;
      const p = await book(employee, { resourceId: approvalRoomId, title: '외부 미팅', startAt: at(7, '10:00'), endAt: at(7, '11:00'), attendeeIds: [employee2Id] });
      expect(p.status).toBe(201);
      expect(p.body.status).toBe('PENDING');
      expect(await notes(managerId, '예약 승인 요청')).toHaveLength(1);
      // 승인 대기도 슬롯을 막는다
      expect((await book(employee2, { resourceId: approvalRoomId, startAt: at(7, '10:30'), endAt: at(7, '11:30') })).status).toBe(409);

      const queue = await manager.get('/reservations/bookings/approvals');
      expect(queue.body.map((b: { id: string }) => b.id)).toEqual([p.body.id]);
      expect(queue.body[0].canDecide).toBe(true);
      expect((await employee.get('/reservations/bookings/approvals')).body).toHaveLength(0);
      expect((await employee.post(`/reservations/bookings/${p.body.id}/approve`)).status).toBe(403);
      expect((await owner.post(`/reservations/bookings/${p.body.id}/approve`)).status).toBe(403);

      const ok = await manager.post(`/reservations/bookings/${p.body.id}/approve`);
      expect(ok.status).toBe(201);
      expect(ok.body.status).toBe('CONFIRMED');
      expect(await notes(employeeId, '예약이 확정되었습니다: 외부 미팅')).toHaveLength(1);
      expect(await notes(employee2Id, '예약이 확정되었습니다: 외부 미팅')).toHaveLength(1);
      expect((await manager.post(`/reservations/bookings/${p.body.id}/approve`)).status).toBe(400);
    });

    it('rejection frees the slot; approvers book without approval', async () => {
      const p = await book(employee, { resourceId: approvalRoomId, startAt: at(7, '14:00'), endAt: at(7, '15:00') });
      const rej = await manager.post(`/reservations/bookings/${p.body.id}/reject`, { note: '행사 준비로 사용 불가' });
      expect(rej.status).toBe(201);
      expect(rej.body.status).toBe('REJECTED');
      expect(await notes(employeeId, '예약이 거절되었습니다')).toHaveLength(1);
      const mine = await manager.post('/reservations/bookings', { title: '내부', resourceId: approvalRoomId, startAt: at(7, '14:00'), endAt: at(7, '15:00') });
      expect(mine.status).toBe(201);
      expect(mine.body.status).toBe('CONFIRMED');
    });
  });

  describe('recurrence', () => {
    it('creates a daily series and edits "this occurrence" vs "whole series"', async () => {
      const s = await book(employee, { resourceId: roomId, title: '스탠드업', startAt: at(10, '09:00'), endAt: at(10, '09:30'), recurrence: { frequency: 'DAILY', count: 3 } });
      expect(s.status).toBe(201);
      expect(s.body.occurrences).toBe(3);
      const seriesId = s.body.seriesId as string;
      const occ = await prisma.booking.findMany({ where: { seriesId }, orderBy: { startAt: 'asc' } });
      expect(occ.map((o) => o.startAt.toISOString())).toEqual([at(10, '09:00'), at(11, '09:00'), at(12, '09:00')]);

      // 이 회차만: 2회차를 14:00 으로
      const one = await employee.patch(`/reservations/bookings/${occ[1].id}`, { startAt: at(11, '14:00'), endAt: at(11, '14:30'), scope: 'this' });
      expect(one.status).toBe(200);
      expect(one.body.detached).toBe(true);

      // 전체: 1회차 기준 30분 뒤로 + 제목 변경 → 따로 수정한 2회차는 시각 유지
      const all = await employee.patch(`/reservations/bookings/${occ[0].id}`, { title: '데일리 스크럼', startAt: at(10, '09:30'), endAt: at(10, '10:00'), scope: 'all' });
      expect(all.status).toBe(200);
      expect(all.body.updated).toBe(3);
      const after = await prisma.booking.findMany({ where: { seriesId }, orderBy: { startAt: 'asc' } });
      expect(after.map((o) => [o.title, o.startAt.toISOString()])).toEqual([
        ['데일리 스크럼', at(10, '09:30')],
        ['데일리 스크럼', at(11, '14:00')],
        ['데일리 스크럼', at(12, '09:30')],
      ]);
      const series = await prisma.bookingSeries.findUniqueOrThrow({ where: { id: seriesId } });
      expect(series.startAt.toISOString()).toBe(at(10, '09:30'));

      // 다른 사람은 수정 불가
      expect((await employee2.patch(`/reservations/bookings/${occ[0].id}`, { title: 'x' })).status).toBe(403);

      // 전체 취소 (이 회차 이후)
      const c = await employee.post(`/reservations/bookings/${occ[0].id}/cancel`, { scope: 'all' });
      expect(c.status).toBe(201);
      expect(c.body.canceled).toBe(3);
      expect((await prisma.bookingSeries.findUniqueOrThrow({ where: { id: seriesId } })).canceledAt).not.toBeNull();
    });

    it('series conflicts are reported with the conflicting time', async () => {
      await book(employee2, { resourceId: roomId, startAt: at(15, '13:00'), endAt: at(15, '14:00') });
      const s = await book(employee, { resourceId: roomId, startAt: at(14, '13:30'), endAt: at(14, '14:30'), recurrence: { frequency: 'DAILY', count: 3 } });
      expect(s.status).toBe(409);
      expect(s.body.message).toContain('이미 예약된 시간입니다');
      expect(s.body.message).toContain('13:00~14:00');
      expect(await prisma.bookingSeries.count({ where: { startAt: new Date(at(14, '13:30')) } })).toBe(0);
    });

    it('materializes occurrences only up to the advance horizon; the cron extends them later', async () => {
      const r = await manager.post('/reservations/resources', { name: '프로젝터', type: 'EQUIPMENT', maxAdvanceDays: 7 });
      const s = await book(employee, { resourceId: r.body.id, startAt: at(2, '10:00'), endAt: at(2, '11:00'), recurrence: { frequency: 'WEEKLY', count: 4 } });
      expect(s.status).toBe(201);
      expect(s.body.occurrences).toBe(1);
      const svc = app.get(ReservationsCronService);
      expect((await svc.materialize(new Date(Date.now() + 8 * DAY))).created).toBe(1);
      // 다시 실행해도 중복 생성 없음
      expect((await svc.materialize(new Date(Date.now() + 8 * DAY))).created).toBe(0);
      const rows = await prisma.booking.findMany({ where: { seriesId: s.body.seriesId }, orderBy: { startAt: 'asc' } });
      expect(rows.map((o) => o.startAt.toISOString())).toEqual([at(2, '10:00'), at(9, '10:00')]);
    });
  });

  describe('cancellation rights', () => {
    let bookingId: string;
    beforeAll(async () => {
      const b = await book(employee, { resourceId: roomId, startAt: at(20, '10:00'), endAt: at(20, '11:00'), attendeeIds: [employee2Id] });
      bookingId = b.body.id;
    });

    it('other members cannot cancel; managers need a reason and are audit-logged', async () => {
      expect((await employee2.post(`/reservations/bookings/${bookingId}/cancel`)).status).toBe(403);
      expect((await manager.post(`/reservations/bookings/${bookingId}/cancel`)).status).toBe(400);
      const c = await manager.post(`/reservations/bookings/${bookingId}/cancel`, { reason: '시설 점검' });
      expect(c.status).toBe(201);
      expect(c.body.status).toBe('CANCELED');
      const log = await prisma.auditLog.findFirst({ where: { action: 'reservation.booking.admin_canceled', entityId: bookingId } });
      expect(log?.actorId).toBe(managerId);
      expect(await notes(employeeId, '예약이 취소되었습니다')).toHaveLength(1);
      expect(await notes(employee2Id, '예약이 취소되었습니다')).toHaveLength(1);
      expect((await employee.post(`/reservations/bookings/${bookingId}/cancel`)).status).toBe(400);
    });

    it('organizer cancels own booking before start, but not after it started', async () => {
      const b = await book(employee, { resourceId: roomId, startAt: at(21, '10:00'), endAt: at(21, '11:00') });
      expect((await employee.post(`/reservations/bookings/${b.body.id}/cancel`)).status).toBe(201);
      expect(await prisma.auditLog.count({ where: { entityId: b.body.id } })).toBe(0);
      const started = await prisma.booking.create({
        data: { organizationId: orgId, resourceId: roomId, title: '진행 중', organizerId: employeeId, startAt: new Date(Date.now() - 10 * 60_000), endAt: new Date(Date.now() + 20 * 60_000) },
      });
      const r = await employee.post(`/reservations/bookings/${started.id}/cancel`);
      expect(r.status).toBe(400);
      expect(r.body.message).toContain('이미 시작한');
    });
  });

  describe('my bookings & calendar feed', () => {
    it('lists my bookings (organizer or attendee) and merges them into the calendar events feed', async () => {
      const b = await book(employee, { resourceId: roomId, title: '분기 리뷰', startAt: at(25, '15:00'), endAt: at(25, '16:00'), attendeeIds: [employee2Id] });
      expect(b.status).toBe(201);
      const mine = await employee2.get('/reservations/bookings/mine');
      expect(mine.body.some((x: { id: string }) => x.id === b.body.id)).toBe(true);

      const from = new Date(at(25, '00:00')).toISOString();
      const to = new Date(at(26, '00:00')).toISOString();
      const feed = await employee2.get(`/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      expect(feed.status).toBe(200);
      expect(feed.body.events).toEqual([]);
      expect(feed.body.bookings).toEqual([
        expect.objectContaining({ id: b.body.id, title: '분기 리뷰', status: 'CONFIRMED', href: `/admin/reservations?booking=${b.body.id}`, resource: expect.objectContaining({ name: '대회의실' }) }),
      ]);
      const other = await manager.get(`/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      expect(other.body.bookings).toEqual([]);
      // 예약은 캘린더 일정 테이블에 들어가지 않는다 (구글 동기화 대상 아님)
      expect(await prisma.calendarEvent.count({ where: { title: '분기 리뷰' } })).toBe(0);
    });

    it('timeline range returns active bookings only', async () => {
      const r = await employee.get(`/reservations/bookings?from=${encodeURIComponent(at(2, '00:00'))}&to=${encodeURIComponent(at(3, '00:00'))}&resourceId=${roomId}`);
      expect(r.status).toBe(200);
      expect(r.body.map((b: { startAt: string }) => b.startAt)).toEqual([at(2, '09:30'), at(2, '10:00'), at(2, '11:00')]);
      expect((await employee.get(`/reservations/bookings?from=${encodeURIComponent(at(0, '00:00'))}&to=${encodeURIComponent(at(70, '00:00'))}`)).status).toBe(400);
    });
  });

  describe('reminders cron', () => {
    it('404 without CRON_SECRET, 401 with a wrong one', async () => {
      delete process.env.CRON_SECRET;
      resetConfigCache();
      expect((await cron()).status).toBe(404);
      process.env.CRON_SECRET = 'resv-secret';
      resetConfigCache();
      expect((await cron()).status).toBe(401);
      expect((await cron('wrong')).status).toBe(401);
    });

    it('sends one reminder ~15 minutes before start, idempotently, only for confirmed bookings', async () => {
      const soon = new Date(Date.now() + 12 * 60_000);
      const room = await prisma.reservationResource.create({ data: { organizationId: orgId, name: '알림 테스트실' } });
      const confirmed = await prisma.booking.create({
        data: {
          organizationId: orgId, resourceId: room.id, title: '곧 시작 회의', organizerId: employeeId, startAt: soon, endAt: new Date(soon.getTime() + 30 * 60_000),
          attendees: { create: [{ userId: employee2Id }] },
        },
      });
      const otherRoom = await prisma.reservationResource.create({ data: { organizationId: orgId, name: '알림 테스트실 2' } });
      await prisma.booking.create({
        data: { organizationId: orgId, resourceId: otherRoom.id, title: '대기 중 회의', organizerId: employeeId, status: 'PENDING', startAt: soon, endAt: new Date(soon.getTime() + 30 * 60_000) },
      });
      const later = await prisma.booking.create({
        data: { organizationId: orgId, resourceId: room.id, title: '나중 회의', organizerId: employeeId, startAt: new Date(Date.now() + 3 * 3600_000), endAt: new Date(Date.now() + 4 * 3600_000) },
      });
      // 시스템 상태(cron_runs) 기록 확인을 위해 이 요청만 모니터링 켜기
      process.env.MONITORING_ENABLED = '1';
      const r1 = await cron('resv-secret');
      delete process.env.MONITORING_ENABLED;
      expect(r1.status).toBe(200);
      expect(r1.body.reminded).toBe(1);
      const r2 = await cron('resv-secret');
      expect(r2.body.reminded).toBe(0);
      // 동시에 여러 번 실행돼도 한 번만
      const svc = app.get(ReservationsCronService);
      await prisma.booking.update({ where: { id: confirmed.id }, data: { reminderSentAt: null } });
      await prisma.notification.deleteMany({ where: { title: { contains: '곧 시작 회의' } } });
      const counts = await Promise.all([svc.reminders(), svc.reminders(), svc.reminders()]);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
      expect(await notes(employeeId, '곧 시작 회의')).toHaveLength(1);
      expect(await notes(employee2Id, '곧 시작 회의')).toHaveLength(1);
      expect(await notes(employeeId, '대기 중 회의')).toHaveLength(0);
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: later.id } })).reminderSentAt).toBeNull();
      await drainPending();
      const run = await prisma.cronRun.findFirst({ where: { job: 'reservations' }, orderBy: { startedAt: 'desc' } });
      expect(run?.status).toBe('SUCCESS');
    });
  });
});
