import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, PayloadTooLargeException, ServiceUnavailableException,
  UnprocessableEntityException, UnsupportedMediaTypeException,
} from '@nestjs/common';
import { FileUpload, FileScanStatus, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { contentRisk, detectFileType, type DetectedType } from '../../common/storage/file-signature';
import { UploadTooLargeError } from '../../common/storage/local.driver';
import { containsEicar, MalwareScanner } from '../../common/storage/malware-scanner';
import { StorageService } from '../../common/storage/storage.service';
import { loadConfig } from '../../config/configuration';
import { EntityAccessService } from '../access/entity-access.service';
import {
  canonicalDetectedMime, detectedMatchesDeclared, fileCategory, hasControlChars, hasDangerousExtension, isAllowed, sanitizeFileName,
} from './file-policy';
import { InitUploadDto } from './files.dto';
import { FilesService, presentFile, UPLOAD_NEED } from './files.service';

const MB = 1024 * 1024;
/** 업로드 세션 수명 (Supabase 서명 업로드 토큰 유효 시간과 같다) */
export const UPLOAD_SESSION_MS = 2 * 60 * 60 * 1000;
/** 만료 후 정리까지의 여유 (진행 중인 TUS 마지막 청크 보호) */
export const CLEANUP_GRACE_MS = 60 * 60 * 1000;
/** 큰 파일 판별에 읽는 앞부분 크기 */
const HEAD_BYTES = 256 * 1024;
/** 큰 ZIP 계열 파일의 중앙 디렉터리 확인용 뒷부분 크기 */
const TAIL_BYTES = 4 * MB;

export function largeLimits() {
  const s = loadConfig().storage;
  return { maxBytes: Math.floor(s.maxLargeUploadMb * MB), inspectBytes: Math.floor(s.largeInspectMb * MB), maxMb: s.maxLargeUploadMb, inspectMb: s.largeInspectMb };
}

/** 전체 검사 상한을 넘어도 허용하는 분류 (앞부분 서명 + 형식별 구조 검사로 충분한 형식) */
const LARGE_OK = new Set(['image', 'video', 'audio', 'pdf', 'archive']);
const OOXML = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.hancom.hwpx',
]);
function largeAllowed(mime: string): boolean {
  return LARGE_OK.has(fileCategory(mime)) || OOXML.has(mime);
}

/** 거부 사유 (오브젝트 삭제 + 업로드 실패 기록 후 그대로 던짐) */
class Rejection extends Error {
  constructor(readonly http: Error, readonly audit?: { action: string; metadata: Record<string, unknown> }) {
    super(http.message);
  }
}

/** PDF 위험 구조를 스트림으로 검사 (창 겹침 512바이트) */
export async function pdfRiskFromStream(stream: AsyncIterable<Buffer | Uint8Array>, detected: DetectedType): Promise<string | null> {
  let carry = Buffer.alloc(0);
  for await (const raw of stream) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const win = Buffer.concat([carry, chunk]);
    const r = contentRisk(win, detected);
    if (r) {
      (stream as Readable).destroy?.();
      return r;
    }
    carry = win.subarray(Math.max(0, win.length - 512));
  }
  return null;
}

/**
 * 대용량 직접 업로드 (13단계).
 * 1) init: 권한·선언 크기·형식 확인 → 업로드 세션 + 스토리지 서명 업로드 대상 발급
 * 2) 브라우저가 스토리지로 직접 업로드 (Supabase TUS / S3 PUT / local 은 API PUT)
 * 3) complete: 오브젝트 존재·실제 크기 → 내용 서명(매직 바이트) → 형식별 위험 구조 → 악성코드 정책 → File 생성 (그 전에는 어디에도 보이지 않음)
 */
@Injectable()
export class LargeUploadService {
  private readonly logger = new Logger(LargeUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly entityAccess: EntityAccessService,
    private readonly audit: AuditService,
    private readonly scanner: MalwareScanner,
    private readonly files: FilesService,
  ) {}

