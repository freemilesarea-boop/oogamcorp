import { INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { resolve } from 'node:path';
import { resetConfigCache } from '../src/config/configuration';
import { EICAR_TEST_SIGNATURE } from '../src/common/storage/malware-scanner';
import { LargeUploadService } from '../src/modules/files/large-upload.service';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from('%PDF-1.4\n%test\n1 0 obj << /Type /Catalog >> endobj\n');
/** ISO BMFF(mp4) 헤더 + 채움 */
const mp4 = (size: number, extra = '') => {
  const head = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom\x00\x00\x02\x00isomiso2', 'latin1')]);
  const tail = Buffer.from(extra, 'latin1');
  return Buffer.concat([head, Buffer.alloc(size - head.length - tail.length, 0x11), tail]);
};
const MARKER = 'OOGAM-FAKE-MALWARE-MARKER';
const ENV_KEYS = ['MALWARE_SCAN_MODE', 'MAX_LARGE_UPLOAD_MB', 'LARGE_UPLOAD_INSPECT_MB', 'CLAMAV_HOST', 'CLAMAV_PORT', 'CLAMAV_TIMEOUT_MS', 'CRON_SECRET'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const setEnv = (vars: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>) => {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigCache();
};

/** clamd INSTREAM 흉내: 마커가 있으면 FOUND */
function startFakeClamd(): Promise<{ server: Server; port: number }> {
  const server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    let commandRead = false;
    const data: Buffer[] = [];
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!commandRead) {
        const nul = buf.indexOf(0);
        if (nul < 0) return;
        commandRead = true;
        buf = buf.subarray(nul + 1);
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          sock.end(Buffer.concat(data).includes(MARKER) ? 'stream: Oogam.Test.Marker FOUND\0' : 'stream: OK\0');
          buf = Buffer.alloc(0);
          return;
        }
        if (buf.length < 4 + len) return;
        data.push(buf.subarray(4, 4 + len));
        buf = buf.subarray(4 + len);
      }
    });
    sock.on('error', () => undefined);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: (server.address() as AddressInfo).port })));
}

