import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 14단계: 페이지 빌더 블록 · 컬렉션 추가 이미지 · 포트폴리오 순서 */
describe('CMS page builder', () => {
  let app: INestApplication;
  let orgId: string;
  let exec: Client;
  let manager: Client;
  let employee: Client;
  const pub = () => request(app.getHttpServer());
  const IMG = (n: number) => `https://cdn.example.com/${n}.webp`;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const ex = await createUser(orgId, 'EXECUTIVE');
    const m = await createUser(orgId, 'MANAGER');
    const e = await createUser(orgId, 'EMPLOYEE');
    exec = await login(app, ex.email);
    manager = await login(app, m.email);
    employee = await login(app, e.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('saves blocks on 회사 소개 and serves them only after publish, in order', async () => {
    const current = await manager.get('/cms/pages/about');
    const gallery = {
      id: 'gal', type: 'gallery', heading: '사무실', placement: 'afterBody', columns: 3, mobileColumns: 1, ratio: '4:3', gap: 'md', lightbox: true,
      images: [{ url: IMG(1), alt: '하나' }, { url: IMG(2), alt: '둘', caption: '회의실' }, { url: IMG(3), alt: '셋' }],
    };
    const content = { ...current.body.content, blocks: [gallery, { id: 'note', type: 'text', body: '안녕하세요', placement: 'afterIntro' }] };
    expect((await employee.put('/cms/pages/about', { content })).status).toBe(403);
    const saved = await manager.put('/cms/pages/about', { content });
    expect(saved.status).toBe(200);
    expect(saved.body.content.blocks).toHaveLength(2);

    // 게시 전: 공개본에는 블록이 없다
    expect((await pub().get('/api/v1/public/pages/about')).body.content.blocks).toBeUndefined();
    expect((await exec.post('/cms/pages/about/publish')).status).toBe(200);
    const after = await pub().get('/api/v1/public/pages/about');
    expect(after.body.content.blocks[0].images.map((i: { alt: string }) => i.alt)).toEqual(['하나', '둘', '셋']);

    // 순서 변경 + 이미지 하나 삭제
    const reordered = { ...gallery, columns: 2, images: [gallery.images[2], gallery.images[0]] };
    expect((await manager.put('/cms/pages/about', { content: { ...content, blocks: [reordered] } })).status).toBe(200);
    expect((await exec.post('/cms/pages/about/publish')).status).toBe(200);
    const again = await pub().get('/api/v1/public/pages/about');
    expect(again.body.content.blocks).toHaveLength(1);
    expect(again.body.content.blocks[0].columns).toBe(2);
    expect(again.body.content.blocks[0].images.map((i: { url: string }) => i.url)).toEqual([IMG(3), IMG(1)]);
  });

  it('rejects unsafe or oversized blocks with 400', async () => {
    const put = (blocks: unknown[]) => manager.put('/cms/pages/brands', { content: { blocks } });
    expect((await put([{ id: 'x', type: 'html', body: '<script>alert(1)</script>' }])).status).toBe(400);
    expect((await put([{ id: 'x', type: 'video', url: 'https://evil.example.com/frame' }])).status).toBe(400);
    expect((await put([{ id: 'x', type: 'cta', buttons: [{ label: 'x', href: 'javascript:alert(1)' }] }])).status).toBe(400);
    expect((await put([{ id: 'x', type: 'text', placement: 'afterBody' }])).status).toBe(400); // brands 에는 본문 슬롯 없음
    expect((await put(Array.from({ length: 41 }, (_, i) => ({ id: `s${i}`, type: 'spacer' })))).status).toBe(400);
    expect((await put([{ id: 'v', type: 'video', url: 'https://youtu.be/dQw4w9WgXcQ', placement: 'afterList' }])).status).toBe(200);
  });

  it('home: custom blocks interleave with built-in sections', async () => {
    const current = await manager.get('/cms/pages/home');
    const content = {
      ...current.body.content,
      blocks: [{ id: 'promo', type: 'stats', items: [{ value: '10+', label: '브랜드' }] }],
      sections: [{ key: 'hero', visible: true }, { key: 'block:promo', visible: true }, { key: 'intro', visible: true }],
    };
    const saved = await manager.put('/cms/pages/home', { content });
    expect(saved.status).toBe(200);
    expect(saved.body.content.sections[1]).toEqual({ key: 'block:promo', visible: true });
    expect((await manager.put('/cms/pages/home', { content: { sections: [{ key: 'block:<x>', visible: true }] } })).status).toBe(400);
  });

  it('collections accept ordered extra images (gallery) and expose them publicly', async () => {
    const created = await manager.post('/cms/brands', { name: '갤러리 브랜드', images: [{ url: IMG(1), alt: 'A' }, { url: IMG(2), caption: '두 번째' }] });
    expect(created.status).toBe(201);
    expect(created.body.images).toEqual([{ url: IMG(1), alt: 'A' }, { url: IMG(2), caption: '두 번째' }]);
    expect((await manager.post('/cms/brands', { name: '나쁜 브랜드', images: [{ url: 'javascript:alert(1)' }] })).status).toBe(400);
    expect((await manager.patch(`/cms/brands/${created.body.id}`, { images: [{ url: IMG(2) }, { url: IMG(1), alt: 'A' }] })).body.images[0].url).toBe(IMG(2));
    expect((await exec.post(`/cms/brands/${created.body.id}/status`, { status: 'PUBLISHED' })).status).toBe(200);
    const brand = await pub().get(`/api/v1/public/brands/${encodeURIComponent(created.body.slug)}`);
    expect(brand.body.images.map((i: { url: string }) => i.url)).toEqual([IMG(2), IMG(1)]);

    const area = await manager.post('/cms/business-areas', { title: '갤러리 영역', images: [{ url: IMG(5) }] });
    expect(area.status).toBe(201);
    expect(area.body.images).toHaveLength(1);
    const post = await manager.post('/cms/posts', { type: 'NEWS', title: '갤러리 뉴스', body: '본문', images: [{ url: IMG(6), alt: '현장' }] });
    expect(post.status).toBe(201);
    expect(post.body.images).toEqual([{ url: IMG(6), alt: '현장' }]);
    expect((await manager.patch(`/cms/posts/${post.body.id}`, { images: Array.from({ length: 31 }, (_, i) => ({ url: IMG(i) })) })).status).toBe(400);
  });

  it('portfolio items can be manually reordered', async () => {
    const a = await manager.post('/cms/portfolio', { title: '프로젝트 A', images: [{ url: IMG(7) }] });
    const b = await manager.post('/cms/portfolio', { title: '프로젝트 B' });
    expect(a.body.images).toHaveLength(1);
    expect((await employee.put('/cms/portfolio/order', { ids: [b.body.id, a.body.id] })).status).toBe(403);
    expect((await manager.put('/cms/portfolio/order', { ids: [b.body.id, a.body.id] })).status).toBe(200);
    const list = await manager.get('/cms/portfolio');
    expect(list.body.items.map((i: { title: string }) => i.title)).toEqual(['프로젝트 B', '프로젝트 A']);
    expect((await manager.put('/cms/portfolio/order', { ids: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(400);
  });

  it('restoring a revision brings back the previous images', async () => {
    const brand = await manager.post('/cms/brands', { name: '이력 브랜드', images: [{ url: IMG(1) }] });
    await manager.patch(`/cms/brands/${brand.body.id}`, { images: [] });
    const revs = await prisma.cmsRevision.findMany({ where: { entityId: brand.body.id }, orderBy: { createdAt: 'asc' } });
    const first = revs[0];
    expect((await manager.post(`/cms/revisions/${first.id}/restore`)).status).toBe(200);
    expect((await manager.get(`/cms/brands/${brand.body.id}`)).body.images).toEqual([{ url: IMG(1) }]);
  });
  it('accepts a large HTML file (about 6MB, up to 10,000,000 bytes) through storage and serves it as plain text', async () => {
    const big = `<!doctype html><title>큰 화면</title><div id="big">${'가'.repeat(1_982_000)}</div>`;
    const bytes = Buffer.byteLength(big);
    expect(bytes).toBeGreaterThan(5_900_000);

    expect((await manager.post('/cms/media/html-upload', { size: 10_000_001 })).status).toBe(400);
    expect((await employee.post('/cms/media/html-upload', { size: 100 })).status).toBe(403);
    const t = await manager.post('/cms/media/html-upload', { size: bytes });
    expect(t.status).toBe(201);
    expect(t.body.key).toMatch(new RegExp(`^cms-html/${orgId}/`));

    // 완료 전(파일 없음)에는 거부
    expect((await manager.post('/cms/media/html-complete', { key: t.body.key })).status).toBe(400);
    const up = await manager.agent.put(t.body.url).set('X-CSRF-Token', manager.csrf).set('Content-Type', 'text/plain').send(big);
    expect(up.status).toBe(200);
    const done = await manager.post('/cms/media/html-complete', { key: t.body.key, name: 'big.html' });
    expect(done.status).toBe(201);
    expect(done.body.size).toBe(bytes);

    // 다른 조직 키는 거부
    const foreign = t.body.key.replace(orgId, '00000000-0000-4000-8000-000000000000');
    expect((await manager.post('/cms/media/html-complete', { key: foreign })).status).toBeGreaterThanOrEqual(400);

    const block = { id: 'big', type: 'html', htmlUrl: done.body.url, htmlName: 'big.html', htmlBytes: bytes };
    expect((await manager.put('/cms/pages/brands', { content: { blocks: [block] } })).status).toBe(200);
    expect((await manager.put('/cms/pages/brands', { content: { blocks: [{ ...block, htmlUrl: 'https://evil.example.com/x.html' }] } })).status).toBe(400);

    const file = await pub().get(new URL(done.body.url, 'http://x').pathname);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/^text\/plain/);
    expect(file.text.length).toBe(big.length);
  });
});
