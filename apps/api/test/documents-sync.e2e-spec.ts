import { INestApplication } from '@nestjs/common';
import * as Y from 'yjs';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

/** 화면(Y.Doc) 흉내: 서버와 같은 'default' 조각을 편집한다 */
class FakeEditor {
  doc = new Y.Doc();
  seq = 0;
  private pending: Uint8Array[] = [];
  constructor(private readonly c: Client, private readonly pageId: string) {
    this.doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin !== 'remote') this.pending.push(u);
    });
  }
  get frag() {
    return this.doc.getXmlFragment('default');
  }
  async open() {
    const r = await this.c.get(`/documents/${this.pageId}/sync`);
    if (r.status !== 200) return r;
    Y.applyUpdate(this.doc, fromB64(r.body.state), 'remote');
    this.seq = r.body.seq;
    return r;
  }
  paragraph(text: string, extra: Y.XmlElement[] = []) {
    const p = new Y.XmlElement('paragraph');
    const t = new Y.XmlText();
    t.insert(0, text);
    p.insert(0, [t, ...extra]);
    this.frag.insert(this.frag.length, [p]);
  }
  mention(id: string, label: string, kind: 'user' | 'page') {
    const m = new Y.XmlElement('mention');
    m.setAttribute('id', id);
    m.setAttribute('label', label);
    m.setAttribute('kind', kind);
    return m;
  }
  async flush() {
    const update = Y.mergeUpdates(this.pending);
    this.pending = [];
    const r = await this.c.post(`/documents/${this.pageId}/sync`, { update: b64(update) });
    return { r, update };
  }
  async pull() {
    const r = await this.c.get(`/documents/${this.pageId}/sync/updates?since=${this.seq}`);
    expect(r.status).toBe(200);
    if (r.body.full) Y.applyUpdate(this.doc, fromB64(r.body.full), 'remote');
    if (r.body.update) Y.applyUpdate(this.doc, fromB64(r.body.update), 'remote');
    this.seq = r.body.seq;
    return r;
  }
  text() {
    return this.frag.toString();
  }
}

