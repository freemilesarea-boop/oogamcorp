import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import * as Y from 'yjs';
import { LinkPreviewService } from '../src/modules/link-preview/link-preview.service';
import { isBlockedAddress } from '../src/modules/link-preview/ssrf-guard';
import { ydocToJson } from '../src/modules/documents/ydoc';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

describe('편집기 고도화: 링크 미리보기 API · 새 블록 저장/동시 편집/복원', () => {
  let app: INestApplication;
  let alice: Client;
  let server: http.Server;
  let port: number;
  let targetId: string;

  beforeAll(async () => {
    const { organizationId: orgId } = await resetDatabase();
    app = await createApp();
    const a = await createUser(orgId, 'EMPLOYEE', { name: '앨리스' });
    alice = await login(app, a.email);
    server = http.createServer((req, res) => {
      if (req.url === '/meta') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><meta property="og:title" content="테스트 페이지"><meta property="og:description" content="미리보기 설명"></head></html>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    const t = await alice.post('/documents', { title: '연결 대상' });
    targetId = t.body.id;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await app.close();
    await prisma.$disconnect();
  });

  it('링크 미리보기: 로그인 필요, 위험한 주소는 400', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/link-preview').query({ url: 'https://example.com' })).status).toBe(401);
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'file:///etc/passwd', 'ftp://example.com/', 'http://localhost:3000/', 'http://10.0.0.1/', 'http://user:pw@example.com/']) {
      const r = await alice.get('/link-preview').query({ url });
      expect([url, r.status]).toEqual([url, 400]);
    }
    expect((await alice.get('/link-preview')).status).toBe(400);
    expect((await alice.get('/link-preview').query({ url: 'https://example.com', extra: '1' })).status).toBe(400);
  });

  it('링크 미리보기: og 정보 반환, 사설 주소로의 리다이렉트 차단', async () => {
    const svc = app.get(LinkPreviewService);
    // 테스트 서버(루프백)만 예외 허용
    svc.fetchOptions = { isAllowed: (ip) => ip === '127.0.0.1' || !isBlockedAddress(ip), allowedPorts: ['', '80', '443', String(port)] };
    try {
      const ok = await alice.get('/link-preview').query({ url: `http://127.0.0.1:${port}/page` });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ title: '테스트 페이지', description: '미리보기 설명', siteName: '127.0.0.1' });
      const meta = await alice.get('/link-preview').query({ url: `http://127.0.0.1:${port}/meta` });
      expect(meta.status).toBe(400);
    } finally {
      svc.fetchOptions = {};
    }
  });

  it('새 블록이 REST 저장 → 공동 편집 상태 → 버전 복원까지 보존된다', async () => {
    const page = await alice.post('/documents', { title: '고급 블록 문서' });
    const id = page.body.id as string;
    const content = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2, blockColor: 'red', blockId: 'zz123456' }, content: [{ type: 'text', text: '단 나누기' }] },
        { type: 'columns', content: [
          { type: 'column', attrs: { width: 40 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '왼쪽 열', marks: [{ type: 'textColor', attrs: { color: 'blue' } }] }] }] },
          { type: 'column', attrs: { width: 60 }, content: [{ type: 'mathBlock', attrs: { latex: 'e^{i\\pi}+1=0' } }] },
        ] },
        { type: 'pageLink', attrs: { pageId: targetId, title: '연결 대상', icon: null } },
        { type: 'embed', attrs: { url: 'https://vimeo.com/76979871' } },
      ],
    };
    const saved = await alice.put(`/documents/${id}/content`, { content, baseVersion: page.body.version });
    expect(saved.status).toBe(200);

    // 공동 편집 시작 상태(Yjs)에도 그대로
    const open = await alice.get(`/documents/${id}/sync`);
    expect(open.status).toBe(200);
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, fromB64(open.body.state));
    const fromY = ydocToJson(ydoc);
    expect(JSON.stringify(fromY)).toContain('"columns"');
    expect(JSON.stringify(fromY)).toContain('e^{i\\\\pi}+1=0');

    // 화면에서 블록 하나 더 추가 (y-prosemirror 표현)
    const toc = new Y.XmlElement('tableOfContents');
    ydoc.getXmlFragment('default').insert(0, [toc]);
    const update = Y.encodeStateAsUpdate(ydoc, Y.encodeStateVectorFromUpdate(fromB64(open.body.state)));
    const push = await alice.post(`/documents/${id}/sync`, { update: b64(update) });
    expect(push.status).toBe(200);
    const got = await alice.get(`/documents/${id}`);
    expect(got.body.content.content.map((n: { type: string }) => n.type)).toEqual(['tableOfContents', 'heading', 'columns', 'pageLink', 'embed']);

    // 검색 색인 텍스트·백링크
    const row = await prisma.page.findUniqueOrThrow({ where: { id } });
    expect(row.contentText).toContain('e^{i\\pi}+1=0');
    expect(row.contentText).toContain('연결 대상');
    const back = await alice.get(`/documents/${targetId}/backlinks`);
    expect(JSON.stringify(back.body)).toContain(id);

    // 버전 스냅샷 → 내용 교체 → 복원
    const snap = await alice.post(`/documents/${id}/versions`);
    expect(snap.status).toBe(201);
    const cur = await alice.get(`/documents/${id}`);
    await alice.put(`/documents/${id}/content`, { content: { type: 'doc', content: [{ type: 'paragraph' }] }, baseVersion: cur.body.version });
    const restored = await alice.post(`/documents/${id}/versions/${snap.body.id}/restore`);
    expect(restored.status).toBe(200);
    const after = await alice.get(`/documents/${id}`);
    expect(after.body.content.content.map((n: { type: string }) => n.type)).toEqual(['tableOfContents', 'heading', 'columns', 'pageLink', 'embed']);
    expect(after.body.content.content[2].content[0].attrs.width).toBe(40);
  });
});
