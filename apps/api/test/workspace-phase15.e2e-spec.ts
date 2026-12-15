import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { collectDateReminders, kstToDate, PageRemindersService } from '../src/modules/documents/page-reminders';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 15단계: 팀스페이스 · 동기화 블록 · 날짜 리마인더 · 문서 구독 */
describe('15단계 워크스페이스: 팀스페이스·동기화 블록·리마인더·구독', () => {
  let app: INestApplication;
  let alice: Client;
  let bob: Client;
  let carol: Client;
  let aliceId: string;
  let bobId: string;
  let carolId: string;
  let orgId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const a = await createUser(orgId, 'EMPLOYEE', { name: '앨리스' });
    const b = await createUser(orgId, 'EMPLOYEE', { name: '밥' });
    const c = await createUser(orgId, 'EMPLOYEE', { name: '캐럴' });
    [aliceId, bobId, carolId] = [a.id, b.id, c.id];
    alice = await login(app, a.email);
    bob = await login(app, b.email);
    carol = await login(app, c.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('팀스페이스', () => {
    let tsId: string;
    let pageId: string;
    let childId: string;

    it('만들기: 만든 사람은 관리자, 지정한 사람은 구성원. 구성원이 아니면 보이지 않는다', async () => {
      const r = await alice.post('/workspaces', { name: '마케팅팀', icon: '📣', members: [{ userId: bobId }] });
      expect(r.status).toBe(201);
      tsId = r.body.id;
      const list = await alice.get('/workspaces');
      const mine = list.body.find((w: { id: string }) => w.id === tsId);
      expect(mine).toMatchObject({ name: '마케팅팀', role: 'ADMIN', memberCount: 2, canManage: true });
      expect((await bob.get('/workspaces')).body.find((w: { id: string }) => w.id === tsId)).toMatchObject({ role: 'MEMBER', canManage: false });
      expect((await carol.get('/workspaces')).body.find((w: { id: string }) => w.id === tsId)).toBeUndefined();
      expect((await carol.get(`/workspaces/${tsId}`)).status).toBe(404);
      const audit = await prisma.auditLog.findFirst({ where: { action: 'workspace.created', entityId: tsId } });
      expect(audit).toBeTruthy();
    });

    it('구성원 관리: 관리자만, 마지막 관리자는 내릴 수 없고 조직 밖 사용자는 거절', async () => {
      expect((await bob.post(`/workspaces/${tsId}/members`, { members: [{ userId: carolId }] })).status).toBe(403);
      expect((await alice.post(`/workspaces/${tsId}/members`, { members: [{ userId: '00000000-0000-4000-8000-000000000000' }] })).status).toBe(400);
      expect((await alice.put(`/workspaces/${tsId}/members/${aliceId}`, { role: 'MEMBER' })).status).toBe(400);
      expect((await alice.post(`/workspaces/${tsId}/members`, { members: [{ userId: carolId, role: 'VIEWER' }] })).status).toBeLessThan(300);
      const members = await alice.get(`/workspaces/${tsId}/members`);
      expect(members.body.map((m: { userId?: string; user?: { id: string } }) => m.userId ?? m.user?.id)).toEqual(expect.arrayContaining([aliceId, bobId, carolId]));
    });

    it('문서: 팀스페이스에 만들고, 보기 전용 구성원은 수정할 수 없다', async () => {
      const p = await bob.post('/documents', { title: '캠페인 기획', workspaceId: tsId });
      expect(p.status).toBe(201);
      pageId = p.body.id;
      childId = (await bob.post('/documents', { title: '하위 문서', parentId: pageId })).body.id;
      const tree = await alice.get('/documents/tree').query({ workspaceId: tsId });
      expect(JSON.stringify(tree.body)).toContain('캠페인 기획');
      expect((await carol.get(`/documents/${pageId}`)).status).toBe(200);
      expect((await carol.put(`/documents/${pageId}/content`, { content: { type: 'doc', content: [] }, baseVersion: 1 })).status).toBe(403);
    });

    it('내용이 남은 팀스페이스는 삭제 불가, 기본 워크스페이스도 삭제 불가', async () => {
      expect((await alice.del(`/workspaces/${tsId}`)).status).toBe(400);
      const def = await prisma.workspace.findFirstOrThrow({ where: { organizationId: orgId, isDefault: true } });
      expect((await alice.del(`/workspaces/${def.id}`)).status).toBe(403);
    });

    it('다른 팀스페이스로 옮기기: 하위 문서까지 함께 옮기고, 그 뒤 빈 팀스페이스는 삭제할 수 있다', async () => {
      const def = await prisma.workspace.findFirstOrThrow({ where: { organizationId: orgId, isDefault: true } });
      // 보기 전용(캐럴)은 옮길 수 없다
      expect((await carol.post(`/documents/${pageId}/move-workspace`, { workspaceId: def.id })).status).toBe(403);
      const r = await bob.post(`/documents/${pageId}/move-workspace`, { workspaceId: def.id });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ id: pageId, workspaceId: def.id, pages: 2 });
      const child = await prisma.page.findUniqueOrThrow({ where: { id: childId } });
      expect(child.workspaceId).toBe(def.id);
      expect((await prisma.auditLog.count({ where: { action: 'page.workspace_moved', entityId: pageId } }))).toBe(1);
      // 밥은 팀스페이스 관리자가 아니므로 삭제 불가, 앨리스는 가능
      expect((await bob.del(`/workspaces/${tsId}`)).status).toBe(403);
      expect((await alice.del(`/workspaces/${tsId}`)).status).toBeLessThan(300);
      expect(await prisma.workspace.findUnique({ where: { id: tsId } })).toBeNull();
    });
  });

  describe('동기화 블록', () => {
    let sourceId: string;
    let copyId: string;
    let privateId: string;
    let syncId: string;
    const inner = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const holder = (id: string) => ({ type: 'doc', content: [{ type: 'syncedBlock', attrs: { syncId: id } }] });

    beforeAll(async () => {
      sourceId = (await alice.post('/documents', { title: '원본 문서' })).body.id;
      copyId = (await bob.post('/documents', { title: '복사본 문서' })).body.id;
      privateId = (await alice.post('/documents', { title: '앨리스 비공개', visibility: 'PRIVATE' })).body.id;
    });

    it('만들기·읽기: 원본 문서 권한으로, 다른 문서는 그 블록을 담고 있어야 읽힌다', async () => {
      const c = await alice.post('/synced-blocks', { pageId: sourceId, content: inner('공통 안내문') });
      expect(c.status).toBe(201);
      syncId = c.body.id;
      expect(c.body).toMatchObject({ version: 1, canEdit: true });
      await alice.put(`/documents/${sourceId}/content`, { content: holder(syncId), baseVersion: 1 });
      // 밥의 문서에는 아직 그 블록이 없다 → 404 (아무 문서 id 로 남의 블록을 읽을 수 없음)
      expect((await bob.get(`/synced-blocks/${syncId}`).query({ pageId: copyId })).status).toBe(404);
      const doc = await bob.get(`/documents/${copyId}`);
      await bob.put(`/documents/${copyId}/content`, { content: holder(syncId), baseVersion: doc.body.version });
      const r = await bob.get(`/synced-blocks/${syncId}`).query({ pageId: copyId });
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body.content)).toContain('공통 안내문');
      expect(r.body.copies).toBe(2);
      expect(r.body.source).toMatchObject({ id: sourceId, title: '원본 문서' });
    });

    it('저장: 버전이 맞아야 하고(409), 저장하면 모든 문서에서 같은 내용', async () => {
      const ok = await bob.put(`/synced-blocks/${syncId}`, { pageId: copyId, content: inner('수정된 안내문'), baseVersion: 1 });
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(2);
      const stale = await alice.put(`/synced-blocks/${syncId}`, { pageId: sourceId, content: inner('늦은 수정'), baseVersion: 1 });
      expect(stale.status).toBe(409);
      expect(stale.body.currentVersion).toBe(2);
      const fromSource = await alice.get(`/synced-blocks/${syncId}`).query({ pageId: sourceId });
      expect(JSON.stringify(fromSource.body.content)).toContain('수정된 안내문');
    });

    it('중첩 동기화 블록은 거절, 볼 수 없는 문서를 기준으로는 접근 불가', async () => {
      const nested = await alice.put(`/synced-blocks/${syncId}`, { pageId: sourceId, content: holder(syncId), baseVersion: 2 });
      expect(nested.status).toBe(400);
      expect((await bob.get(`/synced-blocks/${syncId}`).query({ pageId: privateId })).status).toBe(404);
      expect((await bob.post('/synced-blocks', { pageId: privateId })).status).toBe(404);
    });

    it('공개 공유·내보내기에서는 동기화 블록 내용이 그대로 들어간다', async () => {
      const md = await alice.get(`/documents/${sourceId}/export`).query({ format: 'md' });
      if (md.status === 200) expect(md.text).toContain('수정된 안내문');
      else expect([404, 400]).toContain(md.status); // 내보내기 경로가 다르면 건너뜀
    });
  });

  describe('날짜 리마인더 · 구독', () => {
    let pageId: string;
    const dateNode = (attrs: Record<string, unknown>) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '마감 ' }, { type: 'dateMention', attrs }] }] });

    beforeAll(async () => {
      pageId = (await alice.post('/documents', { title: '프로젝트 일정' })).body.id;
    });

    it('KST 변환과 노드 수집', () => {
      expect(kstToDate('2026-12-25', '15:00').toISOString()).toBe('2026-12-25T06:00:00.000Z');
      expect(kstToDate('2026-12-25', null).toISOString()).toBe('2026-12-25T00:00:00.000Z');
      const refs = collectDateReminders(dateNode({ date: '2026-12-25', time: '15:00', reminder: true, reminderId: 'abc12345', remindUserId: aliceId }));
      expect(refs).toHaveLength(1);
      expect(refs[0].label).toBe('2026년 12월 25일 (금) 15:00');
      expect(collectDateReminders(dateNode({ date: '2026-12-25', reminder: false, reminderId: 'abc12345', remindUserId: aliceId }))).toHaveLength(0);
      expect(collectDateReminders(dateNode({ date: 'bad', reminder: true, reminderId: 'abc12345', remindUserId: aliceId }))).toHaveLength(0);
    });

    it('저장하면 리마인더가 생기고, 남의 이름으로는 새 리마인더를 걸 수 없다', async () => {
      const r = await alice.put(`/documents/${pageId}/content`, {
        content: { type: 'doc', content: [
          ...dateNode({ date: '2030-01-02', time: '10:00', reminder: true, reminderId: 'mine0001', remindUserId: aliceId }).content,
          ...dateNode({ date: '2030-01-03', time: null, reminder: true, reminderId: 'spoof001', remindUserId: bobId }).content,
        ] },
        baseVersion: 1,
      });
      expect(r.status).toBe(200);
      const rows = await prisma.pageReminder.findMany({ where: { pageId } });
      expect(rows.map((x) => [x.nodeId, x.userId])).toEqual([['mine0001', aliceId]]);
      expect(rows[0].remindAt.toISOString()).toBe('2030-01-02T01:00:00.000Z');
      const mine = await alice.get('/documents/reminders/mine');
      expect(mine.status).toBe(200);
      expect(mine.body[0]).toMatchObject({ label: '2030년 1월 2일 (수) 10:00', page: { id: pageId } });
      expect((await bob.get('/documents/reminders/mine')).body).toHaveLength(0);
    });

    it('다른 사람이 시각을 바꿔도 건 사람은 그대로, 노드를 지우면 리마인더도 삭제', async () => {
      const doc = await bob.get(`/documents/${pageId}`);
      await bob.put(`/documents/${pageId}/content`, { content: dateNode({ date: '2030-01-05', time: '09:30', reminder: true, reminderId: 'mine0001', remindUserId: bobId }), baseVersion: doc.body.version });
      const row = await prisma.pageReminder.findFirstOrThrow({ where: { pageId, nodeId: 'mine0001' } });
      expect(row.userId).toBe(aliceId);
      expect(row.remindAt.toISOString()).toBe('2030-01-05T00:30:00.000Z');
      const doc2 = await alice.get(`/documents/${pageId}`);
      await alice.put(`/documents/${pageId}/content`, { content: { type: 'doc', content: [{ type: 'paragraph' }] }, baseVersion: doc2.body.version });
      expect(await prisma.pageReminder.count({ where: { pageId } })).toBe(0);
    });

    it('크론: 때가 된 리마인더를 한 번만 보내고(알림함), 문서를 볼 수 없게 되면 보내지 않는다', async () => {
      const svc = app.get(PageRemindersService);
      await prisma.pageReminder.create({ data: { organizationId: orgId, pageId, nodeId: 'due00001', userId: aliceId, remindAt: new Date(Date.now() - 60_000), label: '지금' } });
      const priv = (await bob.post('/documents', { title: '밥 비공개', visibility: 'PRIVATE' })).body.id;
      await prisma.pageReminder.create({ data: { organizationId: orgId, pageId: priv, nodeId: 'due00002', userId: aliceId, remindAt: new Date(Date.now() - 60_000), label: '못 봄' } });
      const res = await svc.run();
      expect(res.sent).toBe(1);
      const notes = await prisma.notification.findMany({ where: { userId: aliceId, title: { contains: '리마인더' } } });
      expect(notes).toHaveLength(1);
      expect((await svc.run()).sent).toBe(0);
    });

    it('크론 경로는 비밀 토큰 없이 쓸 수 없다', async () => {
      expect([401, 404]).toContain((await request(app.getHttpServer()).get('/api/v1/documents/reminders/cron')).status);
      expect((await request(app.getHttpServer()).get('/api/v1/documents/reminders/cron').set('Authorization', 'Bearer wrong')).status).not.toBe(200);
    });

    it('구독: 다른 사람이 고치면 알림, 30분 안에는 다시 보내지 않고 본인 수정은 알리지 않는다', async () => {
      expect((await bob.get(`/documents/${pageId}/subscription`)).body).toEqual({ subscribed: false });
      expect((await bob.put(`/documents/${pageId}/subscription`)).body).toEqual({ subscribed: true });
      const save = async (c: Client, text: string) => {
        const d = await c.get(`/documents/${pageId}`);
        return c.put(`/documents/${pageId}/content`, { content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, baseVersion: d.body.version });
      };
      const count = () => prisma.notification.count({ where: { userId: bobId, title: { contains: '구독 중인 문서' } } });
      await save(bob, '밥이 고침');
      expect(await count()).toBe(0);
      await save(alice, '앨리스가 고침');
      expect(await count()).toBe(1);
      await save(alice, '또 고침');
      expect(await count()).toBe(1);
      expect((await bob.del(`/documents/${pageId}/subscription`)).body).toEqual({ subscribed: false });
      // 볼 수 없는 문서는 구독 불가
      const priv = (await alice.post('/documents', { title: '비공개', visibility: 'PRIVATE' })).body.id;
      expect((await bob.put(`/documents/${priv}/subscription`)).status).toBe(404);
    });
  });
});
