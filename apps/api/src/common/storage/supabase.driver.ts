import { Readable } from 'node:stream';
import type { AppConfig } from '../../config/configuration';
import { assertSafeKey, readAll, type ObjectStat, type SignedUrlOptions, type StorageDriver, type UploadTarget } from './storage.types';

/** Supabase TUS 는 6MB 청크를 권장(마지막 청크 제외 고정 크기) */
export const SUPABASE_TUS_CHUNK = 6 * 1024 * 1024;

/**
 * Supabase Storage 비공개 버킷 드라이버 (Vercel 배포용).
 * - 서버의 secret key 로만 접근한다. 버킷은 비공개이고 anon/authenticated 정책이 없으므로 외부에서 직접 읽을 수 없다.
 * - 대용량 업로드: 서버가 권한 확인 후 객체 하나에만 유효한 서명 업로드 토큰을 발급 → 브라우저가 TUS(재개 가능)로 직접 업로드.
 * - 다운로드: API 가 권한을 재검사한 뒤 짧은 수명(기본 5분)의 서명 URL 로 리디렉션한다(Range 요청 지원 — 동영상 탐색).
 */
export class SupabaseStorageDriver implements StorageDriver {
  readonly name = 'supabase' as const;
  private readonly base: string;
  private readonly bucket: string;
  private readonly key: string;

  constructor(cfg: AppConfig['storage']) {
    if (!cfg.supabaseUrl || !cfg.supabaseKey) throw new Error('필수 환경변수 누락: SUPABASE_SERVICE_ROLE_KEY');
    this.base = cfg.supabaseUrl.replace(/\/+$/, '');
    this.bucket = encodeURIComponent(cfg.supabaseBucket);
    this.key = cfg.supabaseKey;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.key,
      // 새 형식 secret key(sb_secret_…)는 JWT 가 아니므로 apikey 헤더로만, 레거시 service_role(JWT)은 Bearer 도 함께
      ...(this.key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${this.key}` }),
      ...extra,
    };
  }

  private url(key: string, authenticated = false): string {
    assertSafeKey(key);
    return `${this.base}/storage/v1/object/${authenticated ? 'authenticated/' : ''}${this.bucket}/${key}`;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const res = await fetch(this.url(key), {
      method: 'POST',
      headers: this.headers({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store', 'x-upsert': 'false' }),
      body: new Uint8Array(body),
    });
    if (!res.ok) throw new Error(`스토리지 업로드 실패 (${res.status})`);
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const res = await fetch(this.url(key, true), { headers: this.headers(range ? { Range: `bytes=${range.start}-${range.end}` } : {}) });
    if (!res.ok || !res.body) throw new Error(`스토리지 다운로드 실패 (${res.status})`);
    return Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);
  }

  async delete(key: string): Promise<void> {
    const res = await fetch(this.url(key), { method: 'DELETE', headers: this.headers() });
    if (!res.ok && res.status !== 404 && res.status !== 400) throw new Error(`스토리지 삭제 실패 (${res.status})`);
  }

  async stat(key: string): Promise<ObjectStat | null> {
    const res = await fetch(this.url(key, true), { method: 'HEAD', headers: this.headers() });
    // 없는 오브젝트: 404 (일부 버전은 400)
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new Error(`스토리지 조회 실패 (${res.status})`);
    const len = Number(res.headers.get('content-length'));
    if (!Number.isFinite(len)) throw new Error('스토리지 조회 실패 (크기 없음)');
    return { size: len, contentType: res.headers.get('content-type') };
  }

  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    const buf = await readAll(await this.getStream(key, { start, end }), end - start + 1 + 1024);
    // 서버가 Range 를 무시하고 전체를 보낸 경우 대비
    return buf.length > end - start + 1 ? buf.subarray(0, end - start + 1) : buf;
  }

  async createUploadTarget(key: string, opts: { contentType: string }): Promise<UploadTarget> {
    assertSafeKey(key);
    const res = await fetch(`${this.base}/storage/v1/object/upload/sign/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', 'x-upsert': 'false' }),
      body: '{}',
    });
    if (!res.ok) throw new Error(`업로드 URL 발급 실패 (${res.status})`);
    const body = (await res.json()) as { url?: string; token?: string };
    const token = body.token ?? (body.url ? new URL(body.url, 'http://x').searchParams.get('token') : null);
    if (!token) throw new Error('업로드 URL 발급 실패 (토큰 없음)');
    return {
      method: 'supabase-tus',
      putUrl: `${this.base}/storage/v1/object/upload/sign/${this.bucket}/${key}?token=${encodeURIComponent(token)}`,
      putHeaders: { 'Content-Type': opts.contentType, 'x-upsert': 'false', 'Cache-Control': 'private, no-store' },
      tus: {
        endpoint: `${this.base}/storage/v1/upload/resumable/sign`,
        headers: { 'x-signature': token, 'x-upsert': 'false' },
        chunkSize: SUPABASE_TUS_CHUNK,
        metadata: { bucketName: decodeURIComponent(this.bucket), objectName: key, contentType: opts.contentType, cacheControl: '3600' },
      },
    };
  }

  async signedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string | null> {
    assertSafeKey(key);
    const res = await fetch(`${this.base}/storage/v1/object/sign/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn: Math.max(1, Math.floor(opts.expiresInSec)) }),
    });
    if (!res.ok) throw new Error(`다운로드 URL 발급 실패 (${res.status})`);
    const body = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const rel = body.signedURL ?? body.signedUrl;
    if (!rel) throw new Error('다운로드 URL 발급 실패');
    const url = new URL(rel.startsWith('http') ? rel : `${this.base}/storage/v1${rel.startsWith('/') ? '' : '/'}${rel}`);
    // download 파라미터: Content-Disposition: attachment; filename=…; filename*=UTF-8''… (한글 파일명)
    if (opts.download) url.searchParams.set('download', opts.download.fileName);
    return url.toString();
  }

  publicOrigin(): string | null {
    return new URL(this.base).origin;
  }
}