describe('Documents: API co-editing, mentions, backlinks, favorites', () => {
  let app: INestApplication;
  let orgId: string;
  let alice: Client;
  let bob: Client;
  let carol: Client;
  let guest: Client;
  let aliceId: string;
  let bobId: string;
  let carolId: string;
  let pageId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const a = await createUser(orgId, 'EMPLOYEE', { name: '앨리스' });
    const b = await createUser(orgId, 'EMPLOYEE', { name: '밥' });
    const c = await createUser(orgId, 'EMPLOYEE', { name: '캐럴' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    aliceId = a.id;
    bobId = b.id;
    carolId = c.id;
    alice = await login(app, a.email);
    bob = await login(app, b.email);
    carol = await login(app, c.email);
    guest = await login(app, g.email);
    const r = await alice.post('/documents', { title: '공동 편집 문서' });
    pageId = r.body.id;
    // REST 로 먼저 쓴 내용이 공동 편집 출발점이 된다
    const save = await alice.put(`/documents/${pageId}/content`, {
      baseVersion: r.body.version,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '처음 내용' }] }] },
    });
    expect(save.status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('opens from the same seeded state for everyone (no duplicated content)', async () => {
    const a = new FakeEditor(alice, pageId);
    const b = new FakeEditor(bob, pageId);
    const ra = await a.open();
    const rb = await b.open();
    expect(ra.status).toBe(200);
    expect(ra.body.readOnly).toBe(false);
    expect(ra.body.realtime).toBeNull(); // 테스트 환경: 실시간 설정 없음 → 주기 확인
    expect(rb.body.state).toBe(ra.body.state);
    expect(a.text()).toBe('<paragraph>처음 내용</paragraph>');
    const g = new FakeEditor(guest, pageId);
    const rg = await g.open();
    expect(rg.status).toBe(200);
    expect(rg.body.readOnly).toBe(true);
  });

  it('merges concurrent edits from two editors and keeps the JSON body in step', async () => {
    const a = new FakeEditor(alice, pageId);
    const b = new FakeEditor(bob, pageId);
    await a.open();
    await b.open();
    a.paragraph('앨리스 줄');
    b.paragraph('밥 줄');
    const pa = await a.flush();
    expect(pa.r.status).toBe(200);
    const pb = await b.flush();
    expect(pb.r.status).toBe(200);
    expect(pb.r.body.seq).toBeGreaterThan(pa.r.body.seq);
    await a.pull();
    await b.pull();
    expect(a.text()).toBe(b.text());
    expect(a.text()).toContain('앨리스 줄');
    expect(a.text()).toContain('밥 줄');
    expect(a.text().match(/처음 내용/g)).toHaveLength(1);

    const page = await alice.get(`/documents/${pageId}`);
    const texts = JSON.stringify(page.body.content);
    expect(texts).toContain('앨리스 줄');
    expect(texts).toContain('밥 줄');

    // 같은 변경을 다시 보내도 순번이 늘지 않는다
    const again = await alice.post(`/documents/${pageId}/sync`, { update: b64(pa.update) });
    expect(again.status).toBe(200);
    expect(again.body.seq).toBe(pb.r.body.seq);
  });

  it('rejects edits from viewers, outsiders and malformed input', async () => {
    const u = new Y.Doc();
    u.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]);
    const update = b64(Y.encodeStateAsUpdate(u));
    expect((await guest.post(`/documents/${pageId}/sync`, { update })).status).toBe(403);
    expect((await alice.post(`/documents/${pageId}/sync`, { update: '!!!' })).status).toBe(400);
    expect((await alice.post(`/documents/${pageId}/sync`, { update: b64(new Uint8Array([1, 2, 3, 4, 5])) })).status).toBe(400);

    const priv = await alice.post('/documents', { title: '비공개 메모' });
    await alice.patch(`/documents/${priv.body.id}/visibility`, { visibility: 'PRIVATE' });
    expect((await bob.get(`/documents/${priv.body.id}/sync`)).status).toBe(404);
    expect((await bob.get(`/documents/${priv.body.id}/sync/updates?since=0`)).status).toBe(404);
    expect((await bob.post(`/documents/${priv.body.id}/sync`, { update })).status).toBe(404);
  });

  it('REST saves and version restores reach open editors as updates', async () => {
    const a = new FakeEditor(alice, pageId);
    await a.open();
    const cur = await bob.get(`/documents/${pageId}`);
    const save = await bob.put(`/documents/${pageId}/content`, {
      baseVersion: cur.body.version,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'REST 로 바꾼 내용' }] }] },
    });
    expect(save.status).toBe(200);
    await a.pull();
    expect(a.text()).toBe('<paragraph>REST 로 바꾼 내용</paragraph>');

    const versions = await alice.get(`/documents/${pageId}/versions`);
    const oldest = versions.body.items[versions.body.items.length - 1];
    expect((await alice.post(`/documents/${pageId}/versions/${oldest.id}/restore`)).status).toBe(200);
    await a.pull();
    expect(a.text()).not.toContain('REST 로 바꾼 내용');
  });

  it('a client far behind (or new) gets the full state', async () => {
    const r = await alice.get(`/documents/${pageId}/sync/updates?since=0`);
    expect(r.status).toBe(200);
    expect(r.body.full).toBeTruthy();
    expect(r.body.update).toBeNull();
  });

  it('notifies people mentioned in the body once, and only if they can see the page', async () => {
    const a = new FakeEditor(alice, pageId);
    await a.open();
    a.paragraph('확인 부탁 ', [a.mention(bobId, '밥', 'user')]);
    expect((await a.flush()).r.status).toBe(200);
    const n1 = await prisma.notification.findMany({ where: { userId: bobId, type: 'MENTION', entityId: pageId } });
    expect(n1).toHaveLength(1);
    expect(n1[0].link).toBe(`/admin/docs/${pageId}`);
    // 다시 저장해도 중복 알림 없음
    a.paragraph('추가 문장');
    await a.flush();
    expect(await prisma.notification.count({ where: { userId: bobId, type: 'MENTION', entityId: pageId } })).toBe(1);
    // 본인 멘션은 알림 없음
    a.paragraph('나 ', [a.mention(aliceId, '앨리스', 'user')]);
    await a.flush();
    expect(await prisma.notification.count({ where: { userId: aliceId, type: 'MENTION' } })).toBe(0);
    // 검색용 본문에 @이름 포함
    const page = await prisma.page.findUniqueOrThrow({ where: { id: pageId } });
    expect(page.contentText).toContain('@밥');

    // 비공개 문서에서 볼 수 없는 사람을 멘션해도 알림(=제목)이 가지 않는다
    const priv = await alice.post('/documents', { title: '비밀 기획' });
    await alice.patch(`/documents/${priv.body.id}/visibility`, { visibility: 'PRIVATE' });
    const p = new FakeEditor(alice, priv.body.id);
    await p.open();
    p.paragraph('', [p.mention(carolId, '캐럴', 'user')]);
    expect((await p.flush()).r.status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: carolId, entityId: priv.body.id } })).toBe(0);
  });

  it('computes backlinks from @page mentions, filtered by what the viewer can see', async () => {
    const target = await bob.post('/documents', { title: '용어집' });
    const pub = await alice.post('/documents', { title: '회의록' });
    const priv = await alice.post('/documents', { title: '내 메모' });
    await alice.patch(`/documents/${priv.body.id}/visibility`, { visibility: 'PRIVATE' });
    for (const src of [pub.body.id, priv.body.id]) {
      const e = new FakeEditor(alice, src);
      await e.open();
      e.paragraph('참고: ', [e.mention(target.body.id, '용어집', 'page')]);
      expect((await e.flush()).r.status).toBe(200);
    }
    const mine = await alice.get(`/documents/${target.body.id}/backlinks`);
    expect(mine.status).toBe(200);
    expect(mine.body.map((p: { id: string }) => p.id).sort()).toEqual([pub.body.id, priv.body.id].sort());
    const bobs = await bob.get(`/documents/${target.body.id}/backlinks`);
    expect(bobs.body.map((p: { id: string }) => p.id)).toEqual([pub.body.id]);

    // 링크를 지우면 백링크도 사라진다
    const cur = await alice.get(`/documents/${pub.body.id}`);
    await alice.put(`/documents/${pub.body.id}/content`, { baseVersion: cur.body.version, content: { type: 'doc', content: [] } });
    const after = await bob.get(`/documents/${target.body.id}/backlinks`);
    expect(after.body).toEqual([]);
  });

  it('keeps per-user favorites and recently viewed pages', async () => {
    const d1 = await alice.post('/documents', { title: '즐겨찾기1' });
    const d2 = await alice.post('/documents', { title: '즐겨찾기2' });
    expect((await bob.put(`/documents/${d1.body.id}/favorite`)).status).toBe(200);
    expect((await bob.put(`/documents/${d2.body.id}/favorite`)).status).toBe(200);
    expect((await bob.put(`/documents/${d2.body.id}/favorite`)).status).toBe(200); // 중복 안전
    let fav = await bob.get('/documents/favorites');
    expect(fav.body.map((p: { title: string }) => p.title)).toEqual(['즐겨찾기1', '즐겨찾기2']);
    fav = await bob.post('/documents/favorites/order', { pageIds: [d2.body.id, d1.body.id] });
    expect(fav.status).toBe(200);
    expect(fav.body.map((p: { title: string }) => p.title)).toEqual(['즐겨찾기2', '즐겨찾기1']);
    expect((await bob.get(`/documents/${d1.body.id}`)).body.favorite).toBe(true);
    expect((await alice.get(`/documents/favorites`)).body).toEqual([]);
    // 문서가 비공개로 바뀌면 목록에서 빠진다
    await alice.patch(`/documents/${d1.body.id}/visibility`, { visibility: 'PRIVATE' });
    expect((await bob.get('/documents/favorites')).body.map((p: { id: string }) => p.id)).toEqual([d2.body.id]);
    expect((await bob.del(`/documents/${d2.body.id}/favorite`)).status).toBe(200);
    expect((await bob.get('/documents/favorites')).body).toEqual([]);
    // 비공개 문서는 즐겨찾기에 넣을 수 없다
    expect((await bob.put(`/documents/${d1.body.id}/favorite`)).status).toBe(404);

    await carol.get(`/documents/${d2.body.id}`);
    await carol.get(`/documents/${pageId}`);
    const recent = await carol.get('/documents/recent');
    expect(recent.status).toBe(200);
    expect(recent.body.map((p: { id: string }) => p.id)).toEqual([pageId, d2.body.id]);
  });
});
