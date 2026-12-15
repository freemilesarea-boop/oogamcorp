import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { assertSafeKey, readAll, type ObjectStat, type StorageDriver, type UploadTarget } from './storage.types';

/** 직접 업로드 본문이 선언 크기를 넘을 때 */
export class UploadTooLargeError extends Error {}

/**
 * 로컬 디스크 드라이버 (개발/단일 서버용).
 * 키 형식 검증 + 루트 디렉터리 이탈 검사로 경로 조작(path traversal)을 이중으로 차단한다.
 * 서명 URL 이 없으므로 직접 업로드는 API 경로(PUT /files/uploads/:id/content)로, 다운로드는 API 스트리밍(Range 지원)으로 처리한다.
 */
export class LocalStorageDriver implements StorageDriver {
  readonly name = 'local' as const;
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
  }

  private pathFor(key: string): string {
    assertSafeKey(key);
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('스토리지 경로 이탈 차단');
    return full;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o750 });
    await writeFile(p, body, { mode: 0o640, flag: 'wx' });
  }

  /** 직접 업로드 수신: 스트림을 그대로 디스크에 쓰고 maxBytes 를 넘으면 중단·삭제 */
  async writeStream(key: string, source: Readable, maxBytes: number): Promise<number> {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o750 });
    let total = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        total += chunk.length;
        if (total > maxBytes) return cb(new UploadTooLargeError('선언한 크기를 초과했습니다.'));
        cb(null, chunk);
      },
    });
    try {
      // 재시도(같은 업로드 세션)는 덮어쓴다
      await pipeline(source, limiter, createWriteStream(p, { mode: 0o640, flags: 'w' }));
    } catch (e) {
      await rm(p, { force: true });
      throw e;
    }
    return total;
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const p = this.pathFor(key);
    await stat(p); // 존재 확인 (없으면 ENOENT)
    return createReadStream(p, range ? { start: range.start, end: range.end } : undefined);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async stat(key: string): Promise<ObjectStat | null> {
    try {
      const s = await stat(this.pathFor(key));
      return s.isFile() ? { size: s.size } : null;
    } catch {
      return null;
    }
  }

  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    return readAll(await this.getStream(key, { start, end }));
  }

  async createUploadTarget(_key: string, opts: { uploadId: string }): Promise<UploadTarget> {
    return { method: 'local', putUrl: `/api/v1/files/uploads/${opts.uploadId}/content` };
  }

  async signedDownloadUrl(): Promise<string | null> {
    return null;
  }

  publicOrigin(): string | null {
    return null;
  }
}
