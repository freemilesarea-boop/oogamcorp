import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import type { AppConfig } from '../../config/configuration';
import { contentDisposition } from './content-disposition';
import { presignUrl } from './sigv4';
import { assertSafeKey, readAll, type ObjectStat, type SignedUrlOptions, type StorageDriver, type UploadTarget } from './storage.types';

/**
 * S3 호환 오브젝트 스토리지 드라이버 (AWS S3, MinIO, R2, NCP 등).
 * 대용량 업로드는 사전 서명 PUT(단일 요청, 최대 5GB), 다운로드는 사전 서명 GET(Content-Disposition 지정)으로 처리한다.
 * 사전 서명에는 접근 키가 필요하다(S3_ACCESS_KEY/S3_SECRET_KEY). 버킷 CORS 에 웹 출처의 PUT/GET 을 허용해야 한다.
 */
export class S3StorageDriver implements StorageDriver {
  readonly name = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly cfg: AppConfig['storage'];

  constructor(cfg: AppConfig['storage']) {
    this.cfg = cfg;
    this.bucket = cfg.s3Bucket;
    this.client = new S3Client({
      region: cfg.s3Region,
      endpoint: cfg.s3Endpoint,
      forcePathStyle: cfg.s3ForcePathStyle,
      credentials: cfg.s3AccessKey && cfg.s3SecretKey ? { accessKeyId: cfg.s3AccessKey, secretAccessKey: cfg.s3SecretKey } : undefined,
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256' }));
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    assertSafeKey(key);
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}) }));
    const body = out.Body;
    if (!body) throw new Error('빈 오브젝트');
    if (body instanceof Readable) return body;
    // 브라우저/웹 스트림 형태가 반환된 경우 변환
    const web = (body as { transformToWebStream?: () => ReadableStream }).transformToWebStream?.();
    if (web) return Readable.fromWeb(web as unknown as import('node:stream/web').ReadableStream);
    throw new Error('지원하지 않는 스트림 형식');
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async stat(key: string): Promise<ObjectStat | null> {
    assertSafeKey(key);
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: Number(out.ContentLength ?? 0), contentType: out.ContentType ?? null };
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (e as Error).name === 'NotFound' || (e as Error).name === 'NoSuchKey') return null;
      throw e;
    }
  }

  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    const buf = await readAll(await this.getStream(key, { start, end }), end - start + 1 + 1024);
    return buf.length > end - start + 1 ? buf.subarray(0, end - start + 1) : buf;
  }

  /** 오브젝트 URL (path-style 또는 virtual-hosted) */
  objectUrl(key: string): string {
    assertSafeKey(key);
    if (this.cfg.s3Endpoint) {
      const ep = this.cfg.s3Endpoint.replace(/\/+$/, '');
      if (this.cfg.s3ForcePathStyle) return `${ep}/${this.bucket}/${key}`;
      const u = new URL(ep);
      return `${u.protocol}//${this.bucket}.${u.host}/${key}`;
    }
    return `https://${this.bucket}.s3.${this.cfg.s3Region}.amazonaws.com/${key}`;
  }

  private presign(method: 'GET' | 'PUT', key: string, expiresInSec: number, query?: Record<string, string>): string {
    if (!this.cfg.s3AccessKey || !this.cfg.s3SecretKey) throw new Error('사전 서명 URL 에는 S3_ACCESS_KEY/S3_SECRET_KEY 가 필요합니다.');
    return presignUrl({ method, url: this.objectUrl(key), region: this.cfg.s3Region, accessKeyId: this.cfg.s3AccessKey, secretAccessKey: this.cfg.s3SecretKey, expiresInSec, query });
  }

  async createUploadTarget(key: string, opts: { contentType: string }): Promise<UploadTarget> {
    return { method: 's3-put', putUrl: this.presign('PUT', key, 2 * 3600), putHeaders: { 'Content-Type': opts.contentType } };
  }

  async signedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string | null> {
    return this.presign('GET', key, opts.expiresInSec, opts.download ? { 'response-content-disposition': contentDisposition('attachment', opts.download.fileName) } : undefined);
  }

  publicOrigin(): string | null {
    try {
      return new URL(this.objectUrl(`00000000-0000-0000-0000-000000000000/2000/01/00000000-0000-0000-0000-000000000000`)).origin;
    } catch {
      return null;
    }
  }
}
