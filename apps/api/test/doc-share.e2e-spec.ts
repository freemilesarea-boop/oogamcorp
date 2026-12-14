import { INestApplication } from '@nestjs/common';
import { unzipSync, strFromU8 } from 'fflate';
import request from 'supertest';
import * as Y from 'yjs';
import { CollabPersistence } from '../src/modules/documents/collab-persistence';
import { collectCommentAnchors, renderHtml, renderMarkdown, stripInlineComments } from '../src/modules/documents/page-render';
import { jsonToYdoc, ydocToJson } from '../src/modules/documents/ydoc';
import { createApp, createUser, login, prisma, resetDatabase, TEST_PASSWORD, type Client } from './helpers';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const para = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });

describe('Docs phase 13: public share, export, lock, inline comments, reactions', () => {
  let app: INestApplication;
  let orgId: string;
  let mgr: Client; // MANAGER: docs.share_public
  let emp: Client; // EMPLOYEE: 편집 가능, 외부 공개 권한 없음
  let carol: Client; // 댓글 권한만 받는 사용자
  let guest: Client;
  let mgrId: string;
  let empId: string;
  let carolId: string;
  let mgrEmail: string;
  let pageId: string;
  let childId: string;
  let privateChildId: string;
  let otherPageId: string;
  let fileId: string;
  let unrefFileId: string;
  const pub = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const m = await createUser(orgId, 'MANAGER', { name: '매니저' });
    const e = await createUser(orgId, 'EMPLOYEE', { name: '사원' });
    const c = await createUser(orgId, 'EMPLOYEE', { name: '캐럴' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    mgrId = m.id;
    empId = e.id;
    carolId = c.id;
    mgrEmail = m.email;
    mgr = await login(app, m.email);
    emp = await login(app, e.email);
    carol = await login(app, c.email);
    guest = await login(app, g.email);

    pageId = (await mgr.post('/documents', { title: '공개 안내서', icon: '📘' })).body.id;
    childId = (await mgr.post('/documents', { title: '하위 공개 문서', parentId: pageId })).body.id;
    privateChildId = (await mgr.post('/documents', { title: '비공개 하위', parentId: pageId, visibility: 'PRIVATE' })).body.id;
    otherPageId = (await mgr.post('/documents', { title: '사내 전용 문서' })).body.id;
    const up = await mgr.agent.post('/api/v1/files').set('X-CSRF-Token', mgr.csrf).field('targetType', 'PAGE').field('targetId', pageId).attach('file', PNG, { filename: 'shot.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    fileId = up.body.id;
    const up2 = await mgr.agent.post('/api/v1/files').set('X-CSRF-Token', mgr.csrf).field('targetType', 'PAGE').field('targetId', pageId).attach('file', PNG, { filename: 'other.png', contentType: 'image/png' });
    unrefFileId = up2.body.id;
    const content = {
      type: 'doc',
      content: [
        para('공개 본문 내용', [{ type: 'bold' }]),
        { type: 'paragraph', content: [
          { type: 'text', text: '담당 ' },
          { type: 'mention', attrs: { id: empId, label: '사원', kind: 'user' } },
          { type: 'text', text: ' 참고 ' },
          { type: 'mention', attrs: { id: otherPageId, label: '사내 전용 문서', kind: 'page' } },
          { type: 'text', text: ' / ' },
          { type: 'mention', attrs: { id: childId, label: '하위 공개 문서', kind: 'page' } },
        ] },
        { type: 'image', attrs: { src: `/api/v1/files/${fileId}/download`, alt: '스크린샷' } },
        { type: 'inlineDatabase', attrs: { databaseId: '11111111-2222-3333-4444-555555555555' }, content: [para('사내 DB 비밀 행')] },
        { type: 'paragraph', content: [{ type: 'text', text: '나쁜 링크', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }, { type: 'text', text: '<script>alert(1)</script>' }] },
      ],
    };
    expect((await mgr.put(`/documents/${pageId}/content`, { content, baseVersion: 1 })).status).toBe(200);
    await mgr.put(`/documents/${childId}/content`, { content: { type: 'doc', content: [para('하위 문서 본문')] }, baseVersion: 1 });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('page-render', () => {
    it('escapes text, drops unsafe links, placeholders unknown blocks, strips comment marks', () => {
      const doc = { type: 'doc', content: [
        para('<b>x</b>', [{ type: 'inlineComment', attrs: { threadId: 'a1' } }]),
        { type: 'unknownEmbed', attrs: { src: 'https://intranet/secret' } },
      ] };
      const html = renderHtml(doc);
      expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
      expect(html).not.toContain('intranet');
      expect(html).toContain('doc-placeholder');
      expect(html).not.toContain('a1');
      expect(renderMarkdown(doc)).toContain('\\<b\\>x\\</b\\>');
      expect([...collectCommentAnchors(doc)]).toEqual(['a1']);
    });

    it('inline comment mark survives JSON ↔ Yjs round trip, and stripping normalizes split text', () => {
      const json = { type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: '앞 ' },
        { type: 'text', text: '표시', marks: [{ type: 'inlineComment', attrs: { threadId: 't-1' } }] },
        { type: 'text', text: ' 뒤' },
      ] }] };
      const out = ydocToJson(jsonToYdoc(json));
      expect(collectCommentAnchors(out).has('t-1')).toBe(true);
      expect(JSON.stringify(stripInlineComments(out))).toBe(JSON.stringify(stripInlineComments({ type: 'doc', content: [para('앞 표시 뒤')] })));
    });
  });

  describe('public web link', () => {
    let token: string;

    it('requires docs.share_public + edit access to publish', async () => {
      // 사원은 편집 가능하지만 외부 공개 권한 없음
      expect((await emp.put(`/documents/${pageId}/public-link`, {})).status).toBe(403);
      const info = await emp.get(`/documents/${pageId}/public-link`);
      expect(info.body).toMatchObject({ canManage: true, canPublish: false, link: null });
      // 게스트(읽기만)
      expect((await guest.put(`/documents/${pageId}/public-link`, {})).status).toBe(403);
      const r = await mgr.put(`/documents/${pageId}/public-link`, { includeSubpages: false });
      expect(r.status).toBe(200);
      token = r.body.link.token;
      expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      expect(r.body.link.url).toBe(`/s/${token}`);
      // 같은 링크 유지 (설정만 변경)
      const again = await mgr.put(`/documents/${pageId}/public-link`, { includeSubpages: false });
      expect(again.body.link.token).toBe(token);
      // 읽기 권한만 있는 사용자에게는 토큰을 보여 주지 않음
      const g = await guest.get(`/documents/${pageId}/public-link`);
      expect(g.body.link.token).toBeNull();
      expect(g.body.link.active).toBe(true);
      const audit = await prisma.auditLog.findMany({ where: { entityId: pageId, action: { startsWith: 'page.public_link' } } });
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['page.public_link.created', 'page.public_link.updated']));
    });

    it('renders stored content without internal data leaks', async () => {
      const r = await pub().get(`/api/v1/share/${token}`);
      expect(r.status).toBe(200);
      expect(r.headers['x-robots-tag']).toContain('noindex');
      expect(r.headers['cache-control']).toBe('no-store');
      const body = JSON.stringify(r.body);
      expect(r.body.title).toBe('공개 안내서');
      expect(r.body.html).toContain('<strong>공개 본문 내용</strong>');
      // 멘션: 이름만, 사용자 ID·이메일 없음 / 공개 범위 밖 문서는 링크 없이 제목만
      expect(r.body.html).toContain('@사원');
      expect(body).not.toContain(empId);
      expect(body).not.toContain(otherPageId);
      expect(body).not.toContain('@test.oogam');
      expect(body).not.toContain(mgrId);
      // 인라인 DB 등 허용 목록 밖 블록은 자리표시자
      expect(body).not.toContain('사내 DB 비밀 행');
      expect(body).not.toContain('11111111-2222');
      expect(r.body.html).toContain('doc-placeholder');
      // XSS 방지
      expect(r.body.html).not.toContain('javascript:');
      expect(r.body.html).not.toContain('<script>');
      // 내부 파일은 토큰 범위 서명 URL 로만
      expect(r.body.html).not.toContain('/api/v1/files/');
      const m = /src="(\/api\/v1\/share\/[^"]+)"/.exec(r.body.html);
      expect(m).toBeTruthy();
      const url = m![1].replace(/&amp;/g, '&');
      const img = await pub().get(url);
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toBe('image/png');
      // 서명 위조·다른 파일·만료 → 404
      expect((await pub().get(url.replace(/s=[^&]+/, 's=AAAA'))).status).toBe(404);
      expect((await pub().get(url.replace(fileId, unrefFileId))).status).toBe(404);
      expect((await pub().get(url.replace(/e=\d+/, 'e=1000'))).status).toBe(404);
      // 하위 문서는 하위 포함을 켜야 열림
      expect((await pub().get(`/api/v1/share/${token}/pages/${childId}`)).status).toBe(404);
      expect((await pub().get('/api/v1/share/not-a-real-token-xxxxxxxxxxxxxxxx')).status).toBe(404);
    });

    it('includes only workspace-visible subpages when enabled', async () => {
      await mgr.put(`/documents/${pageId}/public-link`, { includeSubpages: true });
      const root = await pub().get(`/api/v1/share/${token}`);
      expect(root.body.children.map((c: { id: string }) => c.id)).toEqual([childId]);
      expect(root.body.html).toContain(`href="/s/${token}/${childId}"`);
      const child = await pub().get(`/api/v1/share/${token}/pages/${childId}`);
      expect(child.status).toBe(200);
      expect(child.body.html).toContain('하위 문서 본문');
      expect(child.body.breadcrumbs).toEqual([expect.objectContaining({ title: '공개 안내서', href: `/s/${token}` })]);
      expect((await pub().get(`/api/v1/share/${token}/pages/${privateChildId}`)).status).toBe(404);
      expect((await pub().get(`/api/v1/share/${token}/pages/${otherPageId}`)).status).toBe(404);
    });

    it('supports password protection with hashed password and signed access', async () => {
      const r = await mgr.put(`/documents/${pageId}/public-link`, { password: 'open-sesame' });
      expect(r.body.link.hasPassword).toBe(true);
      const row = await prisma.pageShareLink.findFirstOrThrow({ where: { token } });
      expect(row.passwordHash).toMatch(/^\$argon2/);
      const locked = await pub().get(`/api/v1/share/${token}`);
      expect(locked.status).toBe(401);
      expect(locked.body.requiresPassword).toBe(true);
      expect(JSON.stringify(locked.body)).not.toContain('공개 본문');
      expect((await pub().post(`/api/v1/share/${token}/unlock`).send({ password: 'wrong' })).status).toBe(401);
      const ok = await pub().post(`/api/v1/share/${token}/unlock`).send({ password: 'open-sesame' });
      expect(ok.status).toBe(200);
      const cookie = ([] as string[]).concat(ok.headers['set-cookie'] ?? []).find((c) => c.startsWith('oogam_share_access='))!;
      expect(cookie).toContain(`Path=/s/${token}`);
      expect(cookie).toContain('HttpOnly');
      const access = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
      expect((await pub().get(`/api/v1/share/${token}`).set('X-Share-Access', access)).status).toBe(200);
      expect((await pub().get(`/api/v1/share/${token}`).set('X-Share-Access', access.replace(/.$/, 'x'))).status).toBe(401);
      // 비밀번호를 바꾸면 기존 증명 무효
      await mgr.put(`/documents/${pageId}/public-link`, { password: 'another-pass' });
      expect((await pub().get(`/api/v1/share/${token}`).set('X-Share-Access', access)).status).toBe(401);
      await mgr.put(`/documents/${pageId}/public-link`, { password: null });
      expect((await pub().get(`/api/v1/share/${token}`)).status).toBe(200);
    });

    it('expires links and rejects past expiry dates', async () => {
      expect((await mgr.put(`/documents/${pageId}/public-link`, { expiresAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
      await prisma.pageShareLink.updateMany({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await pub().get(`/api/v1/share/${token}`)).status).toBe(404);
      const st = await mgr.get(`/documents/${pageId}/public-link`);
      expect(st.body.link.expired).toBe(true);
      // 다시 켜면 새 토큰 (예전 주소는 계속 404)
      const again = await mgr.put(`/documents/${pageId}/public-link`, { expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
      expect(again.body.link.token).not.toBe(token);
      expect((await pub().get(`/api/v1/share/${token}`)).status).toBe(404);
      token = again.body.link.token;
      expect((await pub().get(`/api/v1/share/${token}`)).status).toBe(200);
    });

    it('revokes instantly (editor without share permission may revoke) and is audit-logged', async () => {
      expect((await guest.del(`/documents/${pageId}/public-link`)).status).toBe(403);
      const r = await emp.del(`/documents/${pageId}/public-link`);
      expect(r.status).toBe(200);
      expect((await pub().get(`/api/v1/share/${token}`)).status).toBe(404);
      expect(await prisma.auditLog.count({ where: { entityId: pageId, action: 'page.public_link.revoked' } })).toBe(1);
    });

    it('stops serving trashed pages', async () => {
      const t = (await mgr.put(`/documents/${otherPageId}/public-link`, {})).body.link.token;
      expect((await pub().get(`/api/v1/share/${t}`)).status).toBe(200);
      await mgr.del(`/documents/${otherPageId}`);
      expect((await pub().get(`/api/v1/share/${t}`)).status).toBe(404);
      await mgr.post(`/documents/${otherPageId}/restore`);
    });
  });

  describe('page lock & options', () => {
    let lockPage: string;
    let mgrToken: string;
    beforeAll(async () => {
      lockPage = (await mgr.post('/documents', { title: '잠금 테스트' })).body.id;
      await mgr.put(`/documents/${lockPage}/content`, { content: { type: 'doc', content: [para('원문')] }, baseVersion: 1 });
      const res = await pub().post('/api/v1/auth/login').send({ email: mgrEmail, password: TEST_PASSWORD });
      const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('oogam_session='))!;
      mgrToken = cookie.split(';')[0].split('=')[1];
    });

    it('sets full width / small text; viewers cannot change options', async () => {
      const r = await emp.patch(`/documents/${lockPage}/options`, { fullWidth: true, smallText: true });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ fullWidth: true, smallText: true, lockedAt: null });
      expect((await guest.patch(`/documents/${lockPage}/options`, { fullWidth: false })).status).toBe(403);
      const d = await mgr.get(`/documents/${lockPage}`);
      expect(d.body).toMatchObject({ fullWidth: true, smallText: true });
    });

    it('locks editing for everyone (REST, sync, title, version restore, collab) until an editor unlocks', async () => {
      const l = await emp.patch(`/documents/${lockPage}/options`, { locked: true });
      expect(l.status).toBe(200);
      expect(l.body.lockedBy.id).toBe(empId);
      const cur = (await mgr.get(`/documents/${lockPage}`)).body;
      expect(cur.lockedBy.id).toBe(empId);
      const save = await mgr.put(`/documents/${lockPage}/content`, { content: { type: 'doc', content: [para('바꿈')] }, baseVersion: cur.version });
      expect(save.status).toBe(403);
      expect(save.body.code).toBe('PAGE_LOCKED');
      expect((await mgr.patch(`/documents/${lockPage}`, { title: '바꾼 제목' })).status).toBe(403);
      // 동기화: 읽기 전용으로 열리고 본문 변경은 거부
      const open = await mgr.get(`/documents/${lockPage}/sync`);
      expect(open.body).toMatchObject({ readOnly: true, locked: true });
      const doc = new Y.Doc();
      Y.applyUpdate(doc, fromB64(open.body.state));
      const before = Y.encodeStateVector(doc);
      const t = doc.getXmlFragment('default').get(0) as Y.XmlElement;
      (t.get(0) as Y.XmlText).insert(0, '침입 ');
      const push = await mgr.post(`/documents/${lockPage}/sync`, { update: b64(Y.encodeStateAsUpdate(doc, before)) });
      expect(push.status).toBe(403);
      expect(push.body.code).toBe('PAGE_LOCKED');
      // 버전 복원도 막힘
      const snap = await prisma.pageSnapshot.findFirstOrThrow({ where: { pageId: lockPage } });
      expect((await mgr.post(`/documents/${lockPage}/versions/${snap.id}/restore`)).status).toBe(403);
      // 공동 편집 서버: 잠긴 페이지는 읽기 전용 연결
      const p = new CollabPersistence(prisma, ['http://localhost:3000'], ['oogam_session']);
      const ctx = await p.authenticate({ documentName: `page:${lockPage}`, headers: { cookie: `oogam_session=${mgrToken}` } });
      expect(ctx).toMatchObject({ readOnly: true, writable: true });
      expect((await prisma.page.findUniqueOrThrow({ where: { id: lockPage } })).contentText).toBe('원문');
      expect(await prisma.auditLog.count({ where: { entityId: lockPage, action: 'page.locked' } })).toBe(1);
    });

    it('collab server flips open connections when the lock changes', async () => {
      const p = new CollabPersistence(prisma, ['http://localhost:3000'], ['oogam_session']);
      const name = `page:${lockPage}`;
      const ydoc = new Y.Doc();
      await p.load(name, ydoc);
      const conns = [{ readOnly: true, context: { writable: true, readOnly: true } }, { readOnly: true, context: { writable: false, readOnly: true } }];
      await mgr.patch(`/documents/${lockPage}/options`, { locked: false });
      const polled = await p.poll(new Map([[name, ydoc]]));
      expect(polled.lockChanged).toEqual([{ name, locked: false }]);
      CollabPersistence.applyLock(conns, false);
      expect(conns.map((c) => c.readOnly)).toEqual([false, true]);
      await mgr.patch(`/documents/${lockPage}/options`, { locked: true });
      const polled2 = await p.poll(new Map([[name, ydoc]]));
      expect(polled2.lockChanged).toEqual([{ name, locked: true }]);
      CollabPersistence.applyLock(conns, true);
      expect(conns.map((c) => c.readOnly)).toEqual([true, true]);
    });

    it('unlock restores editing', async () => {
      await mgr.patch(`/documents/${lockPage}/options`, { locked: false });
      const cur = (await mgr.get(`/documents/${lockPage}`)).body;
      expect(cur.lockedAt).toBeNull();
      expect((await mgr.put(`/documents/${lockPage}/content`, { content: { type: 'doc', content: [para('수정됨')] }, baseVersion: cur.version })).status).toBe(200);
      expect((await mgr.get(`/documents/${lockPage}/sync`)).body.readOnly).toBe(false);
    });
  });

  describe('export', () => {
    it('exports markdown and html with permission check and audit', async () => {
      const md = await emp.get(`/documents/${pageId}/export?format=md`);
      expect(md.status).toBe(200);
      expect(md.headers['content-type']).toMatch(/text\/markdown/);
      expect(md.headers['content-disposition']).toMatch(/attachment/);
      expect(md.text).toContain('# 📘 공개 안내서');
      expect(md.text).toContain('**공개 본문 내용**');
      expect(md.text).toContain(`](/api/v1/files/${fileId}/download)`);
      const html = await emp.get(`/documents/${pageId}/export?format=html`);
      expect(html.text).toMatch(/^<!DOCTYPE html>/);
      expect(html.text).toContain('<strong>공개 본문 내용</strong>');
      expect(html.text).not.toContain('<script>alert');
      // 비공개 하위 문서는 다른 사용자가 내보낼 수 없음
      expect((await emp.get(`/documents/${privateChildId}/export?format=md`)).status).toBe(404);
      expect((await emp.get(`/documents/${pageId}/export?format=pdf`)).status).toBe(400);
      expect(await prisma.auditLog.count({ where: { entityId: pageId, action: 'page.exported' } })).toBeGreaterThanOrEqual(2);
    });

    it('exports a page tree as zip with assets, skipping pages the user cannot view', async () => {
      const r = await emp.get(`/documents/${pageId}/export?format=zip&subpages=1`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toBe('application/zip');
      const files = unzipSync(new Uint8Array(r.body as Buffer));
      const names = Object.keys(files);
      expect(names).toEqual(expect.arrayContaining(['공개 안내서/공개 안내서.md', '공개 안내서/공개 안내서.html', '공개 안내서/하위 공개 문서.md']));
      expect(names.some((n) => n.includes('비공개 하위'))).toBe(false);
      expect(names.some((n) => n.startsWith('공개 안내서/assets/') && n.endsWith('shot.png'))).toBe(true);
      const rootMd = strFromU8(files['공개 안내서/공개 안내서.md']);
      expect(rootMd).toMatch(/\]\(assets\/[0-9a-f]{8}-shot\.png\)/);
      expect(rootMd).toContain(encodeURI('하위 공개 문서.md'));
      // 매니저(작성자)는 비공개 하위 포함
      const all = await mgr.get(`/documents/${pageId}/export?format=zip&subpages=1`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(Object.keys(unzipSync(new Uint8Array(all.body as Buffer))).some((n) => n.includes('비공개 하위'))).toBe(true);
    });

    it('serves print view data for PDF', async () => {
      const r = await emp.get(`/documents/${pageId}/export/print`);
      expect(r.status).toBe(200);
      expect(r.body.html).toContain(`/api/v1/files/${fileId}/download`);
      expect(r.body.title).toBe('공개 안내서');
    });
  });

  describe('inline comments', () => {
    let restricted: string;
    beforeAll(async () => {
      restricted = (await mgr.post('/documents', { title: '검토 문서', visibility: 'RESTRICTED' })).body.id;
      await mgr.put(`/documents/${restricted}/content`, { content: { type: 'doc', content: [para('검토할 문장입니다')] }, baseVersion: 1 });
      expect((await mgr.post(`/documents/${restricted}/access/grants`, { userId: carolId, access: 'COMMENT' })).status).toBe(201);
    });

    it('commenter can anchor a comment (mark-only change) but not edit text; mentions notify; deleted text is reported', async () => {
      const anchorId = '8f0c0f4e-7a43-4a4e-9a51-2a1d2e3f4a5b';
      const c = await carol.post('/comments', { targetType: 'PAGE', targetId: restricted, body: '@매니저 이 부분 확인', mentions: [mgrId], anchorId, anchorText: '문장' });
      expect(c.status).toBe(201);
      expect(await prisma.notification.count({ where: { userId: mgrId, type: 'MENTION' } })).toBeGreaterThanOrEqual(1);
      // 댓글 권한으로 마크 적용 (동기화 API)
      const open = await carol.get(`/documents/${restricted}/sync`);
      expect(open.body).toMatchObject({ readOnly: true, canAnchor: true });
      const doc = new Y.Doc();
      Y.applyUpdate(doc, fromB64(open.body.state));
      const sv = Y.encodeStateVector(doc);
      const text = (doc.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;
      text.format(4, 2, { inlineComment: { threadId: anchorId } });
      const push = await carol.post(`/documents/${restricted}/sync`, { update: b64(Y.encodeStateAsUpdate(doc, sv)) });
      expect(push.status).toBe(200);
      const saved = await prisma.page.findUniqueOrThrow({ where: { id: restricted } });
      expect(collectCommentAnchors(saved.content).has(anchorId)).toBe(true);
      expect(saved.contentText).toBe('검토할 문장입니다');
      expect(saved.updatedById).toBe(mgrId);
      // 본문을 바꾸는 변경은 거부
      const sv2 = Y.encodeStateVector(doc);
      text.insert(0, '몰래 ');
      expect((await carol.post(`/documents/${restricted}/sync`, { update: b64(Y.encodeStateAsUpdate(doc, sv2)) })).status).toBe(403);

      let list = await carol.get(`/comments?targetType=PAGE&targetId=${restricted}`);
      expect(list.body.items[0].anchor).toEqual({ id: anchorId, text: '문장', missing: false });

      // 편집자가 표시된 원문을 지움 → 원문이 삭제됨
      const cur = (await mgr.get(`/documents/${restricted}`)).body;
      await mgr.put(`/documents/${restricted}/content`, { content: { type: 'doc', content: [para('다른 내용')] }, baseVersion: cur.version });
      await prisma.comment.update({ where: { id: c.body.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      list = await carol.get(`/comments?targetType=PAGE&targetId=${restricted}`);
      expect(list.body.items[0].anchor.missing).toBe(true);
      // 답글에는 앵커 불가
      expect((await carol.post('/comments', { targetType: 'PAGE', targetId: restricted, body: 're', parentId: c.body.id, anchorId })).status).toBe(400);
    });
  });

  describe('reactions & page info', () => {
    it('toggles page and comment reactions with counts and who reacted', async () => {
      let r = await emp.post(`/documents/${pageId}/reactions`, { emoji: '👍' });
      expect(r.status).toBe(200);
      expect(r.body.on).toBe(true);
      await mgr.post(`/documents/${pageId}/reactions`, { emoji: '👍' });
      const list = await guest.get(`/documents/${pageId}/reactions`);
      expect(list.body).toEqual([expect.objectContaining({ emoji: '👍', count: 2, mine: false })]);
      expect(list.body[0].users.map((u: { name: string }) => u.name).sort()).toEqual(['매니저', '사원']);
      r = await emp.post(`/documents/${pageId}/reactions`, { emoji: '👍' });
      expect(r.body.on).toBe(false);
      expect(r.body.reactions[0].count).toBe(1);
      expect((await emp.post(`/documents/${pageId}/reactions`, { emoji: 'abc' })).status).toBe(400);
      expect((await emp.post(`/documents/${privateChildId}/reactions`, { emoji: '🎉' })).status).toBe(404);

      const c = await emp.post('/comments', { targetType: 'PAGE', targetId: pageId, body: '좋아요' });
      expect((await mgr.post(`/comments/${c.body.id}/reactions`, { emoji: '🎉' })).status).toBe(200);
      const comments = await emp.get(`/comments?targetType=PAGE&targetId=${pageId}`);
      const item = comments.body.items.find((x: { id: string }) => x.id === c.body.id);
      expect(item.reactions).toEqual([expect.objectContaining({ emoji: '🎉', count: 1, mine: false })]);
      expect(item.anchor).toBeNull();
    });

    it('reports views, viewers and last editor', async () => {
      await guest.get(`/documents/${pageId}`);
      await emp.get(`/documents/${pageId}`);
      await emp.get(`/documents/${pageId}`);
      const info = await guest.get(`/documents/${pageId}/info`);
      expect(info.status).toBe(200);
      expect(info.body.views).toBeGreaterThanOrEqual(3);
      expect(info.body.viewers).toBeGreaterThanOrEqual(2);
      expect(info.body.recentViewers[0].user.id).toBe(empId);
      expect(info.body.updatedBy.id).toBe(mgrId);
      expect(info.body.createdBy.id).toBe(mgrId);
    });
  });
});