describe('Large direct uploads, signed downloads, file library (phase 13 media)', () => {
  let app: INestApplication;
  let orgId: string;
  let alice: Client;
  let bob: Client;
  let guest: Client;
  let owner: Client;
  let pageId: string;
  let childId: string;
  let privateId: string;

  const init = (c: Client, body: Record<string, unknown>) => c.post('/files/uploads', body);
  const put = (c: Client, id: string, buf: Buffer) =>
    c.agent.put(`/api/v1/files/uploads/${id}/content`).set('X-CSRF-Token', c.csrf).set('Content-Type', 'application/octet-stream').send(buf);
  const complete = (c: Client, id: string) => c.post(`/files/uploads/${id}/complete`);
  /** init → PUT → complete */
  async function directUpload(c: Client, buf: Buffer, name: string, mimeType: string, target: string | null = pageId, size = buf.length) {
    const i = await init(c, { name, size, mimeType, ...(target ? { targetType: 'PAGE', targetId: target } : {}) });
    if (i.status !== 201) return { init: i, done: i };
    const p = await put(c, i.body.uploadId, buf);
    if (p.status !== 200) return { init: i, done: p };
    return { init: i, done: await complete(c, i.body.uploadId) };
  }
  const storagePath = (key: string) => resolve(process.env.STORAGE_LOCAL_DIR!, key);

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    setEnv({ MALWARE_SCAN_MODE: 'off', MAX_LARGE_UPLOAD_MB: '1', LARGE_UPLOAD_INSPECT_MB: '0.01' }); // 1MB / ≈10KB
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    alice = await login(app, (await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' })).email);
    bob = await login(app, (await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠' })).email);
    guest = await login(app, (await createUser(orgId, 'GUEST')).email);
    pageId = (await alice.post('/documents', { title: '미디어 자료' })).body.id;
    childId = (await alice.post('/documents', { title: '하위 자료', parentId: pageId })).body.id;
    privateId = (await alice.post('/documents', { title: '개인 메모', visibility: 'PRIVATE' })).body.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    setEnv(savedEnv);
  });

  describe('upload issuance checks', () => {
    it('requires files.write and target permission', async () => {
      expect((await init(guest, { name: 'a.png', size: 10, mimeType: 'image/png' })).status).toBe(403);
      expect((await init(bob, { name: 'a.png', size: 10, mimeType: 'image/png', targetType: 'PAGE', targetId: privateId })).status).toBe(403);
      expect((await init(alice, { name: 'a.png', size: 10, mimeType: 'image/png', targetType: 'PAGE', targetId: privateId })).status).toBe(201);
    });

    it('checks declared size and type', async () => {
      expect((await init(alice, { name: 'big.mp4', size: 2 * 1024 * 1024, mimeType: 'video/mp4' })).status).toBe(413);
      expect((await init(alice, { name: 'zero.mp4', size: 0, mimeType: 'video/mp4' })).status).toBe(400);
      expect((await init(alice, { name: 'setup.exe', size: 100, mimeType: 'application/x-msdownload' })).status).toBe(415);
      expect((await init(alice, { name: 'clip.mp4.exe', size: 100, mimeType: 'video/mp4' })).status).toBe(415);
      expect((await init(alice, { name: 'clip.mov', size: 100, mimeType: 'video/mp4' })).status).toBe(415);
      // 전체 검사 상한(≈10KB)을 넘는 텍스트·구형 오피스 문서는 거부, 동영상·PDF 는 허용
      const big = 50 * 1024;
      const r = await init(alice, { name: 'log.txt', size: big, mimeType: 'text/plain' });
      expect(r.status).toBe(413);
      expect(r.body.message).toContain('MB 까지만');
      expect((await init(alice, { name: 'old.doc', size: big, mimeType: 'application/msword' })).status).toBe(413);
      expect((await init(alice, { name: 'movie.mp4', size: big, mimeType: 'video/mp4' })).status).toBe(201);
      expect((await init(alice, { name: 'manual.pdf', size: big, mimeType: 'application/pdf' })).status).toBe(201);
    });

    it('returns a local direct-upload target and a pending session', async () => {
      const r = await init(alice, { name: '회의 녹음.m4a', size: 1234, mimeType: 'audio/mp4', targetType: 'PAGE', targetId: pageId });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ method: 'local', name: '회의 녹음.m4a', putUrl: `/api/v1/files/uploads/${r.body.uploadId}/content` });
      const row = await prisma.fileUpload.findUniqueOrThrow({ where: { id: r.body.uploadId } });
      expect(row).toMatchObject({ status: 'PENDING', declaredSize: 1234, targetType: 'PAGE', targetId: pageId });
      expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3600_000);
      // 다른 사람은 업로드 세션을 완료·업로드할 수 없다
      expect((await complete(bob, r.body.uploadId)).status).toBe(404);
      expect((await put(bob, r.body.uploadId, Buffer.alloc(10))).status).toBe(404);
    });
  });

  describe('complete verification', () => {
    it('registers a verified file (visible only after complete)', async () => {
      const buf = mp4(4000);
      const i = await init(alice, { name: '현장 영상.mp4', size: buf.length, mimeType: 'video/mp4', targetType: 'PAGE', targetId: pageId });
      expect((await put(alice, i.body.uploadId, buf)).status).toBe(200);
      expect(await prisma.file.count({ where: { originalName: '현장 영상.mp4' } })).toBe(0);
      const c = await complete(alice, i.body.uploadId);
      expect(c.status).toBe(201);
      expect(c.body).toMatchObject({ originalName: '현장 영상.mp4', detectedMime: 'video/mp4', size: 4000, scanStatus: 'SKIPPED', downloadable: true });
      // 재호출은 같은 파일 (멱등)
      expect((await complete(alice, i.body.uploadId)).body.id).toBe(c.body.id);
      expect((await prisma.fileUpload.findUniqueOrThrow({ where: { id: i.body.uploadId } })).status).toBe('COMPLETED');
    });

    it('rejects a missing object but keeps the session for retry', async () => {
      const i = await init(alice, { name: 'later.png', size: PNG.length, mimeType: 'image/png', targetType: 'PAGE', targetId: pageId });
      const c = await complete(alice, i.body.uploadId);
      expect(c.status).toBe(400);
      expect(c.body.message).toContain('찾을 수 없습니다');
      expect((await prisma.fileUpload.findUniqueOrThrow({ where: { id: i.body.uploadId } })).status).toBe('PENDING');
      await put(alice, i.body.uploadId, PNG);
      expect((await complete(alice, i.body.uploadId)).status).toBe(201);
    });

    it('rejects a signature mismatch and deletes the object', async () => {
      const { init: i, done } = await directUpload(alice, JPEG, 'photo.png', 'image/png');
      expect(done.status).toBe(400);
      expect(done.body.message).toContain('일치하지 않습니다');
      const row = await prisma.fileUpload.findUniqueOrThrow({ where: { id: i.body.uploadId } });
      expect(row.status).toBe('FAILED');
      expect(existsSync(storagePath(row.storageKey))).toBe(false);
      // 실패한 세션은 다시 완료할 수 없다
      expect((await complete(alice, i.body.uploadId)).status).toBe(400);
    });

    it('rejects oversize bodies and declared-size mismatches', async () => {
      const i = await init(alice, { name: 'a.png', size: 10, mimeType: 'image/png', targetType: 'PAGE', targetId: pageId });
      expect((await put(alice, i.body.uploadId, Buffer.concat([PNG, Buffer.alloc(100)]))).status).toBe(413);
      const { done } = await directUpload(alice, PNG, 'b.png', 'image/png', pageId, PNG.length + 5);
      expect(done.status).toBe(400);
      expect(done.body.message).toContain('선언한 크기');
    });

    it('applies content-risk checks (small: full buffer, large PDF: streamed, large ZIP: tail)', async () => {
      const small = await directUpload(alice, Buffer.from('%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (x) >> >>', 'latin1'), 'a.pdf', 'application/pdf');
      expect(small.done.status).toBe(415);
      // 큰 PDF: 상한(≈10KB)을 넘고 자바스크립트가 뒤쪽에 숨어 있음
      const bigPdf = Buffer.concat([PDF, Buffer.alloc(40 * 1024, 0x20), Buffer.from('<< /S /JavaScript /JS (app.alert(1)) >>', 'latin1')]);
      const big = await directUpload(alice, bigPdf, 'big.pdf', 'application/pdf');
      expect(big.done.status).toBe(415);
      expect(big.done.body.message).toContain('자바스크립트');
      // 큰 ZIP: 중앙 디렉터리(끝부분)에 실행 파일
      const name = 'tools/setup.exe';
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(name.length, 26);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(name.length, 28);
      const zip = Buffer.concat([local, Buffer.from(name), Buffer.alloc(30 * 1024, 0x41), central, Buffer.from(name), Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
      const z = await directUpload(alice, zip, 'bundle.zip', 'application/zip');
      expect(z.done.status).toBe(415);
      expect(z.done.body.message).toContain('실행 파일');
      expect(await prisma.auditLog.count({ where: { action: 'file.blocked_content' } })).toBeGreaterThanOrEqual(3);
      // 깨끗한 큰 PDF 는 통과
      expect((await directUpload(alice, Buffer.concat([PDF, Buffer.alloc(40 * 1024, 0x20)]), '설명서.pdf', 'application/pdf')).done.status).toBe(201);
    });

    it('applies the malware policy (EICAR always, streaming clamd for large files)', async () => {
      const e = await directUpload(alice, Buffer.from(EICAR_TEST_SIGNATURE), 'eicar.txt', 'text/plain');
      expect(e.done.status).toBe(422);
      const clamd = await startFakeClamd();
      try {
        setEnv({ MALWARE_SCAN_MODE: 'clamav', CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(clamd.port), CLAMAV_TIMEOUT_MS: '3000' });
        const clean = await directUpload(alice, mp4(30 * 1024), 'clean.mp4', 'video/mp4');
        expect(clean.done.status).toBe(201);
        expect(clean.done.body.scanStatus).toBe('CLEAN');
        const bad = await directUpload(alice, mp4(30 * 1024, MARKER), 'bad.mp4', 'video/mp4');
        expect(bad.done.status).toBe(422);
        const row = await prisma.fileUpload.findUniqueOrThrow({ where: { id: bad.init.body.uploadId } });
        expect(row.status).toBe('FAILED');
        expect(existsSync(storagePath(row.storageKey))).toBe(false);
        // 엔진 장애 + required → 거부(503)
        setEnv({ MALWARE_SCAN_MODE: 'required', CLAMAV_PORT: '1' });
        expect((await directUpload(alice, mp4(30 * 1024), 'down.mp4', 'video/mp4')).done.status).toBe(503);
      } finally {
        clamd.server.close();
        setEnv({ MALWARE_SCAN_MODE: 'off' });
      }
    });
  });

  describe('downloads', () => {
    let fileId: string;
    let privateFileId: string;
    beforeAll(async () => {
      fileId = (await directUpload(alice, Buffer.concat([PDF, Buffer.alloc(2000, 0x20)]), '2026 회의록 (최종).pdf', 'application/pdf', childId)).done.body.id;
      privateFileId = (await directUpload(alice, PNG, '비밀.png', 'image/png', privateId)).done.body.id;
    });

    it('serves attachment downloads with a UTF-8 filename and counts them', async () => {
      const r = await bob.get(`/files/${fileId}/download?disposition=attachment`);
      expect(r.status).toBe(200);
      expect(r.headers['content-disposition']).toBe(
        `attachment; filename="2026 ___ (__).pdf"; filename*=UTF-8''2026%20%ED%9A%8C%EC%9D%98%EB%A1%9D%20%28%EC%B5%9C%EC%A2%85%29.pdf`,
      );
      expect(r.headers['content-type']).toBe('application/pdf');
      // sandbox CSP 가 있으면 Chrome 이 파일 이름을 무시한다
      expect(r.headers['content-security-policy']).not.toContain('sandbox');
      const row = await prisma.file.findUniqueOrThrow({ where: { id: fileId } });
      expect(row.downloadCount).toBe(1);
      expect(row.lastDownloadedAt).not.toBeNull();
      // 보기(inline)는 세지 않고, PDF 는 같은 출처 iframe 에서 열 수 있다
      const v = await bob.get(`/files/${fileId}/download?disposition=inline`);
      expect(v.headers['content-disposition']).toMatch(/^inline;/);
      expect(v.headers['content-security-policy']).toBe("frame-ancestors 'self'");
      expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).downloadCount).toBe(1);
      // /url 은 집계 후 nocount 주소를 준다 (local)
      const u = await bob.get(`/files/${fileId}/url?disposition=attachment`);
      expect(u.body.url).toBe(`/api/v1/files/${fileId}/download?disposition=attachment&nocount=1`);
      const n = await bob.get(u.body.url.replace('/api/v1', ''));
      expect(n.status).toBe(200);
      expect(n.headers['content-disposition']).toMatch(/^attachment;/);
      expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).downloadCount).toBe(2);
    });

    it('supports Range requests (video seeking)', async () => {
      const r = await bob.get(`/files/${fileId}/download`).set('Range', 'bytes=0-7');
      expect(r.status).toBe(206);
      expect(r.headers['content-range']).toMatch(/^bytes 0-7\/\d+$/);
      expect(r.headers['content-length']).toBe('8');
      expect(Buffer.from(r.body).subarray(0, 5).toString()).toBe('%PDF-');
      expect((await bob.get(`/files/${fileId}/download`).set('Range', 'bytes=999999-')).status).toBe(416);
    });

    it('checks permission per file target', async () => {
      expect((await bob.get(`/files/${privateFileId}/download`)).status).toBe(404);
      expect((await bob.get(`/files/${privateFileId}/url`)).status).toBe(404);
      expect((await alice.get(`/files/${privateFileId}/download`)).status).toBe(200);
    });
  });

  describe('library, batch status, delete', () => {
    it('lists files of a page tree with filters', async () => {
      const r = await bob.get(`/files/library?pageId=${pageId}&pageSize=100`);
      expect(r.status).toBe(200);
      const names = r.body.items.map((f: { originalName: string }) => f.originalName);
      expect(names).toEqual(expect.arrayContaining(['현장 영상.mp4', '2026 회의록 (최종).pdf']));
      expect(names).not.toContain('비밀.png');
      expect(r.body.totalSize).toBeGreaterThan(0);
      const pdfRow = r.body.items.find((f: { originalName: string }) => f.originalName === '2026 회의록 (최종).pdf');
      expect(pdfRow).toMatchObject({ category: 'pdf', page: { id: childId, title: '하위 자료' }, canDelete: true, downloadCount: 2 });
      const v = await bob.get(`/files/library?pageId=${pageId}&type=video`);
      expect(v.body.items.every((f: { category: string }) => f.category === 'video')).toBe(true);
      expect((await bob.get(`/files/library?q=회의록`)).body.items).toHaveLength(1);
      // 열람 불가 문서는 빈 목록
      expect((await bob.get(`/files/library?pageId=${privateId}`)).body.items).toHaveLength(0);
      expect((await alice.get(`/files/library?pageId=${privateId}`)).body.items).toHaveLength(1);
    });

    it('reports per-file status for editor blocks and shows deleted files', async () => {
      const lib = (await alice.get(`/files/library?pageId=${pageId}&type=video`)).body.items;
      const vid = lib.find((f: { originalName: string }) => f.originalName === '현장 영상.mp4').id as string;
      const priv = (await prisma.file.findFirstOrThrow({ where: { originalName: '비밀.png' } })).id;
      const missing = '00000000-0000-4000-8000-000000000000';
      const b1 = await bob.get(`/files/batch?ids=${vid},${priv},${missing}`);
      expect(b1.body[vid]).toMatchObject({ status: 'ok', mime: 'video/mp4' });
      expect(b1.body[priv]).toEqual({ status: 'missing' });
      expect(b1.body[missing]).toEqual({ status: 'missing' });
      expect((await bob.get('/files/batch?ids=nope')).status).toBe(400);
      // 페이지 편집 권한이 있는 사람은 다른 사람 파일도 삭제 가능 → 오브젝트 삭제 + 블록은 "삭제된 파일"
      const key = (await prisma.file.findUniqueOrThrow({ where: { id: vid } })).storageKey;
      expect((await bob.del(`/files/${vid}`)).status).toBe(200);
      expect(existsSync(storagePath(key))).toBe(false);
      expect((await alice.get(`/files/batch?ids=${vid}`)).body[vid]).toMatchObject({ status: 'deleted', name: '현장 영상.mp4' });
      expect((await guest.del(`/files/${priv}`)).status).toBe(403);
    });
  });

  describe('cleanup cron', () => {
    afterAll(() => setEnv({ CRON_SECRET: undefined }));
    const cron = (secret?: string) => {
      const req = owner.agent.get('/api/v1/files/cron');
      return secret ? req.set('Authorization', `Bearer ${secret}`) : req;
    };

    it('404 without CRON_SECRET, 401 with a wrong one', async () => {
      setEnv({ CRON_SECRET: undefined });
      expect((await cron()).status).toBe(404);
      setEnv({ CRON_SECRET: 'files-secret' });
      expect((await cron('nope')).status).toBe(401);
    });

    it('removes objects of expired, never-completed uploads', async () => {
      setEnv({ CRON_SECRET: 'files-secret' });
      const i = await init(alice, { name: 'abandoned.mp4', size: 4000, mimeType: 'video/mp4', targetType: 'PAGE', targetId: pageId });
      await put(alice, i.body.uploadId, mp4(4000));
      const fresh = await init(alice, { name: 'fresh.mp4', size: 4000, mimeType: 'video/mp4', targetType: 'PAGE', targetId: pageId });
      await put(alice, fresh.body.uploadId, mp4(4000));
      const row = await prisma.fileUpload.update({ where: { id: i.body.uploadId }, data: { expiresAt: new Date(Date.now() - 3 * 3600_000) } });
      expect(existsSync(storagePath(row.storageKey))).toBe(true);
      const r = await cron('files-secret');
      expect(r.status).toBe(200);
      expect(r.body.expired).toBeGreaterThanOrEqual(1);
      expect(existsSync(storagePath(row.storageKey))).toBe(false);
      expect((await prisma.fileUpload.findUniqueOrThrow({ where: { id: i.body.uploadId } })).status).toBe('EXPIRED');
      // 아직 유효한 세션은 건드리지 않는다
      const f = await prisma.fileUpload.findUniqueOrThrow({ where: { id: fresh.body.uploadId } });
      expect(f.status).toBe('PENDING');
      expect(existsSync(storagePath(f.storageKey))).toBe(true);
      expect((await complete(alice, i.body.uploadId)).status).toBe(400);
      // 30일 지난 세션 기록 삭제
      await prisma.fileUpload.update({ where: { id: i.body.uploadId }, data: { updatedAt: new Date(Date.now() - 31 * 86_400_000) } });
      const again = await app.get(LargeUploadService).cleanup();
      expect(again.purged).toBeGreaterThanOrEqual(1);
      expect(await prisma.fileUpload.findUnique({ where: { id: i.body.uploadId } })).toBeNull();
    });
  });
});
