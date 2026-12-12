import { BadRequestException, Controller, Get, INestApplication, Param } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.factory';
import { Public } from '../src/common/auth/decorators';
import { drainPending } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { CronJob } from '../src/modules/monitoring/cron-job.decorator';
import { createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 테스트 전용 라우트: 500·400·느린 응답·실패하는 크론 */
@Controller('test-monitor')
class MonitorProbeController {
  @Public()
  @Get('boom/:id')
  boom(@Param('id') id: string) {
    throw new Error(`Database exploded for kim@oogam.co.kr id=${id} password=hunter2 Bearer abc.def`);
  }

  @Public()
  @Get('bad/:id')
  bad() {
    throw new BadRequestException('잘못된 요청');
  }

  @Public()
  @Get('slow/:id')
  async slow() {
    await new Promise((r) => setTimeout(r, 80));
    return { ok: true };
  }

  @Public()
  @Get('fast/:id')
  fast() {
    return { ok: true };
  }

  @Public()
  @CronJob('test.failing')
  @Get('cron-fail')
  cronFail() {
    throw new Error('cron task failed');
  }
}

async function createProbeApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule], controllers: [MonitorProbeController] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

const ORIGIN = 'http://monitor.test';
const BOOM_ROUTE = '/api/v1/test-monitor/boom/:id';

