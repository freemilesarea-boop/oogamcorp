import type { Readable } from 'node:stream';

/** 오브젝트 메타데이터 (존재 확인·실제 크기 검증용) */
export interface ObjectStat {
  size: number;
  contentType?: string | null;
}

/**
 * 브라우저 직접 업로드 대상 (서버가 권한·크기·형식을 확인한 뒤 짧은 시간 동안만 유효하게 발급).
 * - supabase-tus: Supabase Storage TUS 재개 가능 업로드 (`/storage/v1/upload/resumable/sign` + `x-signature`)
 *   실패 시 같은 토큰으로 `putUrl` 에 단일 PUT 업로드도 가능
 * - s3-put: S3 사전 서명 PUT (단일 요청, 최대 5GB)
 * - local: API 로 직접 PUT (개발·테스트용)
 */
export interface UploadTarget {
  method: 'supabase-tus' | 's3-put' | 'local';
  /** 단일 PUT 업로드 URL (local 은 API 경로) */
  putUrl: string;
  /** PUT 요청에 함께 보낼 헤더 */
  putHeaders?: Record<string, string>;
  /** TUS 엔드포인트와 인증 헤더 (supabase-tus) */
  tus?: { endpoint: string; headers: Record<string, string>; chunkSize: number; metadata: Record<string, string> };
}

export interface SignedUrlOptions {
  expiresInSec: number;
  /** attachment 면 Content-Disposition: attachment; filename*=UTF-8''… 로 내려받기 */
  download?: { fileName: string } | null;
}

/** 오브젝트 스토리지 드라이버 공통 인터페이스 (local / s3 / supabase) */
export interface StorageDriver {
  readonly name: 'local' | 's3' | 'supabase';
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** range 는 포함 구간 [start, end] */
  getStream(key: string, range?: { start: number; end: number }): Promise<Readable>;
  delete(key: string): Promise<void>;
  /** 오브젝트가 없으면 null */
  stat(key: string): Promise<ObjectStat | null>;
  /** 바이트 구간 읽기 (포함 구간 [start, end]) */
  getRange(key: string, start: number, end: number): Promise<Buffer>;
  /** 브라우저 직접 업로드 대상 발급 (local 은 API 경로 사용) */
  createUploadTarget(key: string, opts: { contentType: string; size: number; uploadId: string }): Promise<UploadTarget>;
  /** 짧은 수명의 서명된 다운로드 URL. 지원하지 않으면(local) null → API 가 직접 스트리밍 */
  signedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string | null>;
  /** 브라우저가 직접 접근하는 스토리지 출처 (CSP connect-src/media-src/frame-src 용). local 은 null */
  publicOrigin(): string | null;
}

/** 스토리지 키 형식: <orgId>/<yyyy>/<mm>/<uuid> — 사용자 입력(파일명)은 키에 절대 포함하지 않는다 */
export const STORAGE_KEY_RE = /^[0-9a-f-]{36}\/\d{4}\/\d{2}\/[0-9a-f-]{36}$/;

export function assertSafeKey(key: string): void {
  if (!STORAGE_KEY_RE.test(key)) throw new Error('잘못된 스토리지 키');
}

/** 스트림을 끝까지 읽어 버퍼로 (최대 maxBytes — 넘으면 오류) */
export async function readAll(stream: Readable, maxBytes = Number.MAX_SAFE_INTEGER): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of stream) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
    total += b.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error('읽기 한도 초과');
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}
