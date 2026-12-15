import { parseRange } from '../../modules/files/files.controller';
import { canonicalDetectedMime, detectedMatchesDeclared, fileCategory, isAllowed } from '../../modules/files/file-policy';
import { extractText } from '../utils/tiptap';
import { DETECTED_MIME as M, detectFileType } from './file-signature';
import { S3StorageDriver } from './s3.driver';
import { presignUrl } from './sigv4';
import { SUPABASE_TUS_CHUNK, SupabaseStorageDriver } from './supabase.driver';

const KEY = '11111111-2222-3333-4444-555555555555/2026/12/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const b = (...parts: (number[] | string)[]) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));

describe('media signatures', () => {
  it.each([
    ['mp4 (isom)', b([0, 0, 0, 0x18], 'ftypisom'), M.mp4],
    ['mp4 (mp42)', b([0, 0, 0, 0x18], 'ftypmp42'), M.mp4],
    ['mov', b([0, 0, 0, 0x14], 'ftypqt  '), M.mov],
    ['m4a', b([0, 0, 0, 0x20], 'ftypM4A '), M.m4a],
    ['webm', b([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01], 'B\x82\x84webm'), M.webm],
    ['wav', b('RIFF\x24\x00\x00\x00WAVEfmt '), M.wav],
    ['ogg', b('OggS\x00\x02'), M.ogg],
    ['flac', b('fLaC\x00\x00'), M.flac],
    ['mp3 id3', b('ID3\x04\x00'), M.mp3],
    ['mp3 frame', b([0xff, 0xfb, 0x90, 0x64]), M.mp3],
  ])('%s', (_n, buf, mime) => {
    expect(detectFileType(buf).mime).toBe(mime);
    expect(detectFileType(buf).dangerous).toBe(false);
  });

  it('keeps AVIF and JPEG detection ahead of media', () => {
    expect(detectFileType(b([0, 0, 0, 0x20], 'ftypavif')).mime).toBe(M.avif);
    expect(detectFileType(b([0xff, 0xd8, 0xff, 0xe0])).mime).toBe(M.jpeg);
    // matroska(mkv) 는 허용하지 않음 → 알 수 없는 형식
    expect(detectFileType(b([0x1a, 0x45, 0xdf, 0xa3], 'B\x82\x88matroska')).mime).not.toBe(M.webm);
  });

  it('policy: declared/extension/detected compatibility', () => {
    expect(isAllowed('video/mp4', 'a.mp4')).toBe(true);
    expect(isAllowed('video/quicktime', 'a.mov')).toBe(true);
    expect(isAllowed('audio/mpeg', 'a.mp3')).toBe(true);
    expect(isAllowed('video/mp4', 'a.mov')).toBe(false);
    expect(detectedMatchesDeclared('video/quicktime', M.mp4)).toBe(true);
    expect(detectedMatchesDeclared('audio/x-m4a', M.mp4)).toBe(true);
    expect(detectedMatchesDeclared('video/mp4', M.webm)).toBe(false);
    expect(canonicalDetectedMime(M.mp4, 'audio/x-m4a', 'a.m4a')).toBe('audio/mp4');
    expect(fileCategory('video/webm')).toBe('video');
    expect(fileCategory('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('document');
    expect(fileCategory('application/zip')).toBe('archive');
  });
});

describe('parseRange', () => {
  it.each([
    [undefined, null],
    ['bytes=0-99', { start: 0, end: 99 }],
    ['bytes=100-', { start: 100, end: 999 }],
    ['bytes=-10', { start: 990, end: 999 }],
    ['bytes=900-5000', { start: 900, end: 999 }],
    ['bytes=1000-', 'invalid'],
    ['bytes=5-2', 'invalid'],
    ['items=0-1', null],
  ])('%s', (h, expected) => {
    expect(parseRange(h, 1000)).toEqual(expected);
  });
});

describe('SigV4 presign', () => {
  it('matches the AWS documentation example', () => {
    const url = presignUrl({
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      expiresInSec: 86400,
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(url).toContain('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });

  it('S3 driver signs PUT and GET with a Korean Content-Disposition', async () => {
    const d = new S3StorageDriver({
      driver: 's3', localDir: '', s3Region: 'ap-northeast-2', s3Bucket: 'oogam', s3AccessKey: 'AK', s3SecretKey: 'SK', s3ForcePathStyle: false,
      maxUploadMb: 25, maxLargeUploadMb: 500, largeInspectMb: 50, signedUrlTtlSec: 300, supabaseBucket: 'x',
    });
    const t = await d.createUploadTarget(KEY, { contentType: 'video/mp4' });
    expect(t.method).toBe('s3-put');
    expect(t.putUrl).toMatch(/^https:\/\/oogam\.s3\.ap-northeast-2\.amazonaws\.com\/11111111-.*X-Amz-Signature=[0-9a-f]{64}$/);
    const g = (await d.signedDownloadUrl(KEY, { expiresInSec: 300, download: { fileName: '보고서.pdf' } }))!;
    expect(new URL(g).searchParams.get('response-content-disposition')).toBe(`attachment; filename="___.pdf"; filename*=UTF-8''%EB%B3%B4%EA%B3%A0%EC%84%9C.pdf`);
    expect(d.publicOrigin()).toBe('https://oogam.s3.ap-northeast-2.amazonaws.com');
  });
});

describe('SupabaseStorageDriver (mocked fetch)', () => {
  const cfg = {
    driver: 'supabase' as const, localDir: '', s3Region: '', s3Bucket: '', s3ForcePathStyle: true, maxUploadMb: 25, maxLargeUploadMb: 500,
    largeInspectMb: 50, signedUrlTtlSec: 300, supabaseUrl: 'https://proj.supabase.co/', supabaseKey: 'sb_secret_test', supabaseBucket: 'oogam-files',
  };
  const realFetch = global.fetch;
  let calls: { url: string; init: RequestInit }[];
  const mock = (responder: (url: string, init: RequestInit) => Response) => {
    calls = [];
    global.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return responder(String(url), init ?? {});
    }) as typeof fetch;
  };
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('issues a signed TUS/PUT upload target', async () => {
    mock(() => new Response(JSON.stringify({ url: `/object/upload/sign/oogam-files/${KEY}?token=tok123`, token: 'tok123' }), { status: 200 }));
    const t = await new SupabaseStorageDriver(cfg).createUploadTarget(KEY, { contentType: 'video/mp4' });
    expect(calls[0].url).toBe(`https://proj.supabase.co/storage/v1/object/upload/sign/oogam-files/${KEY}`);
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe('sb_secret_test');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(t).toMatchObject({
      method: 'supabase-tus',
      putUrl: `https://proj.supabase.co/storage/v1/object/upload/sign/oogam-files/${KEY}?token=tok123`,
      tus: { endpoint: 'https://proj.supabase.co/storage/v1/upload/resumable/sign', headers: { 'x-signature': 'tok123' }, chunkSize: SUPABASE_TUS_CHUNK, metadata: { bucketName: 'oogam-files', objectName: KEY, contentType: 'video/mp4' } },
    });
  });

  it('signs download URLs with the download (filename) parameter', async () => {
    mock(() => new Response(JSON.stringify({ signedURL: `/object/sign/oogam-files/${KEY}?token=dl` }), { status: 200 }));
    const url = (await new SupabaseStorageDriver(cfg).signedDownloadUrl(KEY, { expiresInSec: 120, download: { fileName: '회의 녹화.mp4' } }))!;
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ expiresIn: 120 });
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`https://proj.supabase.co/storage/v1/object/sign/oogam-files/${KEY}`);
    expect(u.searchParams.get('token')).toBe('dl');
    expect(u.searchParams.get('download')).toBe('회의 녹화.mp4');
    const inline = (await new SupabaseStorageDriver(cfg).signedDownloadUrl(KEY, { expiresInSec: 120 }))!;
    expect(new URL(inline).searchParams.has('download')).toBe(false);
  });

  it('stat returns null for missing objects and size for existing ones; getRange sends Range', async () => {
    mock((url, init) => {
      if (init.method === 'HEAD') return url.includes('aaaaaaaa') ? new Response(null, { status: 200, headers: { 'content-length': '1234', 'content-type': 'video/mp4' } }) : new Response(null, { status: 400 });
      return new Response(Buffer.from('%PDF-1.7'), { status: 206 });
    });
    const d = new SupabaseStorageDriver(cfg);
    expect(await d.stat(KEY)).toEqual({ size: 1234, contentType: 'video/mp4' });
    expect(await d.stat(KEY.replace(/aaaaaaaa/, 'ffffffff'))).toBeNull();
    const head = await d.getRange(KEY, 0, 4);
    expect(head.toString()).toBe('%PDF-');
    expect((calls[2].init.headers as Record<string, string>).Range).toBe('bytes=0-4');
    expect(calls[2].url).toBe(`https://proj.supabase.co/storage/v1/object/authenticated/oogam-files/${KEY}`);
    expect(d.publicOrigin()).toBe('https://proj.supabase.co');
  });

  it('rejects unsafe keys', async () => {
    mock(() => new Response('{}'));
    await expect(new SupabaseStorageDriver(cfg).signedDownloadUrl('../etc/passwd', { expiresInSec: 1 })).rejects.toThrow('잘못된 스토리지 키');
  });
});

describe('extractText: media blocks are searchable by file name', () => {
  it('includes file names and captions', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '자료' }] },
        { type: 'pdfBlock', attrs: { fileId: 'x', name: '2026 사업계획서.pdf' } },
        { type: 'videoBlock', attrs: { fileId: 'y', name: '현장.mp4', caption: '1공장 라인' } },
        { type: 'imageGallery', attrs: { images: [{ fileId: 'a', name: '사진1.jpg' }, { fileId: 'b', name: '사진2.jpg' }] } },
        { type: 'fileAttachment', attrs: { href: '/api/v1/files/z/download', name: '견적서.xlsx' } },
      ],
    };
    const t = extractText(doc);
    for (const s of ['2026 사업계획서.pdf', '현장.mp4', '1공장 라인', '사진1.jpg', '사진2.jpg', '견적서.xlsx']) expect(t).toContain(s);
  });
});
