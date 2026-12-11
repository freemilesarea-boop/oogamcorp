import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

type Ev = { id: string; title: string; startAt: string; endAt: string; occurrenceStart: string | null; seriesId: string | null; kind: string; description: string | null };
const range = (c: Client, from: string, to: string, extra = '') =>
  c.get(`/calendar/events?from=${from}&to=${to}${extra}`).then((r) => r.body.events as Ev[]);

describe('Calendar phase 4: recurrence scopes, rooms, leave', () => {
  let app: INestApplication;
  let orgId: string;
  let mgr: Client;
  let emp: Client;
  let other: Client;
  let empId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const m = await createUser(orgId, 'MANAGER', { name: '매니저' });
    const e = await createUser(orgId, 'EMPLOYEE', { name: '사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { name: '동료' });
    empId = e.id;
    mgr = await login(app, m.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  // 매주 월요일 10:00 KST (= 01:00Z) 주간 회의
  const DEC = ['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'] as const;
  let weeklyId: string;

  it('expands a weekly meeting into occurrences', async () => {
    const r = await mgr.post('/calendar/events', {
      title: '주간 회의', startAt: '2026-12-07T01:00:00.000Z', endAt: '2026-12-07T02:00:00.000Z', recurrence: 'FREQ=WEEKLY;BYDAY=MO', attendeeIds: [empId],
    });
    expect(r.status).toBe(201);
    weeklyId = r.body.id;
    const evs = await range(emp, ...DEC);
    expect(evs.map((e) => e.startAt)).toEqual(['2026-12-07T01:00:00.000Z', '2026-12-14T01:00:00.000Z', '2026-12-21T01:00:00.000Z', '2026-12-28T01:00:00.000Z']);
    expect(evs.every((e) => e.id === weeklyId && e.occurrenceStart === e.startAt)).toBe(true);
  });

  it('scope=this detaches one occurrence', async () => {
    const r = await mgr.patch(`/calendar/events/${weeklyId}`, {
      scope: 'this', occurrenceStart: '2026-12-14T01:00:00.000Z', startAt: '2026-12-15T05:00:00.000Z', endAt: '2026-12-15T06:00:00.000Z', title: '주간 회의 (화요일로)',
    });
    expect(r.status).toBe(200);
    expect(r.body.id).not.toBe(weeklyId);
    expect(r.body.seriesId).toBe(weeklyId);
    expect(r.body.attendees).toHaveLength(1);
    const evs = await range(emp, ...DEC);
    expect(evs.map((e) => [e.startAt, e.title])).toEqual([
      ['2026-12-07T01:00:00.000Z', '주간 회의'],
      ['2026-12-15T05:00:00.000Z', '주간 회의 (화요일로)'],
      ['2026-12-21T01:00:00.000Z', '주간 회의'],
      ['2026-12-28T01:00:00.000Z', '주간 회의'],
    ]);
    // 반복에 없는 회차는 거절
    expect((await mgr.patch(`/calendar/events/${weeklyId}`, { scope: 'this', occurrenceStart: '2026-12-16T01:00:00.000Z', title: 'x' })).status).toBe(400);
    expect((await emp.patch(`/calendar/events/${weeklyId}`, { scope: 'this', occurrenceStart: '2026-12-21T01:00:00.000Z', title: 'x' })).status).toBe(403);
  });

  it('scope=following splits the series', async () => {
    const r = await mgr.patch(`/calendar/events/${weeklyId}`, {
      scope: 'following', occurrenceStart: '2026-12-21T01:00:00.000Z', startAt: '2026-12-21T02:00:00.000Z', endAt: '2026-12-21T03:00:00.000Z',
    });
    expect(r.status).toBe(200);
    const newId = r.body.id;
    expect(newId).not.toBe(weeklyId);
    const evs = await range(emp, ...DEC);
    expect(evs.map((e) => [e.id === weeklyId ? 'old' : e.id === newId ? 'new' : 'ex', e.startAt])).toEqual([
      ['old', '2026-12-07T01:00:00.000Z'],
      ['ex', '2026-12-15T05:00:00.000Z'],
      ['new', '2026-12-21T02:00:00.000Z'],
      ['new', '2026-12-28T02:00:00.000Z'],
    ]);
  });

  it('scope=all shifts every occurrence; delete scopes', async () => {
    const all = await mgr.post('/calendar/events', { title: '스탠드업', startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-01T00:15:00.000Z', recurrence: 'FREQ=DAILY;COUNT=5' });
    const id = all.body.id;
    // 3번째 회차 기준으로 30분 늦추면 전체가 30분 늦춰진다
    const r = await mgr.patch(`/calendar/events/${id}`, { scope: 'all', occurrenceStart: '2026-12-03T00:00:00.000Z', startAt: '2026-12-03T00:30:00.000Z', endAt: '2026-12-03T00:45:00.000Z' });
    expect(r.status).toBe(200);
    expect(r.body.startAt).toBe('2026-12-01T00:30:00.000Z');
    const only = (await range(mgr, ...DEC)).filter((e) => e.id === id);
    expect(only.map((e) => e.startAt.slice(8, 16))).toEqual(['01T00:30', '02T00:30', '03T00:30', '04T00:30', '05T00:30']);

    expect((await mgr.del(`/calendar/events/${id}?scope=this&occurrenceStart=2026-12-02T00:30:00.000Z`)).status).toBe(200);
    expect((await mgr.del(`/calendar/events/${id}?scope=following&occurrenceStart=2026-12-04T00:30:00.000Z`)).status).toBe(200);
    const left = (await range(mgr, ...DEC)).filter((e) => e.id === id);
    expect(left.map((e) => e.startAt.slice(8, 10))).toEqual(['01', '03']);
    expect((await mgr.del(`/calendar/events/${id}`)).status).toBe(200);
    expect((await range(mgr, ...DEC)).filter((e) => e.id === id)).toHaveLength(0);
  });

  it('feed exports EXDATE and bounded RRULE for the split series', async () => {
    const url: string = (await emp.post('/calendar/feed')).body.url;
    const token = /\/calendar\/feed\/([A-Za-z0-9_-]+)\.ics$/.exec(url)![1];
    const res = await request(app.getHttpServer()).get(`/api/v1/calendar/feed/${token}.ics`).expect(200);
    const ics = res.text.replace(/\r\n /g, '');
    expect(ics).toContain('EXDATE:20261214T010000Z');
    expect(ics).toMatch(/RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=2026122\d{1}T\d{6}Z/);
  });

  // ───────────── 회의실·장비 ─────────────
  let roomId: string;

  it('managers manage rooms; employees can only list', async () => {
    expect((await emp.post('/calendar/resources', { name: '대회의실' })).status).toBe(403);
    const r = await mgr.post('/calendar/resources', { name: '대회의실', capacity: 10, location: '3층' });
    expect(r.status).toBe(201);
    roomId = r.body.id;
    expect((await mgr.post('/calendar/resources', { name: '대회의실' })).status).toBe(409);
    expect((await mgr.post('/calendar/resources', { kind: 'EQUIPMENT', name: '빔프로젝터' })).status).toBe(201);
    const list = await emp.get('/calendar/resources');
    expect(list.body.map((x: { name: string }) => x.name)).toEqual(['대회의실', '빔프로젝터']);
  });

  it('prevents double booking, including recurring bookings', async () => {
    const a = await emp.post('/calendar/events', { title: '고객 미팅', startAt: '2026-12-16T05:00:00.000Z', endAt: '2026-12-16T06:00:00.000Z', resourceIds: [roomId], isPrivate: true });
    expect(a.status).toBe(201);
    expect(a.body.resources.map((x: { id: string }) => x.id)).toEqual([roomId]);
    // 겹침 → 409, 비공개 일정 제목은 노출하지 않음
    const clash = await other.post('/calendar/events', { title: '다른 회의', startAt: '2026-12-16T05:30:00.000Z', endAt: '2026-12-16T06:30:00.000Z', resourceIds: [roomId] });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toContain('대회의실');
    expect(clash.body.message).not.toContain('고객 미팅');
    // 맞닿는 시간은 허용
    expect((await other.post('/calendar/events', { title: '바로 다음', startAt: '2026-12-16T06:00:00.000Z', endAt: '2026-12-16T07:00:00.000Z', resourceIds: [roomId] })).status).toBe(201);
    // 매주 수요일 반복 예약이 12/16 회차와 겹침 → 409, 트랜잭션 롤백으로 일정이 남지 않는다
    const before = await prisma.calendarEvent.count();
    const weekly = await other.post('/calendar/events', { title: '주간 점검', startAt: '2026-12-09T05:00:00.000Z', endAt: '2026-12-09T05:30:00.000Z', recurrence: 'FREQ=WEEKLY;BYDAY=WE', resourceIds: [roomId] });
    expect(weekly.status).toBe(409);
    expect(await prisma.calendarEvent.count()).toBe(before);
    // 회의실 필터
    expect(await range(emp, ...DEC, `&resourceId=${roomId}`)).toHaveLength(2);
    // 비공개 예약은 다른 사람의 조회에는 나오지 않는다 (겹침 검사에는 포함)
    expect(await range(mgr, ...DEC, `&resourceId=${roomId}`)).toHaveLength(1);
    // 보관된 회의실은 예약 불가
    expect((await mgr.post(`/calendar/resources/${roomId}/archive`, {})).status).toBe(201);
    expect((await emp.post('/calendar/events', { title: 'x', startAt: '2026-12-20T05:00:00.000Z', endAt: '2026-12-20T06:00:00.000Z', resourceIds: [roomId] })).status).toBe(400);
    expect((await mgr.post(`/calendar/resources/${roomId}/restore`, {})).status).toBe(201);
  });

  // ───────────── 휴가 ─────────────
  it('leave is public, titled automatically, reason hidden from others', async () => {
    const r = await emp.post('/calendar/events', { kind: 'LEAVE', leaveType: '연차', title: '', startAt: '2026-12-24', endAt: '2026-12-24', allDay: true, isPrivate: true, description: '가족 여행', attendeeIds: [empId], resourceIds: [roomId] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'LEAVE', leaveType: '연차', title: '사원 연차', isPrivate: false, description: '가족 여행', attendees: [], resources: [] });
    const seen = (await range(other, ...DEC)).find((e) => e.id === r.body.id);
    expect(seen).toMatchObject({ kind: 'LEAVE', title: '사원 연차', description: null });
    expect((await emp.post('/calendar/events', { kind: 'LEAVE', leaveType: '놀기', title: 'x', startAt: '2026-12-24', endAt: '2026-12-24', allDay: true })).status).toBe(400);
    const today = await other.get('/calendar/leave/today');
    expect(today.status).toBe(200);
    expect(Array.isArray(today.body)).toBe(true);
  });
});
