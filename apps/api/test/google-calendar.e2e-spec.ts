import { INestApplication } from '@nestjs/common';
import { drainPending } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { GoogleApi, GoogleApiError } from '../src/modules/calendar/google/google-api';
import type { GoogleEvent } from '../src/modules/calendar/google/google-mapping';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 메모리 안의 가짜 구글 캘린더 (접근 토큰 = 'at-<이름>') */
class FakeGoogle {
  cals = new Map<string, Map<string, GoogleEvent & { seq: number }>>();
  seq = 0;
  n = 0;
  revoked: string[] = [];
  cal(token: string) {
    if (!this.cals.has(token)) this.cals.set(token, new Map());
    return this.cals.get(token)!;
  }
  stamp() {
    this.seq++;
    return { seq: this.seq, updated: new Date(Date.UTC(2026, 11, 1) + this.seq * 1000).toISOString() };
  }
  put(token: string, ev: GoogleEvent) {
    const s = this.stamp();
    const stored = { ...ev, ...s, status: ev.status ?? 'confirmed' } as GoogleEvent & { seq: number };
    this.cal(token).set(ev.id, stored);
    const { seq: _seq, ...out } = stored;
    return out as GoogleEvent;
  }
  list(token: string) {
    return [...this.cal(token).values()].filter((e) => e.status !== 'cancelled');
  }
  edit(token: string, id: string, patch: Partial<GoogleEvent>) {
    return this.put(token, { ...this.cal(token).get(id)!, ...patch });
  }
}

