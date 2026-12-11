import { Readable } from 'node:stream';
import type { AppConfig } from '../../config/configuration';
import { assertSafeKey, type StorageDriver } from './storage.types';

/**
 * Supabase Storage 비공개 버킷 드라이버 (Vercel 배포용).
 * - 서버의 secret key 로만 접근한다. 버킷은 비공개이고 anon/authenticated 정책이 없으므로 외부에서 직접 읽을 수 없다.
 * - 다운로드는 항상 API 가 권한을 재검사한 뒤 이 드라이버로 스트리밍한다(서명 URL 을 클라이언트에 주지 않음).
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

  async getStream(key: string): Promise<Readable> {
    const res = await fetch(this.url(key, true), { headers: this.headers() });
    if (!res.ok || !res.body) throw new Error(`스토리지 다운로드 실패 (${res.status})`);
    return Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);
  }

  async delete(key: string): Promise<void> {
    const res = await fetch(this.url(key), { method: 'DELETE', headers: this.headers() });
    if (!res.ok && res.status !== 404) throw new Error(`스토리지 삭제 실패 (${res.status})`);
  }
}