describe('Monitoring (errors, slow requests, cron health)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let emp: Client;
  let ownerId: string;
  let execId: string;
  let empId: string;
  const anon = () => request(app.getHttpServer());
  const hit = async (path: string) => {
    const r = await anon().get(`/api/v1/test-monitor/${path}`);
    await drainPending();
    return r;
  };
  const boomGroup = () => prisma.errorGroup.findFirstOrThrow({ where: { route: BOOM_ROUTE } });

  beforeAll(async () => {
    process.env.MONITORING_ENABLED = '1';
    process.env.SLOW_REQUEST_MS = '50';
    ({ organizationId: orgId } = await resetDatabase());
    app = await createProbeApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE');
    const e = await createUser(orgId, 'EMPLOYEE');
    execId = ex.id;
    empId = e.id;
    exec = await login(app, ex.email);
    emp = await login(app, e.email);
  });
  afterAll(async () => {
    delete process.env.MONITORING_ENABLED;
    delete process.env.SLOW_REQUEST_MS;
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  describe('permissions', () => {
    it('allows OWNER and EXECUTIVE, denies others', async () => {
      expect((await owner.get('/monitoring/summary')).status).toBe(200);
      expect((await exec.get('/monitoring/summary')).status).toBe(200);
      expect((await emp.get('/monitoring/summary')).status).toBe(403);
      expect((await emp.get('/monitoring/errors')).status).toBe(403);
      expect((await emp.get('/monitoring/crons')).status).toBe(403);
      expect((await anon().get('/api/v1/monitoring/summary')).status).toBe(401);
    });
  });

  describe('server error capture', () => {
    it('records a 5xx with route template, user and scrubbed message', async () => {
      const r = await owner.get('/test-monitor/boom/100');
      await drainPending();
      expect(r.status).toBe(500);
      const g = await boomGroup();
      expect(g.source).toBe('API');
      expect(g.status).toBe('OPEN');
      expect(g.occurrences).toBe(1);
      expect(g.statusCode).toBe(500);
      expect(g.method).toBe('GET');
      const events = await prisma.errorEvent.findMany({ where: { groupId: g.id } });
      expect(events).toHaveLength(1);
      const ev = events[0];
      expect(ev.userId).toBe(ownerId);
      expect(ev.organizationId).toBe(orgId);
      const stored = JSON.stringify(ev);
      expect(stored).not.toMatch(/kim@oogam|hunter2|abc\.def/);
      expect(ev.message).toContain('[email]');
      expect(ev.stack).toMatch(/at /);
      expect(ev.stack!.length).toBeLessThanOrEqual(8192);
    });

    it('does not record 4xx errors', async () => {
      expect((await hit('bad/1')).status).toBe(400);
      expect(await prisma.errorGroup.count({ where: { route: '/api/v1/test-monitor/bad/:id' } })).toBe(0);
    });

    it('groups by fingerprint and rate-limits event rows to one per minute', async () => {
      for (const id of ['101', '102', '103']) expect((await hit(`boom/${id}`)).status).toBe(500);
      let g = await boomGroup();
      expect(g.occurrences).toBe(4);
      expect(await prisma.errorGroup.count()).toBe(1);
      const events = await prisma.errorEvent.findMany({ where: { groupId: g.id } });
      expect(events).toHaveLength(1);
      expect(events[0].repeats).toBe(3);
      // 1분이 지나면 새 행
      await prisma.errorGroup.update({ where: { id: g.id }, data: { lastEventAt: new Date(Date.now() - 120_000) } });
      await hit('boom/104');
      g = await boomGroup();
      expect(g.occurrences).toBe(5);
      expect(await prisma.errorEvent.count({ where: { groupId: g.id } })).toBe(2);
      const summary = await owner.get('/monitoring/summary');
      expect(summary.body.errors24h).toBe(5);
      expect(summary.body.openGroups).toBe(1);
      expect(summary.body.newGroups24h).toBe(1);
      expect(typeof summary.body.dbLatencyMs).toBe('number');
    });

    it('notifies system.monitor holders once per new group (throttled)', async () => {
      const g = await boomGroup();
      const notes = await prisma.notification.findMany({ where: { link: `/admin/system?group=${g.id}` } });
      expect(notes.map((n) => n.userId).sort()).toEqual([ownerId, execId].sort());
      expect(notes.every((n) => n.type === 'SYSTEM' && n.title.startsWith('새 오류 발생'))).toBe(true);
      expect(notes.some((n) => n.userId === empId)).toBe(false);
      expect(notes.every((n) => !/kim@oogam|hunter2/.test(`${n.title} ${n.body}`))).toBe(true);
    });

    it('reopens a resolved group on recurrence and notifies at most hourly', async () => {
      const g = await boomGroup();
      const res = await owner.patch(`/monitoring/errors/${g.id}`, { status: 'RESOLVED' });
      expect(res.status).toBe(200);
      expect(await prisma.auditLog.count({ where: { action: 'system.error_group.resolved', entityId: g.id, actorId: ownerId } })).toBe(1);
      await hit('boom/105');
      expect((await boomGroup()).status).toBe('OPEN');
      // 알림은 직전 1시간 안에 보냈으므로 추가 없음
      expect(await prisma.notification.count({ where: { link: `/admin/system?group=${g.id}` } })).toBe(2);
      // 1시간이 지난 뒤 재발하면 다시 알림
      await owner.patch(`/monitoring/errors/${g.id}`, { status: 'RESOLVED' });
      await prisma.errorGroup.update({ where: { id: g.id }, data: { lastNotifiedAt: new Date(Date.now() - 2 * 3_600_000) } });
      await hit('boom/106');
      const notes = await prisma.notification.findMany({ where: { link: `/admin/system?group=${g.id}` } });
      expect(notes).toHaveLength(4);
      expect(notes.filter((n) => n.title.startsWith('해결한 오류 재발'))).toHaveLength(2);
    });

    it('lists, filters, shows detail and ignores groups (audit-logged)', async () => {
      const g = await boomGroup();
      const list = await exec.get('/monitoring/errors?status=OPEN&source=API&period=24h');
      expect(list.status).toBe(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(g.id);
      expect(list.body.items[0].fingerprint).toBeUndefined();
      expect((await exec.get('/monitoring/errors?source=WEB')).body.items).toHaveLength(0);
      expect((await exec.get('/monitoring/errors?status=BOGUS')).status).toBe(400);
      const detail = await exec.get(`/monitoring/errors/${g.id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.events.length).toBeGreaterThan(0);
      expect(detail.body.events[0].stack).toMatch(/at /);
      expect(detail.body.fingerprint).toBeUndefined();

      expect((await emp.patch(`/monitoring/errors/${g.id}`, { status: 'IGNORED' })).status).toBe(403);
      expect((await exec.patch(`/monitoring/errors/${g.id}`, { status: 'IGNORED' })).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { action: 'system.error_group.ignored', entityId: g.id } })).toBe(1);
      const before = await prisma.errorEvent.count({ where: { groupId: g.id } });
      await prisma.errorGroup.update({ where: { id: g.id }, data: { lastEventAt: new Date(Date.now() - 120_000) } });
      await hit('boom/107');
      const after = await boomGroup();
      expect(after.status).toBe('IGNORED');
      expect(await prisma.errorEvent.count({ where: { groupId: g.id } })).toBe(before); // 무시한 그룹은 횟수만 센다
      expect((await exec.patch(`/monitoring/errors/${g.id}`, { status: 'OPEN' })).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { action: 'system.error_group.reopened', entityId: g.id } })).toBe(1);
      expect((await exec.get('/monitoring/errors/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });
  });

  describe('slow request tracking', () => {
    it('aggregates slow requests per route template and hour', async () => {
      await hit('slow/x1');
      await hit('slow/x2');
      await hit('fast/x3');
      const rows = await prisma.requestMetric.findMany({ where: { route: '/api/v1/test-monitor/slow/:id' } });
      expect(rows).toHaveLength(1);
      expect(rows[0].count).toBe(2);
      expect(rows[0].slowCount).toBe(2);
      expect(rows[0].maxMs).toBeGreaterThanOrEqual(50);
      expect(rows[0].totalMs).toBeGreaterThanOrEqual(rows[0].maxMs);
      expect(rows[0].bucket.getUTCMinutes()).toBe(0);
      expect(await prisma.requestMetric.count({ where: { route: '/api/v1/test-monitor/fast/:id' } })).toBe(0);
      // 5xx 도 오류 건수로 집계
      const boom = await prisma.requestMetric.findFirstOrThrow({ where: { route: BOOM_ROUTE } });
      expect(boom.errorCount).toBeGreaterThan(0);
      const slow = await owner.get('/monitoring/slow-routes?period=24h');
      expect(slow.status).toBe(200);
      const row = slow.body.find((r: { route: string }) => r.route === '/api/v1/test-monitor/slow/:id');
      expect(row).toMatchObject({ method: 'GET', count: 2, slowCount: 2 });
      expect(row.avgMs).toBeGreaterThanOrEqual(50);
    });
  });

  describe('cron run logging', () => {
    it('records successful runs (not 401/404) and runs retention cleanup after the daily cron', async () => {
      const old = new Date(Date.now() - 40 * 86_400_000);
      const g = await prisma.errorGroup.create({ data: { fingerprint: 'old-fp', source: 'API', message: 'old', status: 'RESOLVED', firstSeenAt: old, lastSeenAt: new Date(Date.now() - 100 * 86_400_000) } });
      const oldEvent = await prisma.errorEvent.create({ data: { groupId: (await boomGroup()).id, source: 'API', message: 'old', fingerprint: 'x', createdAt: old } });
      await prisma.requestMetric.create({ data: { route: '/old', method: 'GET', bucket: new Date(Date.now() - 100 * 86_400_000), count: 1 } });

      delete process.env.CRON_SECRET;
      resetConfigCache();
      expect((await anon().get('/api/v1/notifications/digest/cron')).status).toBe(404);
      process.env.CRON_SECRET = 'monitor-secret';
      resetConfigCache();
      expect((await anon().get('/api/v1/notifications/digest/cron').set('Authorization', 'Bearer wrong')).status).toBe(401);
      await drainPending();
      expect(await prisma.cronRun.count()).toBe(0);

      const ok = await anon().get('/api/v1/notifications/digest/cron').set('Authorization', 'Bearer monitor-secret');
      expect(ok.status).toBe(200);
      await drainPending();
      const runs = await prisma.cronRun.findMany({ where: { job: 'notifications.digest' } });
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe('SUCCESS');
      expect(runs[0].durationMs).toBeGreaterThanOrEqual(0);
      // 보관 기간 정리
      expect(await prisma.errorEvent.count({ where: { id: oldEvent.id } })).toBe(0);
      expect(await prisma.errorGroup.count({ where: { id: g.id } })).toBe(0);
      expect(await prisma.requestMetric.count({ where: { route: '/old' } })).toBe(0);
      expect(await boomGroup()).toBeTruthy(); // 최근 그룹은 유지
    });

    it('records failed cron runs and captures the error as CRON', async () => {
      expect((await hit('cron-fail')).status).toBe(500);
      const run = await prisma.cronRun.findFirstOrThrow({ where: { job: 'test.failing' } });
      expect(run.status).toBe('FAILED');
      expect(run.error).toContain('cron task failed');
      const g = await prisma.errorGroup.findFirstOrThrow({ where: { route: '/api/v1/test-monitor/cron-fail' } });
      expect(g.source).toBe('CRON');
    });

    it('reports last run per job and flags overdue / never-run jobs', async () => {
      const res = await owner.get('/monitoring/crons');
      expect(res.status).toBe(200);
      const digest = res.body.find((c: { key: string }) => c.key === 'notifications.digest');
      expect(digest.health).toBe('ok');
      expect(digest.lastRun.status).toBe('SUCCESS');
      const crm = res.body.find((c: { key: string }) => c.key === 'crm');
      expect(crm.health).toBe('never');
      // 이틀 전 마지막 실행 → 지연
      await prisma.cronRun.create({ data: { job: 'crm', status: 'SUCCESS', startedAt: new Date(Date.now() - 2 * 86_400_000), durationMs: 10 } });
      await prisma.cronRun.create({ data: { job: 'attendance', status: 'FAILED', startedAt: new Date(), durationMs: 10, error: 'x' } });
      const res2 = await owner.get('/monitoring/crons');
      expect(res2.body.find((c: { key: string }) => c.key === 'crm').health).toBe('overdue');
      expect(res2.body.find((c: { key: string }) => c.key === 'attendance').health).toBe('failing');
      const summary = await owner.get('/monitoring/summary');
      expect(summary.body.cron.problems).toBeGreaterThanOrEqual(2);
    });
  });

  describe('client error endpoint', () => {
    const post = (body: object, headers: Record<string, string> = { Host: 'monitor.test', Origin: ORIGIN }) => {
      const r = anon().post('/api/v1/monitoring/client-errors');
      for (const [k, v] of Object.entries(headers)) r.set(k, v);
      return r.send(body);
    };

    it('accepts same-origin reports, strips query strings and scrubs', async () => {
      const r = await post({ message: 'TypeError: x is undefined (user lee@oogam.co.kr)', stack: 'TypeError: x\n    at render (https://monitor.test/_next/static/chunks/page-abc123.js:1:200)', route: '/admin/docs/1?token=secret123', kind: 'error' });
      expect(r.status).toBe(204);
      await drainPending();
      const g = await prisma.errorGroup.findFirstOrThrow({ where: { source: 'WEB' } });
      expect(g.route).toBe('/admin/docs/1');
      expect(g.message).not.toMatch(/lee@oogam/);
      const ev = await prisma.errorEvent.findFirstOrThrow({ where: { groupId: g.id } });
      expect(ev.userId).toBeNull();
      expect(JSON.stringify(ev)).not.toMatch(/secret123/);
    });

    it('attaches the logged-in user when a session exists (no CSRF needed)', async () => {
      const r = await owner.agent.post('/api/v1/monitoring/client-errors').set('Host', 'monitor.test').set('Origin', ORIGIN)
        .send({ message: 'ReferenceError: foo is not defined', route: '/admin/system' });
      expect(r.status).toBe(204);
      await drainPending();
      const g = await prisma.errorGroup.findFirstOrThrow({ where: { message: 'ReferenceError: foo is not defined' } });
      const ev = await prisma.errorEvent.findFirstOrThrow({ where: { groupId: g.id } });
      expect(ev.userId).toBe(ownerId);
      expect(ev.organizationId).toBe(orgId);
    });

    it('rejects cross-origin, missing origin, oversized and malformed reports', async () => {
      expect((await post({ message: 'x' }, { Host: 'monitor.test' })).status).toBe(403);
      expect((await post({ message: 'x' }, { Host: 'monitor.test', Origin: 'https://evil.example' })).status).toBe(403);
      expect((await post({ message: 'x' }, { Host: 'monitor.test', Origin: ORIGIN, 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
      expect((await post({ message: 'x', stack: 'a'.repeat(17_000) })).status).toBe(413);
      expect((await post({ message: 'x'.repeat(1001) })).status).toBe(400);
      expect((await post({ message: 'x', cookie: 'a=b' })).status).toBe(400);
      expect((await post({})).status).toBe(400);
    });

    it('rate-limits per client', async () => {
      let limitedAt = -1;
      for (let i = 0; i < 25; i++) {
        const r = await post({ message: `burst ${i}` });
        if (r.status === 429) {
          limitedAt = i;
          break;
        }
      }
      expect(limitedAt).toBeGreaterThanOrEqual(0);
      expect(limitedAt).toBeLessThanOrEqual(20);
    });
  });

  it('health endpoint reports database latency without changing existing fields', async () => {
    const r = await anon().get('/api/v1/health');
    expect(r.body.checks.database).toBe('up');
    expect(typeof r.body.latency.databaseMs).toBe('number');
  });
});
