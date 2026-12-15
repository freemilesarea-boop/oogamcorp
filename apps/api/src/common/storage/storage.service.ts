import { Global, Injectable, Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { loadConfig } from '../../config/configuration';
import { LocalStorageDriver } from './local.driver';
import { S3StorageDriver } from './s3.driver';
import { SupabaseStorageDriver } from './supabase.driver';
import type { ObjectStat, SignedUrlOptions, StorageDriver, UploadTarget } from './storage.types';

export function createStorageDriver(cfg = loadConfig().storage): StorageDriver {
  if (cfg.driver === 's3') return new S3StorageDriver(cfg);
  if (cfg.driver === 'supabase') return new SupabaseStorageDriver(cfg);
  return new LocalStorageDriver(cfg.localDir);
}

/** 설정(STORAGE_DRIVER)에 따라 local / s3 / supabase 드라이버를 선택하는 스토리지 파사드 */
@Injectable()
export class StorageService {
  private readonly driver: StorageDriver = createStorageDriver();

  get driverName() {
    return this.driver.name;
  }

  /** 로컬 드라이버 (직접 업로드 API 수신용). 다른 드라이버면 null */
  get local(): LocalStorageDriver | null {
    return this.driver instanceof LocalStorageDriver ? this.driver : null;
  }

  /** 추측 불가능한 무작위 키 생성: org/yyyy/mm/uuid */
  generateKey(organizationId: string, now = new Date()): string {
    const yyyy = String(now.getUTCFullYear());
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    return `${organizationId}/${yyyy}/${mm}/${randomUUID()}`;
  }

  put(key: string, body: Buffer, contentType: string): Promise<void> {
    return this.driver.put(key, body, contentType);
  }

  getStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    return this.driver.getStream(key, range);
  }

  delete(key: string): Promise<void> {
    return this.driver.delete(key);
  }

  stat(key: string): Promise<ObjectStat | null> {
    return this.driver.stat(key);
  }

  getRange(key: string, start: number, end: number): Promise<Buffer> {
    return this.driver.getRange(key, start, end);
  }

  createUploadTarget(key: string, opts: { contentType: string; size: number; uploadId: string }): Promise<UploadTarget> {
    return this.driver.createUploadTarget(key, opts);
  }

  signedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string | null> {
    return this.driver.signedDownloadUrl(key, opts);
  }

  publicOrigin(): string | null {
    return this.driver.publicOrigin();
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
