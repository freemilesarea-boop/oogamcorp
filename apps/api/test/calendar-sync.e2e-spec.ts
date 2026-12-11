import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Calendar iCal sync (구글 캘린더 연동)', () => {
  let app: INestApplication;
  let orgId: string;
  let alice: Client;
  let bob: Client;
  let bobId: string;

  beforeAll(async () => {
    process.env.PUBLIC_SITE_URL = 'https://oogam.test';
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const a = await createUser(orgId, 'MANAGER', { name: '앨리스' });
    const b = await createUser(orgId, 'EMPLOYEE', { name: '밥' });
    bobId = b.id;
    alice = await login(app, a.email);
    bob = await login(app, b.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const tokenOf = (url: string) => /\/calendar\/feed\/([A-Za-z0-9_-]+)\.ics$/.exec(url)![1];
  let aliceUrl: string;

  it('issues a personal feed URL and shows it again to the owner', async () => {
    expect((await alice.get('/calendar/feed').expect(200)).body.url).toBeNull();
    const res = await alice.post('/calendar/feed').expect(200);
    aliceUrl = res.body.url;
    expect(aliceUrl).toMatch(/^https:\/\/oogam\.test\/api\/v1\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
    expect((await alice.get('/calendar/feed').expect(200)).body.url).toBe(aliceUrl);
    // 원문 토큰은 DB 에 저장되지 않는다
    const row = await prisma.calendarFeed.findFirstOrThrow({});
    expect(JSON.stringify(row)).not.toContain(tokenOf(aliceUrl));
  });

  it('serves only own + invited (not declined) events, without cookies', async () => {
    await alice.post('/calendar/events', { title: '앨리스 개인 일정', startAt: '2026-12-20T01:00:00.000Z', endAt: '2026-12-20T02:00:00.000Z', isPrivate: true }).expect(201);
    await bob.post('/calendar/events', { title: '앨리스 초대 회의', startAt: '2026-12-21T01:00:00.000Z', endAt: '2026-12-21T02:00:00.000Z', attendeeIds: [(await prisma.user.findFirstOrThrow({ where: { name: '앨리스' } })).id] }).expect(201);
    await bob.post('/calendar/events', { title: '밥 비공개 일정', startAt: '2026-12-22T01:00:00.000Z', endAt: '2026-12-22T02:00:00.000Z', isPrivate: true }).expect(201);
    const res = await request(app.getHttpServer()).get(`/api/v1/calendar/feed/${tokenOf(aliceUrl)}.ics`).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/calendar/);
    expect(res.text).toContain('BEGIN:VCALENDAR');
    expect(res.text).toContain('앨리스 개인 일정');
    expect(res.text).toContain('앨리스 초대 회의');
    expect(res.text).not.toContain('밥 비공개 일정');
  });

  it('rejects unknown / malformed tokens and invalidates old tokens on rotate', async () => {
    const http = request(app.getHttpServer());
    await http.get('/api/v1/calendar/feed/not-a-token.ics').expect(404);
    await http.get(`/api/v1/calendar/feed/${'A'.repeat(43)}.ics`).expect(404);
    await http.get(`/api/v1/calendar/feed/${tokenOf(aliceUrl)}`).expect(404);
    const old = tokenOf(aliceUrl);
    const rotated = (await alice.post('/calendar/feed').expect(200)).body.url;
    expect(rotated).not.toBe(aliceUrl);
    await http.get(`/api/v1/calendar/feed/${old}.ics`).expect(404);
    await http.get(`/api/v1/calendar/feed/${tokenOf(rotated)}.ics`).expect(200);
    aliceUrl = rotated;
  });

  it('stops serving when the member is disabled, and after delete', async () => {
    const http = request(app.getHttpServer());
    const bobUrl = (await bob.post('/calendar/feed').expect(200)).body.url;
    await prisma.user.update({ where: { id: bobId }, data: { status: 'DISABLED' } });
    await http.get(`/api/v1/calendar/feed/${tokenOf(bobUrl)}.ics`).expect(404);
    await alice.del('/calendar/feed').expect(200);
    await http.get(`/api/v1/calendar/feed/${tokenOf(aliceUrl)}.ics`).expect(404);
  });

  it('refuses non-Google addresses for import (SSRF guard)', async () => {
    for (const url of ['http://localhost:5432/x.ics', 'https://169.254.169.254/latest/meta-data/', 'https://example.com/cal.ics']) {
      const res = await alice.post('/calendar/external', { name: 'x', url }).expect(400);
      expect(res.body.message).toBeTruthy();
    }
    expect((await alice.get('/calendar/external').expect(200)).body).toEqual([]);
  });

  it('shows external calendars only to their owner', async () => {
    const { seal } = await import('../src/common/crypto/secret-box');
    const aliceRow = await prisma.user.findFirstOrThrow({ where: { name: '앨리스' } });
    const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:g1\r\nDTSTART:20261223T010000Z\r\nDTEND:20261223T020000Z\r\nSUMMARY:구글 일정\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const ext = await prisma.externalCalendar.create({
      data: { organizationId: orgId, userId: aliceRow.id, name: '개인 구글', urlSealed: seal('https://calendar.google.com/calendar/ical/a/private-b/basic.ics', 'external-calendar'), urlHint: 'calendar.google.com …', cacheIcs: ics, fetchedAt: new Date() },
    });
    const res = await alice.get('/calendar/external/events?from=2026-12-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z').expect(200);
    expect(res.body.calendars[0].events[0]).toMatchObject({ title: '구글 일정', startAt: '2026-12-23T01:00:00.000Z' });
    expect(JSON.stringify(res.body)).not.toContain('private-b');
    // 다른 사람은 목록·조회·삭제 불가
    const other = await createUser(orgId, 'EMPLOYEE');
    const carol = await login(app, other.email);
    expect((await carol.get('/calendar/external').expect(200)).body).toEqual([]);
    await carol.del(`/calendar/external/${ext.id}`).expect(404);
    await carol.patch(`/calendar/external/${ext.id}`, { name: 'x' }).expect(404);
    await alice.patch(`/calendar/external/${ext.id}`, { name: '내 구글', color: '#0f9d58' }).expect(200);
    await alice.del(`/calendar/external/${ext.id}`).expect(200);
  });
});