  async init(auth: AuthContext, dto: InitUploadDto) {
    if (auth.roleKey === 'GUEST' || !auth.permissions.has('files.write')) throw new ForbiddenException('파일을 업로드할 권한이 없습니다.');
    const { maxBytes, inspectBytes, maxMb, inspectMb } = largeLimits();
    if (!Number.isInteger(dto.size) || dto.size <= 0) throw new BadRequestException('빈 파일은 업로드할 수 없습니다.');
    if (dto.size > maxBytes) throw new PayloadTooLargeException(`파일 크기가 허용 한도(${maxMb}MB)를 초과했습니다.`);
    if (hasControlChars(dto.name)) throw new BadRequestException('파일 이름에 허용되지 않는 문자(제어문자)가 포함되어 있습니다.');
    const originalName = sanitizeFileName(dto.name);
    if (hasDangerousExtension(originalName)) throw new UnsupportedMediaTypeException('실행 파일·스크립트·웹 문서(HTML/SVG 등) 형식은 업로드할 수 없습니다.');
    const mimeType = dto.mimeType.toLowerCase().split(';')[0].trim();
    if (!isAllowed(mimeType, originalName)) {
      throw new UnsupportedMediaTypeException('허용되지 않는 파일 형식입니다. (이미지, 동영상, 오디오, PDF, 오피스 문서, 텍스트, CSV, ZIP 만 가능)');
    }
    if (dto.size > inspectBytes && !largeAllowed(mimeType)) {
      throw new PayloadTooLargeException(`이 형식은 ${inspectMb}MB 까지만 올릴 수 있습니다. (동영상·오디오·이미지·PDF·ZIP·최신 오피스 문서는 ${maxMb}MB 까지)`);
    }
    if (dto.targetType && dto.targetId) {
      const need = UPLOAD_NEED[dto.targetType] ?? 'view';
      if (!(await this.entityAccess.can(auth, dto.targetType, dto.targetId, need))) throw new ForbiddenException('해당 대상에 파일을 첨부할 권한이 없습니다.');
    }

    const id = randomUUID();
    const key = this.storage.generateKey(auth.organizationId);
    const target = await this.storage.createUploadTarget(key, { contentType: mimeType, size: dto.size, uploadId: id }).catch((e: Error) => {
      this.logger.error(`업로드 대상 발급 실패: ${e.message}`);
      throw new BadRequestException('업로드를 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    });
    const expiresAt = new Date(Date.now() + UPLOAD_SESSION_MS);
    await this.prisma.fileUpload.create({
      data: {
        id, organizationId: auth.organizationId, storageKey: key, originalName, mimeType, declaredSize: dto.size,
        targetType: dto.targetType ?? null, targetId: dto.targetId ?? null, uploadedById: auth.userId, method: target.method, expiresAt,
      },
    });
    return { uploadId: id, name: originalName, mimeType, size: dto.size, expiresAt, ...target };
  }

  private async requireOwnPending(auth: AuthContext, id: string): Promise<FileUpload> {
    const u = await this.prisma.fileUpload.findFirst({ where: { id, organizationId: auth.organizationId, uploadedById: auth.userId } });
    if (!u) throw new NotFoundException('업로드를 찾을 수 없습니다.');
    return u;
  }

  /** local 드라이버 전용: 본문을 그대로 받아 디스크에 쓴다 (선언 크기 초과 시 중단) */
  async receiveLocal(auth: AuthContext, id: string, body: Readable) {
    const local = this.storage.local;
    if (!local) throw new NotFoundException();
    const u = await this.requireOwnPending(auth, id);
    if (u.status !== 'PENDING' || u.method !== 'local') throw new BadRequestException('이미 끝났거나 직접 업로드할 수 없는 업로드입니다.');
    if (u.expiresAt < new Date()) throw new BadRequestException('업로드 시간이 만료되었습니다. 다시 시도해 주세요.');
    try {
      const n = await local.writeStream(u.storageKey, body, u.declaredSize);
      return { received: n };
    } catch (e) {
      if (e instanceof UploadTooLargeError) throw new PayloadTooLargeException('선언한 크기보다 큰 파일입니다.');
      throw e;
    }
  }

  /** 업로드 취소 (사용자가 취소 버튼) — 오브젝트 정리 */
  async abort(auth: AuthContext, id: string) {
    const u = await this.requireOwnPending(auth, id);
    if (u.status !== 'PENDING') return { ok: true };
    await this.storage.delete(u.storageKey).catch(() => undefined);
    await this.prisma.fileUpload.update({ where: { id }, data: { status: 'FAILED', error: '사용자 취소' } });
    return { ok: true };
  }

  async complete(auth: AuthContext, id: string) {
    const u = await this.requireOwnPending(auth, id);
    if (u.status === 'COMPLETED' && u.fileId) {
      const f = await this.prisma.file.findFirst({ where: { id: u.fileId, deletedAt: null } });
      if (f) return presentFile(f);
    }
    if (u.status !== 'PENDING') throw new BadRequestException('이미 실패했거나 만료된 업로드입니다. 다시 올려 주세요.');
    if (u.expiresAt.getTime() + CLEANUP_GRACE_MS < Date.now()) throw new BadRequestException('업로드 시간이 만료되었습니다. 다시 시도해 주세요.');

    const stat = await this.storage.stat(u.storageKey).catch((e: Error) => {
      this.logger.error(`스토리지 조회 실패 ${u.id}: ${e.message}`);
      throw new BadRequestException('업로드된 파일을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    });
    // 아직 올라오지 않음 — 세션은 유지(클라이언트가 재시도 가능)
    if (!stat) throw new BadRequestException('업로드된 파일을 찾을 수 없습니다. 업로드를 다시 시도해 주세요.');

    try {
      const checked = await this.verify(auth, u, stat.size);
      const row = await this.prisma.$transaction(async (tx) => {
        const file = await tx.file.create({
          data: {
            organizationId: u.organizationId, storageKey: u.storageKey, originalName: u.originalName, mimeType: u.mimeType,
            detectedMime: checked.detectedMime, size: stat.size, checksum: checked.checksum, scanStatus: checked.scan.status,
            scanEngine: checked.scan.engine, scannedAt: checked.scan.scannedAt, targetType: u.targetType, targetId: u.targetId, uploadedById: u.uploadedById,
          },
        });
        await tx.fileUpload.update({ where: { id: u.id }, data: { status: 'COMPLETED', fileId: file.id, completedAt: new Date() } });
        return file;
      });
      if (checked.scan.status === 'ERROR') {
        await this.audit.forUser(auth, 'file.scan_failed', { entityType: 'file', entityId: row.id, metadata: { name: u.originalName, error: checked.scan.error } });
      }
      return presentFile(row);
    } catch (e) {
      // 동시 완료 요청: 이미 다른 요청이 File 을 만들었으면 그 결과를 돌려준다
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const f = await this.prisma.file.findFirst({ where: { storageKey: u.storageKey } });
        if (f) return presentFile(f);
      }
      if (e instanceof Rejection) {
        await this.storage.delete(u.storageKey).catch((err: Error) => this.logger.warn(`거부된 오브젝트 삭제 실패 ${u.id}: ${err.message}`));
        await this.prisma.fileUpload.update({ where: { id: u.id }, data: { status: 'FAILED', error: e.message.slice(0, 500) } });
        if (e.audit) await this.audit.forUser(auth, e.audit.action, { entityType: 'file', metadata: { name: u.originalName, size: stat.size, ...e.audit.metadata } });
        throw e.http;
      }
      throw e;
    }
  }

  /** 완료 검증. 실패는 Rejection 으로 던진다 */
  private async verify(auth: AuthContext, u: FileUpload, size: number) {
    const { maxBytes, inspectBytes, maxMb } = largeLimits();
    if (size === 0) throw new Rejection(new BadRequestException('빈 파일은 업로드할 수 없습니다.'));
    if (size > maxBytes) throw new Rejection(new PayloadTooLargeException(`파일 크기가 허용 한도(${maxMb}MB)를 초과했습니다.`));
    if (size !== u.declaredSize) throw new Rejection(new BadRequestException('업로드된 파일 크기가 선언한 크기와 다릅니다.'));

    const full = size <= inspectBytes;
    let buf: Buffer;
    try {
      buf = await this.storage.getRange(u.storageKey, 0, (full ? size : Math.min(size, HEAD_BYTES)) - 1);
    } catch (e) {
      this.logger.error(`스토리지 읽기 실패 ${u.id}: ${(e as Error).message}`);
      throw new BadRequestException('업로드된 파일을 읽을 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (full && buf.length !== size) throw new Rejection(new BadRequestException('업로드된 파일 크기가 선언한 크기와 다릅니다.'));

    const detected = detectFileType(buf);
    if (detected.dangerous) {
      throw new Rejection(new UnsupportedMediaTypeException(`실행 파일·스크립트·웹 문서 형식은 업로드할 수 없습니다. (감지된 형식: ${detected.label})`));
    }
    if (!detectedMatchesDeclared(u.mimeType, detected.mime)) {
      throw new Rejection(new BadRequestException(`파일 내용이 확장자/형식과 일치하지 않습니다. (감지된 형식: ${detected.label})`));
    }
    if (!full && !largeAllowed(detected.mime)) throw new Rejection(new PayloadTooLargeException('이 형식은 큰 파일로 올릴 수 없습니다.'));

    // 형식별 위험 구조
    let risk: string | null;
    if (full) risk = contentRisk(buf, detected);
    else if (detected.mime === 'application/pdf') risk = await pdfRiskFromStream(await this.storage.getStream(u.storageKey), detected);
    else if (fileCategory(detected.mime) === 'archive' || OOXML.has(detected.mime)) {
      const tail = await this.storage.getRange(u.storageKey, Math.max(0, size - TAIL_BYTES), size - 1);
      risk = contentRisk(Buffer.concat([buf, tail]), detected);
    } else risk = null;
    if (risk) {
      throw new Rejection(new UnsupportedMediaTypeException(`보안상 업로드할 수 없는 파일입니다: ${risk}. 매크로·첨부·스크립트를 뺀 뒤 다시 올려 주세요.`), {
        action: 'file.blocked_content', metadata: { reason: risk },
      });
    }
    const detectedMime = canonicalDetectedMime(detected.mime, u.mimeType, u.originalName);

    // 악성코드 정책 (FilesService.scanForUpload 와 동일 규칙)
    let scan: { status: FileScanStatus; engine: string | null; scannedAt: Date | null; error?: string };
    const checksum = full ? createHash('sha256').update(buf).digest('hex') : null;
    try {
      if (full) scan = await this.files.scanForUpload(auth, buf, { name: u.originalName, checksum: checksum!, size });
      else scan = await this.scanLarge(auth, u, buf, size);
    } catch (e) {
      // 감염(422)·엔진 필수 모드 장애(503): 오브젝트 정리 후 그대로 응답
      throw new Rejection(e as Error);
    }
    return { detectedMime, checksum, scan };
  }

  private async scanLarge(auth: AuthContext, u: FileUpload, head: Buffer, size: number) {
    const info = { name: u.originalName, size, storageKey: u.storageKey };
    if (containsEicar(head)) {
      await this.audit.forUser(auth, 'file.malware_detected', { entityType: 'file', metadata: { ...info, engine: 'builtin-eicar', signature: 'EICAR-Test-File' } });
      throw new UnprocessableEntityException('악성코드가 탐지되어 업로드할 수 없습니다.');
    }
    const mode = this.scanner.mode();
    if (mode === 'off') return { status: 'SKIPPED' as const, engine: null, scannedAt: null };
    const r = await this.scanner.scanStreamWithEngine(await this.storage.getStream(u.storageKey));
    if (r.status === 'INFECTED') {
      await this.audit.forUser(auth, 'file.malware_detected', { entityType: 'file', metadata: { ...info, engine: r.engine, signature: r.signature } });
      throw new UnprocessableEntityException('악성코드가 탐지되어 업로드할 수 없습니다.');
    }
    if (r.status === 'CLEAN') return { status: 'CLEAN' as const, engine: r.engine, scannedAt: new Date() };
    this.logger.error(`대용량 악성코드 검사 실패(mode=${mode}): ${r.error}`);
    if (mode === 'required') throw new ServiceUnavailableException('악성코드 검사 서비스를 사용할 수 없어 업로드할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    return { status: 'ERROR' as const, engine: r.engine, scannedAt: null, error: r.error };
  }

  /**
   * 정리 크론: 만료(+여유)된 미완료 업로드의 오브젝트 삭제, 30일 지난 세션 기록 삭제.
   * 한 번에 최대 500건.
   */
  async cleanup(now = new Date()) {
    const stale = await this.prisma.fileUpload.findMany({
      where: { status: 'PENDING', expiresAt: { lt: new Date(now.getTime() - CLEANUP_GRACE_MS) } },
      take: 500,
      orderBy: { expiresAt: 'asc' },
    });
    let removed = 0;
    let failed = 0;
    for (const u of stale) {
      try {
        // 같은 키로 File 이 만들어졌다면(완료 응답 유실) 오브젝트는 보존
        const file = await this.prisma.file.findUnique({ where: { storageKey: u.storageKey }, select: { id: true } });
        if (file) {
          await this.prisma.fileUpload.update({ where: { id: u.id }, data: { status: 'COMPLETED', fileId: file.id, completedAt: now } });
          continue;
        }
        await this.storage.delete(u.storageKey);
        await this.prisma.fileUpload.update({ where: { id: u.id }, data: { status: 'EXPIRED' } });
        removed += 1;
      } catch (e) {
        failed += 1;
        this.logger.warn(`미완료 업로드 정리 실패 ${u.id}: ${(e as Error).message}`);
      }
    }
    const purged = await this.prisma.fileUpload.deleteMany({
      where: { status: { in: ['COMPLETED', 'FAILED', 'EXPIRED'] }, updatedAt: { lt: new Date(now.getTime() - 30 * 24 * 3600 * 1000) } },
    });
    return { expired: removed, failed, purged: purged.count };
  }
}
