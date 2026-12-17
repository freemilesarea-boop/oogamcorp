import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import { StorageService } from '../src/common/storage/storage.service';
import { thumbKey } from '../src/modules/files/file-thumbnail';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 메신저 사진 미리보기: 원본 대신 작은 WebP 를 만들어 저장하고 오래 캐시 */
describe('Image thumbnails (메신저 사진 미리보기)', () => {
  let app: INestApplication;
  let alice: Client;
  let bob: Client;
  let carol: Client;
  let dmId: string;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    const { organizationId } = await resetDatabase();
    app = await createApp();
    for (const k of ['alice', 'bob', 'carol'] as const) id[k] = (await createUser(organizationId, 'EMPLOYEE', { name: k })).id;
    const all = await prisma.user.findMany({ where: { id: { in: Object.values(id) } } });
    const email = (k: string) => all.find((u) => u.id === id[k])!.email;
    alice = await login(app, email('alice'));
    bob = await login(app, email('bob'));
    carol = await login(app, email('carol'));
    dmId = (await alice.post('/messenger/dm', { userId: id.bob }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const upload = async (buf: Buffer, filename: string, contentType: string) =>
    (await alice.agent.post('/api/v1/files').set('X-CSRF-Token', alice.csrf)
      .field('targetType', 'CHAT_ROOM').field('targetId', dmId)
      .attach('file', buf, { filename, contentType }).expect(201)).body.id as string;

  const binary = (c: Client, url: string) =>
    c.get(url).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  it('serves a small cached WebP instead of the original photo', async () => {
    const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 80, b: 40 } } })
      .composite([{ input: Buffer.from('<svg width="3000" height="2000"><circle cx="1500" cy="1000" r="900" fill="#3366cc"/></svg>') }])
      .jpeg({ quality: 95 }).toBuffer();
    const fileId = await upload(photo, '사진.jpg', 'image/jpeg');

    const res = await binary(bob, `/files/${fileId}/thumb?w=480`).expect(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    const body = res.body as Buffer;
    expect(body.length).toBeLessThan(photo.length / 5);
    expect(await sharp(body).metadata()).toMatchObject({ format: 'webp', width: 480, height: 320 });

    // 뷰어용 1600, 기본값은 480
    expect(await sharp((await binary(bob, `/files/${fileId}/thumb?w=1600`).expect(200)).body).metadata()).toMatchObject({ width: 1600, height: 1067 });
    expect(await sharp((await binary(alice, `/files/${fileId}/thumb`).expect(200)).body).metadata()).toMatchObject({ width: 480 });

    // 한 번 만든 썸네일은 스토리지에 저장해 다시 쓴다
    const file = await prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    const storage = app.get(StorageService);
    expect(await storage.stat(thumbKey(file.storageKey, '480'))).toMatchObject({ size: body.length });
    expect(Buffer.compare((await binary(alice, `/files/${fileId}/thumb?w=480`).expect(200)).body, body)).toBe(0);

    // 미리보기는 다운로드 횟수에 들어가지 않는다
    expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).downloadCount).toBe(0);

    // 허용하지 않는 폭·권한 없는 사람
    await bob.get(`/files/${fileId}/thumb?w=123`).expect(400);
    await carol.get(`/files/${fileId}/thumb?w=480`).expect(404);

    // 파일을 지우면 썸네일도 함께 지운다
    await alice.del(`/files/${fileId}`).expect(200);
    expect(await storage.stat(thumbKey(file.storageKey, '480'))).toBeNull();
    expect(await storage.stat(thumbKey(file.storageKey, '1600'))).toBeNull();
    await bob.get(`/files/${fileId}/thumb?w=480`).expect(404);
  });

  it('keeps small images small and sends GIFs to the original (animation kept)', async () => {
    const small = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#0a0' } }).png().toBuffer();
    const smallId = await upload(small, 'small.png', 'image/png');
    expect(await sharp((await binary(bob, `/files/${smallId}/thumb?w=960`).expect(200)).body).metadata()).toMatchObject({ width: 200, height: 100 });

    const gif = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#00f' } }).gif().toBuffer();
    const gifId = await upload(gif, 'anim.gif', 'image/gif');
    const r = await bob.get(`/files/${gifId}/thumb?w=480`).expect(302);
    expect(r.headers.location).toBe(`/api/v1/files/${gifId}/download?disposition=inline`);
  });
});
