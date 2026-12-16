import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Work reports (주간·월간 업무 보고)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let lead: Client;
  let emp: Client;
  let other: Client;
  let guest: Client;
  let empId: string;
  let leadId: string;
  let lastWeekId: string;
  let thisWeekId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const l = await createUser(orgId, 'MANAGER', { departmentName: '마케팅', name: '마케팅팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '마케팅', name: '마케팅사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '콘텐츠사원' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    empId = e.id;
    leadId = l.id;
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('creates one report per period, normalized to Monday / 1st', async () => {
    const r = await emp.post('/work-reports', { period: 'WEEKLY', date: '2026-12-10' }); // 목요일
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(true);
    lastWeekId = r.body.id;
    const again = await emp.post('/work-reports', { period: 'WEEKLY', date: '2026-12-07' });
    expect(again.body).toEqual({ id: lastWeekId, created: false });
    const d = await emp.get(`/work-reports/${lastWeekId}`);
    expect(d.body).toEqual(expect.objectContaining({ periodStart: '2026-12-07', periodEnd: '2026-12-13', status: 'DRAFT', canEdit: true }));
    expect(d.body.periodLabel).toContain('12월 2주차');
    const m = await emp.post('/work-reports', { period: 'MONTHLY', date: '2026-12-16' });
    expect((await emp.get(`/work-reports/${m.body.id}`)).body.periodStart).toBe('2026-12-01');
    expect((await emp.post('/work-reports', { period: 'WEEKLY', date: '2026-02-30' })).status).toBe(400);
    expect((await guest.post('/work-reports', { period: 'WEEKLY', date: '2026-12-10' })).status).toBe(403);
  });

  it('saves items with metrics, links and computes change', async () => {
    const r = await emp.put(`/work-reports/${lastWeekId}`, {
      summary: '지난주 요약',
      links: [{ label: '광고 대시보드', url: 'https://ads.example.com/d' }],
      items: [
        { title: '인스타 광고 집행', metricName: '전환수', unit: '건', value: 100 },
        { title: 'CS 응대', metricName: '평균 응답시간', unit: '분', value: 30, direction: 'LOWER' },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.links[0].url).toBe('https://ads.example.com/d');
    expect(r.body.items[0].change.outcome).toBe('none');
    const bad = await emp.put(`/work-reports/${lastWeekId}`, { links: [{ label: 'x', url: 'javascript:alert(1)' }] });
    expect(bad.status).toBe(400);
  });

  it('new week copies previous items with 지난 값, and same task auto-fills prevValue', async () => {
    const r = await emp.post('/work-reports', { period: 'WEEKLY', date: '2026-12-16' });
    thisWeekId = r.body.id;
    const d = (await emp.get(`/work-reports/${thisWeekId}`)).body;
    expect(d.items.map((i: { title: string; prevValue: number | null; value: number | null }) => [i.title, i.prevValue, i.value])).toEqual([
      ['인스타 광고 집행', 100, null],
      ['CS 응대', 30, null],
    ]);
    expect(d.items[1].direction).toBe('LOWER');
    expect(d.previous.id).toBe(lastWeekId);

    // 지난 값을 안 보내면 같은 업무명(공백 무시)으로 지난 보고에서 채운다
    const u = await emp.put(`/work-reports/${thisWeekId}`, {
      items: [
        { title: '인스타광고 집행', value: 125 },
        { title: 'CS 응대', value: 24, direction: 'LOWER' },
        { title: '신규 업무', changePct: -5 },
        { title: '직접 비교', value: 50, prevValue: 40 },
      ],
    });
    const items = u.body.items;
    expect(items[0]).toEqual(expect.objectContaining({ prevValue: 100, value: 125 }));
    expect(items[0].change).toEqual({ pct: 25, source: 'auto', outcome: 'improved' });
    expect(items[1].change).toEqual({ pct: -20, source: 'auto', outcome: 'improved' });
    expect(items[2].change).toEqual({ pct: -5, source: 'manual', outcome: 'worse' });
    expect(items[3].change.pct).toBe(25);
    expect(u.body.counts).toEqual({ itemCount: 4, improved: 3, worse: 1, same: 0, none: 0 });
  });

  it('drafts are private; submitted reports go to managers with a notification', async () => {
    expect((await lead.get(`/work-reports/${thisWeekId}`)).status).toBe(404);
    expect((await other.get('/work-reports?scope=all')).status).toBe(403);
    expect((await other.get(`/work-reports/${thisWeekId}`)).status).toBe(404);

    const s = await emp.post(`/work-reports/${thisWeekId}/submit`);
    expect(s.status).toBe(200);
    expect(s.body.status).toBe('SUBMITTED');
    const n = await prisma.notification.findFirst({ where: { userId: leadId, entityId: thisWeekId } });
    expect(n?.link).toBe(`/admin/work-reports/${thisWeekId}`);

    const d = await lead.get(`/work-reports/${thisWeekId}`);
    expect(d.status).toBe(200);
    expect(d.body.canEdit).toBe(false);
    // 지난주 보고는 아직 임시저장이라 매니저에게 링크를 주지 않는다
    expect(d.body.previous).toBeNull();
    expect((await lead.put(`/work-reports/${thisWeekId}`, { summary: 'x' })).status).toBe(403);
    expect((await other.get(`/work-reports/${thisWeekId}`)).status).toBe(404);

    const all = await lead.get('/work-reports?scope=all&period=WEEKLY&periodStart=2026-12-14');
    expect(all.body.items.map((x: { id: string }) => x.id)).toEqual([thisWeekId]);
    expect(all.body.items[0].author.name).toBe('마케팅사원');
    expect(all.body.items[0].counts.improved).toBe(3);
    const ownerAll = await owner.get('/work-reports?scope=all');
    expect(ownerAll.body.items.map((x: { id: string }) => x.id)).not.toContain(lastWeekId);
    const mine = await emp.get('/work-reports?period=WEEKLY');
    expect(mine.body.items.map((x: { id: string }) => x.id)).toEqual([thisWeekId, lastWeekId]);
  });

  it('comments notify the other side; only own comments can be deleted', async () => {
    const c = await lead.post(`/work-reports/${thisWeekId}/comments`, { body: '전환 좋아졌네요 👍' });
    expect(c.status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: empId, type: 'COMMENT', entityId: thisWeekId } })).toBe(1);
    const reply = await emp.post(`/work-reports/${thisWeekId}/comments`, { body: '감사합니다' });
    expect(await prisma.notification.count({ where: { userId: leadId, type: 'COMMENT', entityId: thisWeekId } })).toBe(1);
    expect((await emp.del(`/work-reports/${thisWeekId}/comments/${c.body.id}`)).status).toBe(403);
    expect((await emp.del(`/work-reports/${thisWeekId}/comments/${reply.body.id}`)).status).toBe(200);
    expect((await other.post(`/work-reports/${thisWeekId}/comments`, { body: 'x' })).status).toBe(404);
    const d = await emp.get(`/work-reports/${thisWeekId}`);
    expect(d.body.comments).toHaveLength(1);
  });

  it('photos attach via files: author uploads, managers view, others cannot', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001a5f645400000000049454e44ae426082', 'hex');
    const up = await emp.agent.post('/api/v1/files').set('X-CSRF-Token', emp.csrf).field('targetType', 'WORK_REPORT').field('targetId', thisWeekId)
      .attach('file', png, { filename: 'result.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    expect((await lead.get(`/work-reports/${thisWeekId}`)).body.attachments[0]).toEqual(expect.objectContaining({ id: up.body.id, isImage: true }));
    expect((await lead.get(`/files/${up.body.id}/download`)).status).toBe(200);
    expect([403, 404]).toContain((await other.get(`/files/${up.body.id}/download`)).status);
    const leadUp = await lead.agent.post('/api/v1/files').set('X-CSRF-Token', lead.csrf).field('targetType', 'WORK_REPORT').field('targetId', thisWeekId)
      .attach('file', png, { filename: 'x.png', contentType: 'image/png' });
    expect(leadUp.status).toBe(403);
  });

  it('unsubmit, delete and re-create the same period', async () => {
    expect((await emp.post(`/work-reports/${thisWeekId}/unsubmit`)).body.status).toBe('DRAFT');
    expect((await lead.get(`/work-reports/${thisWeekId}`)).status).toBe(404);
    expect((await lead.del(`/work-reports/${thisWeekId}`)).status).toBe(404);
    expect((await emp.del(`/work-reports/${thisWeekId}`)).status).toBe(200);
    expect((await emp.get(`/work-reports/${thisWeekId}`)).status).toBe(404);
    const again = await emp.post('/work-reports', { period: 'WEEKLY', date: '2026-12-17', copyPrevious: false });
    expect(again.body.created).toBe(true);
    expect(again.body.id).not.toBe(thisWeekId);
    expect((await emp.get(`/work-reports/${again.body.id}`)).body.items).toEqual([]);
  });
});