describe('Google Calendar two-way sync', () => {
  let app: INestApplication;
  let orgId: string;
  let a: Client;
  let b: Client;
  let aId: string;
  let bId: string;
  const g = new FakeGoogle();
  const spies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    process.env.CRON_SECRET = 'cron-test-secret';
    resetConfigCache();
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const ua = await createUser(orgId, 'MANAGER', { name: '가' });
    const ub = await createUser(orgId, 'EMPLOYEE', { name: '나' });
    aId = ua.id;
    bId = ub.id;
    a = await login(app, ua.email);
    b = await login(app, ub.email);

    const P = GoogleApi.prototype;
    spies.push(
      jest.spyOn(P, 'exchangeCode').mockImplementation(async (code: string) => {
        const who = code.replace('code-', '');
        const idToken = `x.${Buffer.from(JSON.stringify({ email: `${who}@gmail.com` })).toString('base64url')}.y`;
        return { access_token: `at-${who}`, refresh_token: `rt-${who}`, expires_in: 3600, id_token: idToken, scope: 'openid email https://www.googleapis.com/auth/calendar.events' };
      }),
      jest.spyOn(P, 'refresh').mockImplementation(async (rt: string) => ({ access_token: rt.replace('rt-', 'at-'), expires_in: 3600 })),
      jest.spyOn(P, 'revoke').mockImplementation(async (t: string) => void g.revoked.push(t)),
      jest.spyOn(P, 'listEvents').mockImplementation(async (token: string, _c: string, q: { syncToken?: string }) => {
        const since = q.syncToken ? Number(q.syncToken) : 0;
        const items = [...g.cal(token).values()].filter((e) => e.seq > since).map(({ seq: _s, ...e }) => e as GoogleEvent);
        return { items, nextSyncToken: String(g.seq) };
      }),
      jest.spyOn(P, 'insertEvent').mockImplementation(async (token: string, _c: string, body: Record<string, unknown>) => g.put(token, { ...(body as object), id: `g${++g.n}` } as GoogleEvent)),
      jest.spyOn(P, 'updateEvent').mockImplementation(async (token: string, _c: string, id: string, body: Record<string, unknown>) => {
        const cur = g.cal(token).get(id);
        if (!cur || cur.status === 'cancelled') throw new GoogleApiError(404, 'notFound');
        return g.put(token, { ...cur, ...(body as object), id } as GoogleEvent);
      }),
      jest.spyOn(P, 'deleteEvent').mockImplementation(async (token: string, _c: string, id: string) => {
        if (g.cal(token).has(id)) g.edit(token, id, { status: 'cancelled' });
      }),
    );
  });
  afterAll(async () => {
    spies.forEach((s) => s.mockRestore());
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  async function connect(c: Client, who: string) {
    const r = await c.post('/calendar/google/connect');
    expect(r.status).toBe(200);
    const url = new URL(r.body.url);
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/v1\/calendar\/google\/callback$/);
    const state = url.searchParams.get('state')!;
    const cb = await c.get(`/calendar/google/callback?code=code-${who}&state=${encodeURIComponent(state)}`);
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe('/admin/calendar?google=connected');
    await drainPending();
    return state;
  }
  const sync = async (c: Client) => {
    const r = await c.post('/calendar/google/sync?force=true');
    expect(r.status).toBe(200);
    await drainPending();
    return r.body;
  };

  let weeklyId: string;

  it('reports status and refuses a state from another browser/user', async () => {
    const s = await a.get('/calendar/google/status');
    expect(s.body).toMatchObject({ configured: true, connected: false });
    const r = await a.post('/calendar/google/connect');
    const state = new URL(r.body.url).searchParams.get('state')!;
    // 다른 사용자(b)의 세션으로 a 의 state 사용 → 거부
    const cb = await b.get(`/calendar/google/callback?code=code-x&state=${encodeURIComponent(state)}`);
    expect(cb.headers.location).toBe('/admin/calendar?google=error');
    // 쿠키(nonce) 없이 → 거부
    const cb2 = await b.agent.get(`/api/v1/calendar/google/callback?code=code-x&state=${encodeURIComponent(state)}`);
    expect(cb2.headers.location).toBe('/admin/calendar?google=error');
    expect((await b.get('/calendar/google/status')).body.connected).toBe(false);
  });

  it('pushes existing events to Google on connect', async () => {
    weeklyId = (await a.post('/calendar/events', {
      title: '주간 회의', startAt: '2026-12-07T01:00:00.000Z', endAt: '2026-12-07T02:00:00.000Z', recurrence: 'FREQ=WEEKLY;BYDAY=MO', attendeeIds: [bId],
    })).body.id;
    await connect(a, 'a');
    const st = (await a.get('/calendar/google/status')).body;
    expect(st).toMatchObject({ connected: true, email: 'a@gmail.com', lastError: null });
    const evs = g.list('at-a');
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ summary: '주간 회의', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
    expect(evs[0].extendedProperties?.private?.oogamEventId).toBe(weeklyId);
  });

  it('pushes new and changed OOGAM events right after the change', async () => {
    const id = (await a.post('/calendar/events', { title: '거래처 미팅', startAt: '2026-12-10T05:00:00.000Z', endAt: '2026-12-10T06:00:00.000Z' })).body.id;
    await drainPending();
    let ge = g.list('at-a').find((e) => e.extendedProperties?.private?.oogamEventId === id)!;
    expect(ge.start).toEqual({ dateTime: '2026-12-10T05:00:00.000Z', timeZone: 'Asia/Seoul' });
    await a.patch(`/calendar/events/${id}`, { title: '거래처 미팅 (장소 변경)' });
    await drainPending();
    ge = g.list('at-a').find((e) => e.extendedProperties?.private?.oogamEventId === id)!;
    expect(ge.summary).toBe('거래처 미팅 (장소 변경)');
    await a.del(`/calendar/events/${id}`);
    await drainPending();
    expect(g.list('at-a').some((e) => e.extendedProperties?.private?.oogamEventId === id)).toBe(false);
  });

  it('applies Google edits by the owner and imports new Google events as private', async () => {
    const ge = g.list('at-a').find((e) => e.extendedProperties?.private?.oogamEventId === weeklyId)!;
    g.edit('at-a', ge.id, { summary: '주간 회의 (구글에서 수정)' });
    g.put('at-a', { id: 'personal1', summary: '치과', start: { dateTime: '2026-12-11T09:00:00+09:00' }, end: { dateTime: '2026-12-11T10:00:00+09:00' } });
    const r = await sync(a);
    expect(r.pulled).toBe(2);
    expect((await a.get(`/calendar/events/${weeklyId}`)).body.title).toBe('주간 회의 (구글에서 수정)');
    const imported = await prisma.calendarEvent.findFirstOrThrow({ where: { title: '치과' } });
    expect(imported).toMatchObject({ createdById: aId, isPrivate: true, startAt: new Date('2026-12-11T00:00:00.000Z') });
    // 다른 직원에게는 비공개 일정 내용이 보이지 않는다
    const seen = await b.get('/calendar/events?from=2026-12-11T00:00:00.000Z&to=2026-12-12T00:00:00.000Z');
    expect(JSON.stringify(seen.body)).not.toContain('치과');
    // 다시 동기화해도 오감이 보낸 내용을 되돌려 받지 않는다
    expect((await sync(a)).pulled).toBe(0);
  });

  it('cancelled recurring instance becomes an exdate; deleted event is removed', async () => {
    const master = g.list('at-a').find((e) => e.extendedProperties?.private?.oogamEventId === weeklyId)!;
    g.put('at-a', { id: `${master.id}_20261214`, status: 'cancelled', recurringEventId: master.id, originalStartTime: { dateTime: '2026-12-14T10:00:00+09:00' } });
    await sync(a);
    const ev = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: weeklyId } });
    expect(ev.exdates.map((d) => d.toISOString())).toEqual(['2026-12-14T01:00:00.000Z']);

    g.edit('at-a', 'personal1', { status: 'cancelled' });
    await sync(a);
    expect((await prisma.calendarEvent.findFirstOrThrow({ where: { title: '치과' } })).deletedAt).not.toBeNull();
  });

  it('attendee gets invited events; their Google edits are reverted; declining removes it', async () => {
    await connect(b, 'b');
    let mine = g.list('at-b');
    expect(mine.map((e) => e.summary)).toEqual(['주간 회의 (구글에서 수정)']);
    // 다른 사람의 비공개 일정은 보내지 않는다
    expect(mine.some((e) => e.summary === '치과')).toBe(false);
    g.edit('at-b', mine[0].id, { summary: '내 마음대로' });
    await sync(b);
    expect((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: weeklyId } })).title).toBe('주간 회의 (구글에서 수정)');
    mine = g.list('at-b');
    expect(mine[0].summary).toBe('주간 회의 (구글에서 수정)');

    expect((await b.post(`/calendar/events/${weeklyId}/respond`, { response: 'DECLINED' })).status).toBe(201);
    await drainPending();
    expect(g.list('at-b')).toHaveLength(0);
  });

  it('cron requires the secret', async () => {
    const anon = (await import('supertest')).default(app.getHttpServer());
    expect((await anon.get('/api/v1/calendar/google/cron')).status).toBe(401);
    expect((await anon.get('/api/v1/calendar/google/cron').set('Authorization', 'Bearer wrong')).status).toBe(401);
    const ok = await anon.get('/api/v1/calendar/google/cron').set('Authorization', 'Bearer cron-test-secret');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ users: 2, failed: 0 });
  });

  it('stores tokens encrypted and revokes on disconnect', async () => {
    const link = await prisma.googleCalendarLink.findUniqueOrThrow({ where: { userId: aId } });
    expect(link.refreshTokenSealed).not.toContain('rt-a');
    expect((await a.del('/calendar/google')).status).toBe(200);
    expect(g.revoked).toContain('rt-a');
    expect(await prisma.googleCalendarLink.count({ where: { userId: aId } })).toBe(0);
    expect(await prisma.googleEventLink.count({ where: { userId: aId } })).toBe(0);
    // 가져온 일정과 오감 일정은 그대로
    expect(await prisma.calendarEvent.count({ where: { id: weeklyId, deletedAt: null } })).toBe(1);
  });
});
