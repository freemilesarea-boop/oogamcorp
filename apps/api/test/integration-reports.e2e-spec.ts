import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

/** 8단계: 외부 연동 토큰 + 받은 리포트 (Claude 루틴 → 오감) */
describe('Integration reports', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let ownerId: string;
  let executive: Client;
  let member: Client;
  let memberId: string;
  let token: string;
  let tokenId: string;

  const post = (headers: Record<string, string>, body: object) => {
    let r = request(app.getHttpServer()).post('/api/v1/integrations/reports');
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return r.send(body);
  };

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const e = await createUser(orgId, 'EXECUTIVE');
    const m = await createUser(orgId, 'EMPLOYEE');
    memberId = m.id;
    executive = await login(app, e.email);
    member = await login(app, m.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('owner creates a token; the raw token is returned once and never listed', async () => {
    const res = await owner.post('/integrations/tokens', { name: 'Claude 루틴', defaultSource: '듣다' });
    expect(res.status).toBe(201);
    token = res.body.token;
    tokenId = res.body.id;
    expect(token).toMatch(/^oog_[0-9a-f]{40}$/);
    expect(res.body.prefix).toBe(token.slice(0, 8));
    const row = await prisma.integrationToken.findUniqueOrThrow({ where: { id: tokenId } });
    expect(row.tokenHash).not.toContain(token.slice(4));
    const list = await owner.get('/integrations/tokens');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(list.body[0]).toEqual(expect.objectContaining({ id: tokenId, name: 'Claude 루틴', defaultSource: '듣다', revokedAt: null }));
    expect(list.body[0].tokenHash).toBeUndefined();
    expect(await prisma.auditLog.count({ where: { action: 'integration.token.created', entityId: tokenId } })).toBe(1);
  });

  it('non-owners cannot manage tokens', async () => {
    expect((await executive.get('/integrations/tokens')).status).toBe(403);
    expect((await executive.post('/integrations/tokens', { name: 'x' })).status).toBe(403);
    expect((await member.del(`/integrations/tokens/${tokenId}`)).status).toBe(403);
  });

  it('rejects missing or wrong tokens with the same 401', async () => {
    const body = { title: '점검' };
    const none = await post({}, body);
    expect(none.status).toBe(401);
    const wrong = await post({ 'X-Oogam-Token': `oog_${'0'.repeat(40)}` }, body);
    expect(wrong.status).toBe(401);
    const garbage = await post({ Authorization: 'Bearer nope' }, body);
    expect(garbage.status).toBe(401);
    expect(wrong.body.message).toBe(none.body.message);
    expect(garbage.body.message).toBe(none.body.message);
    expect(await prisma.inboundReport.count()).toBe(0);
  });

  it('accepts a report via X-Oogam-Token, falls back to defaultSource, and notifies reports.read holders only', async () => {
    const res = await post({ 'X-Oogam-Token': token }, {
      severity: 'warning', kind: 'store_check', title: '매장 재생 점검: 2곳 응답 없음',
      body: '## 결과\n- **강남점**: 응답 없음\n- 홍대점: 응답 없음', link: 'https://example.com/run/1',
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), duplicate: false });
    const r = await prisma.inboundReport.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(r).toEqual(expect.objectContaining({ source: '듣다', severity: 'WARNING', kind: 'store_check', tokenId }));
    expect((await prisma.integrationToken.findUniqueOrThrow({ where: { id: tokenId } })).lastUsedAt).not.toBeNull();

    const ownerNotes = await prisma.notification.findMany({ where: { userId: ownerId, type: 'REPORT' } });
    expect(ownerNotes).toHaveLength(1);
    expect(ownerNotes[0].title).toBe('[듣다] 매장 재생 점검: 2곳 응답 없음');
    expect(ownerNotes[0].link).toBe(`/admin/reports?id=${res.body.id}`);
    expect(ownerNotes[0].body).toContain('강남점: 응답 없음');
    expect(ownerNotes[0].body).not.toContain('**');
    expect(await prisma.notification.count({ where: { userId: memberId, type: 'REPORT' } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'integration.report.received', entityId: res.body.id } })).toBe(1);
  });

  it('posts only the regular-check summary (store_check_report) to the messenger 알림함', async () => {
    const botMessages = () => prisma.chatMessage.findMany({
      where: { room: { type: 'BOT', members: { some: { userId: ownerId } } } },
      orderBy: { createdAt: 'asc' },
    });
    const before = (await botMessages()).length;
    // 앞선 store_check(일반 경보) 리포트는 메신저로 가지 않았다
    expect(before).toBe(0);

    const res = await post({ 'X-Oogam-Token': token }, {
      severity: 'error', kind: 'store_check_report', title: '[점검 21시] 끊김 1곳 — 우리 쪽 0 · 매장 쪽 1',
      body: '## 요약\n- **숙대점**: 매장 쪽', dedupeKey: 'deudda-admin-notification-e2e-1',
    });
    expect(res.status).toBe(201);
    const msgs = await botMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0].body).toContain('[듣다] [점검 21시] 끊김 1곳');
    expect(msgs[0].body).toContain('숙대점: 매장 쪽');
    expect(msgs[0].link).toBe(`/admin/reports?id=${res.body.id}`);
    // reports.read 가 없는 직원에게는 메신저 알림함에도 가지 않는다
    expect(await prisma.chatMessage.count({ where: { room: { type: 'BOT', members: { some: { userId: memberId } } } } })).toBe(0);

    const noc = await post({ 'X-Oogam-Token': token }, { severity: 'error', kind: 'noc_alert', title: 'Heartbeat 없음 (15분 초과)' });
    expect(noc.status).toBe(201);
    expect(await botMessages()).toHaveLength(1);

    // 모든 리포트는 출처별 "듣다 리포트" 비공개 채널에 메시지로 쌓인다 (구성원 = reports.read 보유자)
    const room = await prisma.chatRoom.findUniqueOrThrow({ where: { dmKey: `report:${orgId}:듣다` }, include: { members: true } });
    expect(room).toEqual(expect.objectContaining({ type: 'CHANNEL', isPrivate: true, name: '듣다 리포트' }));
    const memberIds = room.members.filter((x) => !x.leftAt).map((x) => x.userId);
    expect(memberIds).toContain(ownerId);
    expect(memberIds).not.toContain(memberId);
    const roomMsgs = await prisma.chatMessage.findMany({ where: { roomId: room.id }, orderBy: { createdAt: 'asc' } });
    const bodies = roomMsgs.map((x) => x.body);
    expect(bodies.some((b) => b.includes('[점검 21시] 끊김 1곳') && b.includes('• 숙대점: 매장 쪽'))).toBe(true);
    expect(bodies.some((b) => b.startsWith('🔴 Heartbeat 없음'))).toBe(true);
    expect(roomMsgs.every((x) => x.authorId === null)).toBe(true);
    // 채널 목록 API 로도 보인다 (owner) / 권한 없는 직원은 열 수 없다
    const ownerRooms = await owner.get('/messenger/rooms');
    expect(ownerRooms.status).toBe(200);
    expect(JSON.stringify(ownerRooms.body)).toContain('듣다 리포트');
    expect((await member.get(`/messenger/rooms/${room.id}/messages`)).status).toBeGreaterThanOrEqual(403);

    // 뒤 테스트의 목록 개수에 영향을 주지 않도록 정리
    const ids = [res.body.id, noc.body.id];
    await prisma.notification.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.inboundReport.deleteMany({ where: { id: { in: ids } } });
  });

  it('accepts Authorization: Bearer, explicit source, and dedupes within 24h', async () => {
    const body = { source: '듣다-결제', severity: 'ERROR', title: '미납 3건', dedupeKey: 'billing:2026-12-12', notify: false };
    const first = await post({ Authorization: `Bearer ${token}` }, body);
    expect(first.status).toBe(201);
    const again = await post({ Authorization: `Bearer ${token}` }, { ...body, title: '미납 3건 (재전송)' });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ id: first.body.id, duplicate: true });
    expect(await prisma.inboundReport.count({ where: { dedupeKey: 'billing:2026-12-12' } })).toBe(1);
    // notify:false → 알림 없음
    expect(await prisma.notification.count({ where: { entityId: first.body.id } })).toBe(0);
  });

  it('validates input', async () => {
    expect((await post({ 'X-Oogam-Token': token }, {})).status).toBe(400);
    expect((await post({ 'X-Oogam-Token': token }, { title: 'x', link: 'http://insecure.example.com' })).status).toBe(400);
    expect((await post({ 'X-Oogam-Token': token }, { title: 'x', severity: 'fatal' })).status).toBe(400);
    expect((await post({ 'X-Oogam-Token': token }, { title: 'x'.repeat(201) })).status).toBe(400);
  });

  it('lists, filters, reads and marks the notification read', async () => {
    const list = await owner.get('/reports');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items[0]).toEqual(expect.objectContaining({ bodyLength: expect.any(Number) }));
    expect((await owner.get('/reports?severity=warning')).body.total).toBe(1);
    expect((await owner.get('/reports?source=듣다-결제')).body.total).toBe(1);
    expect((await owner.get('/reports?q=강남')).body.total).toBe(1);

    const sources = await executive.get('/reports/sources');
    expect(sources.status).toBe(200);
    expect(sources.body.map((s: { source: string }) => s.source).sort()).toEqual(['듣다', '듣다-결제']);

    const warn = (await owner.get('/reports?severity=WARNING')).body.items[0];
    const detail = await owner.get(`/reports/${warn.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.body).toContain('홍대점');
    expect(detail.body.token).toEqual(expect.objectContaining({ id: tokenId, name: 'Claude 루틴' }));
    expect(await prisma.notification.count({ where: { userId: ownerId, type: 'REPORT', readAt: null } })).toBe(0);
  });

  it('members without reports.read get 403; module grants open it and route notifications', async () => {
    expect((await member.get('/reports')).status).toBe(403);
    expect((await member.get('/reports/sources')).status).toBe(403);
    await grantModule(orgId, memberId, 'reports.read');
    const res = await post({ 'X-Oogam-Token': token }, { title: '정기 리포트' });
    expect(res.status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: memberId, type: 'REPORT', entityId: res.body.id } })).toBe(1);
  });

  it('only integrations.manage can delete a report', async () => {
    const id = (await owner.get('/reports')).body.items[0].id;
    expect((await executive.del(`/reports/${id}`)).status).toBe(403);
    expect((await owner.del(`/reports/${id}`)).status).toBe(200);
    expect((await owner.get(`/reports/${id}`)).status).toBe(404);
  });

  it('revoked tokens are rejected', async () => {
    expect((await owner.del(`/integrations/tokens/${tokenId}`)).status).toBe(200);
    const res = await post({ 'X-Oogam-Token': token }, { title: '폐기 후' });
    expect(res.status).toBe(401);
    expect((await owner.get('/integrations/tokens')).body[0].revokedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'integration.token.revoked', entityId: tokenId } })).toBe(1);
  });
});
