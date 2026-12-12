import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

/** 9단계: 받은 리포트 처리 흐름 (상태·담당자·메모·묶어 보기·자동 해결·통계·업무 등록) */
describe('Report workflow', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let executive: Client;
  let executiveId: string;
  let reader: Client;
  let readerId: string;
  let outsiderId: string;
  let token: string;

  const send = async (body: object) => {
    const res = await request(app.getHttpServer()).post('/api/v1/integrations/reports').set('X-Oogam-Token', token).send({ notify: false, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const e = await createUser(orgId, 'EXECUTIVE', { name: '임원 담당' });
    executiveId = e.id;
    executive = await login(app, e.email);
    const m = await createUser(orgId, 'EMPLOYEE', { name: '리포트 열람자' });
    readerId = m.id;
    await grantModule(orgId, readerId, 'reports.read');
    reader = await login(app, m.email);
    outsiderId = (await createUser(orgId, 'EMPLOYEE')).id;
    token = (await owner.post('/integrations/tokens', { name: '루틴', defaultSource: '듣다' })).body.token;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('new reports start as NEW and appear with status in the list', async () => {
    const id = await send({ kind: 'billing_attention', severity: 'warning', title: '미납 확인 필요' });
    const list = await owner.get('/reports');
    expect(list.status).toBe(200);
    expect(list.body.items[0]).toEqual(expect.objectContaining({ id, status: 'NEW', assigneeId: null, assignee: null }));
  });

  it('reports.read-only members cannot change status/assignee but can add notes', async () => {
    const id = (await owner.get('/reports')).body.items[0].id;
    expect((await reader.patch(`/reports/${id}`, { status: 'RESOLVED' })).status).toBe(403);
    expect((await reader.post('/reports/bulk', { ids: [id], status: 'RESOLVED' })).status).toBe(403);
    const note = await reader.post(`/reports/${id}/notes`, { body: '  결제 담당자에게 전달했습니다.  ' });
    expect(note.status).toBe(201);
    expect(note.body).toEqual(expect.objectContaining({ kind: 'NOTE', body: '결제 담당자에게 전달했습니다.', author: { id: readerId, name: '리포트 열람자' } }));
    expect((await reader.post(`/reports/${id}/notes`, { body: '' })).status).toBe(400);
    expect((await reader.post(`/reports/${id}/notes`, { body: 'x'.repeat(5001) })).status).toBe(400);
  });

  it('managers change status and assignee; assignee is notified; notes include system entries', async () => {
    const id = (await owner.get('/reports')).body.items[0].id;
    // 권한 없는 사람은 담당자가 될 수 없다
    expect((await executive.patch(`/reports/${id}`, { assigneeId: outsiderId })).status).toBe(400);
    expect((await executive.patch(`/reports/${id}`, {})).status).toBe(400);
    expect((await executive.patch(`/reports/${id}`, { status: 'DONE' })).status).toBe(400);

    const res = await executive.patch(`/reports/${id}`, { status: 'in_progress', assigneeId: readerId });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ status: 'IN_PROGRESS', assigneeId: readerId, assignee: { id: readerId, name: '리포트 열람자' } }));
    expect(res.body.statusChangedAt).not.toBeNull();

    const n = await prisma.notification.findMany({ where: { userId: readerId, type: 'REPORT' } });
    expect(n).toHaveLength(1);
    expect(n[0].title).toBe('리포트 담당자로 지정되었습니다: 미납 확인 필요');
    expect(n[0].link).toBe(`/admin/reports?id=${id}`);

    // 같은 값으로 다시 바꾸면 기록·알림이 늘지 않는다
    await executive.patch(`/reports/${id}`, { status: 'IN_PROGRESS', assigneeId: readerId });
    expect(await prisma.notification.count({ where: { userId: readerId, type: 'REPORT' } })).toBe(1);

    const resolved = await executive.patch(`/reports/${id}`, { status: 'RESOLVED' });
    expect(resolved.body.resolvedAt).not.toBeNull();
    expect(resolved.body.resolvedById).toBe(executiveId);

    const notes = await reader.get(`/reports/${id}/notes`);
    expect(notes.status).toBe(200);
    expect(notes.body.map((x: { kind: string }) => x.kind)).toEqual(['NOTE', 'STATUS', 'ASSIGN', 'STATUS']);
    expect(notes.body[1].body).toBe('상태 변경: 신규 → 처리 중');
    expect(notes.body[2].body).toBe('담당자 지정: 리포트 열람자');
    expect(notes.body[3]).toEqual(expect.objectContaining({ body: '상태 변경: 처리 중 → 해결', author: { id: executiveId, name: '임원 담당' } }));
    expect(await prisma.auditLog.count({ where: { action: 'integration.report.updated', entityId: id } })).toBe(2);

    // 상세에도 상태가 보인다
    const detail = await reader.get(`/reports/${id}`);
    expect(detail.body).toEqual(expect.objectContaining({ status: 'RESOLVED', assigneeId: readerId }));

    // 다시 열면 해결 시각이 지워진다
    const reopened = await executive.patch(`/reports/${id}`, { status: 'NEW', assigneeId: null });
    expect(reopened.body).toEqual(expect.objectContaining({ status: 'NEW', assigneeId: null, resolvedAt: null }));
  });

  it('assignees endpoint lists reports.read holders only', async () => {
    const res = await reader.get('/reports/assignees');
    expect(res.status).toBe(200);
    const ids = res.body.map((u: { id: string }) => u.id);
    expect(ids).toEqual(expect.arrayContaining([executiveId, readerId]));
    expect(ids).not.toContain(outsiderId);
  });

  it('filters by open, status, assignee and kind', async () => {
    const a = await send({ kind: 'support_inquiry', title: '문의 1' });
    const b = await send({ kind: 'support_inquiry', title: '문의 2' });
    await executive.patch(`/reports/${a}`, { assigneeId: executiveId });
    await executive.patch(`/reports/${b}`, { status: 'IGNORED' });
    expect((await executive.get('/reports?assignee=me')).body.items.map((r: { id: string }) => r.id)).toEqual([a]);
    expect((await executive.get('/reports?kind=support_inquiry')).body.total).toBe(2);
    expect((await executive.get('/reports?kind=support_inquiry&open=true')).body.total).toBe(1);
    expect((await executive.get('/reports?status=ignored')).body.items.map((r: { id: string }) => r.id)).toEqual([b]);
    expect((await executive.get('/reports?status=NEW,IGNORED&kind=support_inquiry')).body.total).toBe(2);
    const unassigned = (await executive.get('/reports?assignee=unassigned&kind=support_inquiry')).body.items.map((r: { id: string }) => r.id);
    expect(unassigned).toEqual([b]);
    expect((await executive.get(`/reports?assignee=${executiveId}`)).body.total).toBe(1);
    expect((await executive.get('/reports?status=bogus')).status).toBe(400);
    expect((await executive.get('/reports?assignee=someone')).status).toBe(400);
  });

  it('bulk updates up to 200 ids and notifies the assignee once', async () => {
    const ids = [await send({ kind: 'content_report', title: '신고 A' }), await send({ kind: 'content_report', title: '신고 B' })];
    const res = await executive.post('/reports/bulk', { ids, status: 'ACKNOWLEDGED', assigneeId: readerId });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ matched: 2, statusChanged: 2, assigneeChanged: 2 });
    const rows = await prisma.inboundReport.findMany({ where: { id: { in: ids } } });
    expect(rows.every((r) => r.status === 'ACKNOWLEDGED' && r.assigneeId === readerId)).toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: readerId, title: '리포트 2건의 담당자로 지정되었습니다' } });
    expect(n).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'integration.report.bulk_updated' } })).toBe(1);
    const tooMany = Array.from({ length: 201 }, () => ids[0]);
    expect((await executive.post('/reports/bulk', { ids: tooMany, status: 'RESOLVED' })).status).toBe(400);
    expect((await executive.post('/reports/bulk', { status: 'RESOLVED' })).status).toBe(400);
  });

  it('groups collapse repeated titles with differing numbers; group filter and bulk resolve work', async () => {
    const t1 = await send({ kind: 'noc_alert', severity: 'warning', title: 'NOC 경보: 3곳 응답 없음 (09:05)' });
    const t2 = await send({ kind: 'noc_alert', severity: 'error', title: 'NOC 경보: 12곳 응답 없음 (21:40)' });
    const t3 = await send({ kind: 'noc_alert', severity: 'info', title: 'NOC 경보: 1곳 응답 없음 (23:59)' });
    await send({ kind: 'noc_alert', title: 'NOC 점검 정상' });
    const res = await reader.get('/reports/groups?days=7');
    expect(res.status).toBe(200);
    const noc = res.body.groups.filter((g: { kind: string }) => g.kind === 'noc_alert');
    expect(noc).toHaveLength(2);
    const g = noc.find((x: { count: number }) => x.count === 3);
    expect(g).toEqual(expect.objectContaining({
      source: '듣다', count: 3, openCount: 3, maxSeverity: 'ERROR', latestId: t3, title: 'NOC 경보: 1곳 응답 없음 (23:59)', key: expect.any(String),
    }));
    expect(new Date(g.firstAt).getTime()).toBeLessThanOrEqual(new Date(g.lastAt).getTime());

    const filtered = await reader.get(`/reports?group=${encodeURIComponent(g.key)}`);
    expect(filtered.body.items.map((r: { id: string }) => r.id).sort()).toEqual([t1, t2, t3].sort());

    await executive.patch(`/reports/${t1}`, { status: 'IGNORED' });
    const bulk = await executive.post('/reports/bulk', { groupKey: g.key, status: 'RESOLVED' });
    expect(bulk.status).toBe(201);
    expect(bulk.body).toEqual({ matched: 2, statusChanged: 2, assigneeChanged: 0 });
    expect((await prisma.inboundReport.findUniqueOrThrow({ where: { id: t1 } })).status).toBe('IGNORED');
    const after = (await reader.get('/reports/groups?days=7&open=true')).body.groups;
    expect(after.find((x: { key: string }) => x.key === g.key)).toBeUndefined();
    expect((await executive.post('/reports/bulk', { groupKey: 'garbage', status: 'RESOLVED' })).status).toBe(400);
  });

  it('auto-resolves open brand_player_down reports when the matching recovery arrives', async () => {
    const down = await send({ kind: 'brand_player_down', severity: 'error', title: '브랜드 플레이어 중단 - 강남점' });
    const other = await send({ kind: 'brand_player_down', severity: 'error', title: '브랜드 플레이어 중단 - 홍대점' });
    const byKey = await send({ kind: 'brand_player_down', severity: 'error', title: '플레이어 응답 없음', dedupeKey: 'brand_player_down:store-77' });
    await executive.patch(`/reports/${down}`, { status: 'ACKNOWLEDGED' });

    const up = await send({ kind: 'brand_player_recovered', severity: 'success', title: '브랜드 플레이어 복구 - 강남점' });
    const rows = await prisma.inboundReport.findMany({ where: { id: { in: [down, other, byKey, up] } } });
    const st = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    expect(st[down]).toBe('RESOLVED');
    expect(st[other]).toBe('NEW');
    expect(st[byKey]).toBe('NEW');
    expect(st[up]).toBe('NEW');
    const notes = (await reader.get(`/reports/${down}/notes`)).body;
    const auto = notes[notes.length - 1];
    expect(auto).toEqual(expect.objectContaining({ kind: 'STATUS', body: '복구 알림으로 자동 해결', authorId: null, author: null }));
    expect(auto.meta).toEqual(expect.objectContaining({ byReportId: up, to: 'RESOLVED' }));

    // dedupeKey 로도 짝을 찾는다
    await send({ kind: 'brand_player_recovered', title: '플레이어 정상화', dedupeKey: 'brand_player_recovered:store-77' });
    expect((await prisma.inboundReport.findUniqueOrThrow({ where: { id: byKey } })).status).toBe('RESOLVED');

    // 다른 출처의 장애는 건드리지 않는다
    const foreign = await send({ source: '다른서비스', kind: 'brand_player_down', title: '브랜드 플레이어 중단 - 홍대점' });
    await send({ kind: 'brand_player_recovered', title: '브랜드 플레이어 복구 - 홍대점' });
    expect((await prisma.inboundReport.findUniqueOrThrow({ where: { id: other } })).status).toBe('RESOLVED');
    expect((await prisma.inboundReport.findUniqueOrThrow({ where: { id: foreign } })).status).toBe('NEW');
  });

  it('stats returns daily counts by severity, kind totals, open count and MTTR', async () => {
    const res = await reader.get('/reports/stats?days=30');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      days: 30, from: expect.any(String), to: expect.any(String), total: expect.any(Number), open: expect.any(Number), resolvedCount: expect.any(Number),
      bySeverity: expect.objectContaining({ ERROR: expect.any(Number), WARNING: expect.any(Number), INFO: expect.any(Number), SUCCESS: expect.any(Number) }),
    }));
    expect(res.body.daily).toHaveLength(30);
    const today = res.body.daily[res.body.daily.length - 1];
    expect(today.date).toBe(res.body.to);
    expect(today.total).toBe(res.body.total);
    expect(today).toEqual(expect.objectContaining({ ERROR: expect.any(Number), WARNING: expect.any(Number) }));
    const total = await prisma.inboundReport.count();
    expect(res.body.total).toBe(total);
    expect(res.body.open).toBe(await prisma.inboundReport.count({ where: { status: { in: ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS'] } } }));
    expect(res.body.byKind.find((k: { kind: string }) => k.kind === 'noc_alert')).toEqual(expect.objectContaining({ count: 4 }));
    expect(res.body.resolvedCount).toBeGreaterThan(0);
    expect(typeof res.body.mttrHours).toBe('number');
    expect((await reader.get('/reports/stats?days=0')).status).toBe(400);
  });

  it('creates a task from a report and records it as a note', async () => {
    const id = await send({ kind: 'store_check_report', severity: 'error', title: '매장 점검: 3곳 이상', body: '## 결과\n- 강남점 응답 없음' });
    const proj = await owner.post('/projects', { name: '듣다 운영', key: 'DDA' });
    expect(proj.status).toBe(201);
    const res = await owner.post(`/reports/${id}/task`, { projectId: proj.body.id, assigneeIds: [executiveId], dueDate: '2026-12-20' });
    expect(res.status).toBe(201);
    expect(res.body.task).toEqual(expect.objectContaining({ title: '[듣다] 매장 점검: 3곳 이상', projectId: proj.body.id, link: `/admin/projects/${proj.body.id}?task=${res.body.task.id}` }));
    const task = await prisma.task.findUniqueOrThrow({ where: { id: res.body.task.id }, include: { assignees: true } });
    expect(task.description).toContain(`/admin/reports?id=${id}`);
    expect(task.description).toContain('강남점 응답 없음');
    expect(task.priority).toBe('HIGH');
    expect(task.assignees.map((a) => a.userId)).toEqual([executiveId]);
    expect(await prisma.notification.count({ where: { userId: executiveId, type: 'TASK_ASSIGNED', entityId: task.id } })).toBe(1);
    const notes = (await owner.get(`/reports/${id}/notes`)).body;
    expect(notes[notes.length - 1]).toEqual(expect.objectContaining({ kind: 'TASK', body: '업무로 등록: [듣다] 매장 점검: 3곳 이상' }));
    expect(notes[notes.length - 1].meta.taskId).toBe(task.id);

    // 개인 업무(프로젝트 없이) + 제목 지정
    const personal = await executive.post(`/reports/${id}/task`, { title: '직접 확인' });
    expect(personal.status).toBe(201);
    expect(personal.body.task).toEqual(expect.objectContaining({ title: '직접 확인', projectId: null, link: `/admin/my-tasks?task=${personal.body.task.id}` }));

    // reports.read 만 있고 tasks.write 가 없는 GUEST 성격의 사용자는 거부 — 여기서는 reports.read 가 없는 직원으로 확인
    const plain = await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: outsiderId } })).email);
    expect((await plain.post(`/reports/${id}/task`, {})).status).toBe(403);
  });
});
