import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException,
  PayloadTooLargeException, ServiceUnavailableException, UnprocessableEntityException, UnsupportedMediaTypeException,
} from '@nestjs/common';
import { EntityType, File as FileRow, FileScanStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { contentRisk, detectFileType } from '../../common/storage/file-signature';
import { readAll } from '../../common/storage/storage.types';
import { containsEicar, MalwareScanner, type ScanOutcome } from '../../common/storage/malware-scanner';
import { StorageService } from '../../common/storage/storage.service';
import { EntityAccessService, type Need } from '../access/entity-access.service';
import { loadConfig } from '../../config/configuration';
import {
  INLINE_TYPES, canonicalDetectedMime, detectedMatchesDeclared, hasControlChars, hasDangerousExtension, isAllowed, sanitizeFileName,
} from './file-policy';
import { FileQueryDto, UploadFileDto } from './files.dto';
import {
  Limiter, THUMB_MAX_INPUT_PIXELS, THUMB_MAX_SOURCE_BYTES, THUMB_SOURCE_TYPES, thumbKey, thumbKeys, type ThumbWidth,
} from './file-thumbnail';
import { maxUploadBytes, tooLargeMessage } from './upload.interceptor';

/** 대상 엔터티에 파일을 첨부할 때 필요한 접근 수준 */
export const UPLOAD_NEED: Partial<Record<EntityType, Need>> = {
  TRANSACTION: 'edit',
  CONTRACT: 'edit',
  ASSET: 'edit',
  WORK_REPORT: 'edit',
  MEETING_NOTE: 'edit',
  BUDGET: 'edit',
  CMS: 'edit',
  USER: 'edit',
  DEPARTMENT: 'edit',
  PAGE: 'comment',
  DATABASE: 'edit',
  DATABASE_ROW: 'edit',
};

/** 다운로드를 허용하지 않는 검사 상태 (검사 대기/엔진 오류/감염) */
export const BLOCKED_SCAN: FileScanStatus[] = ['PENDING', 'ERROR', 'INFECTED'];

export function presentFile(
  f: Pick<FileRow, 'id' | 'originalName' | 'mimeType' | 'size' | 'createdAt' | 'targetType' | 'targetId' | 'uploadedById'> &
    Partial<Pick<FileRow, 'detectedMime' | 'scanStatus' | 'downloadCount'>>,
) {
  return {
    id: f.id,
    originalName: f.originalName,
    mimeType: f.mimeType,
    detectedMime: f.detectedMime ?? null,
    size: f.size,
    scanStatus: f.scanStatus ?? 'SKIPPED',
    downloadable: !BLOCKED_SCAN.includes(f.scanStatus ?? 'SKIPPED'),
    createdAt: f.createdAt,
    targetType: f.targetType,
    targetId: f.targetId,
    uploadedById: f.uploadedById,
    downloadCount: f.downloadCount ?? 0,
    url: `/api/v1/files/${f.id}/download`,
  };
}

const thumbLimiter = new Limiter(2);
/** 같은 썸네일을 동시에 여러 번 만들지 않도록 (메신저에서 여러 명이 같은 사진을 열 때) */
const thumbInFlight = new Map<string, Promise<Buffer | null>>();

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly entityAccess: EntityAccessService,
    private readonly audit: AuditService,
    private readonly scanner: MalwareScanner,
  ) {}

  async upload(auth: AuthContext, file: Express.Multer.File | undefined, dto: UploadFileDto) {
    if (auth.roleKey === 'GUEST' || !auth.permissions.has('files.write')) throw new ForbiddenException('파일을 업로드할 권한이 없습니다.');
    if (!file) throw new BadRequestException('업로드할 파일이 없습니다.');
    const buf = file.buffer;
    if (!buf?.length || file.size === 0) throw new BadRequestException('빈 파일은 업로드할 수 없습니다.');
    if (buf.length > maxUploadBytes()) throw new PayloadTooLargeException(tooLargeMessage());

    // 파일명: 제어문자/양방향 조작 문자 포함 시 거부, 이후 정규화
    const rawName = file.originalname ?? 'file';
    if (hasControlChars(rawName)) throw new BadRequestException('파일 이름에 허용되지 않는 문자(제어문자)가 포함되어 있습니다.');
    const originalName = sanitizeFileName(rawName);
    if (hasDangerousExtension(originalName)) {
      throw new UnsupportedMediaTypeException('실행 파일·스크립트·웹 문서(HTML/SVG 등) 형식은 업로드할 수 없습니다.');
    }
    const mimeType = (file.mimetype ?? '').toLowerCase().split(';')[0].trim();
    if (!isAllowed(mimeType, originalName)) {
      throw new UnsupportedMediaTypeException('허용되지 않는 파일 형식입니다. (이미지, 동영상, 오디오, PDF, 오피스 문서, 텍스트, CSV, ZIP 만 가능)');
    }

    // 실제 내용(매직 바이트) 판별
    const detected = detectFileType(buf);
    if (detected.dangerous) {
      throw new UnsupportedMediaTypeException(`실행 파일·스크립트·웹 문서 형식은 업로드할 수 없습니다. (감지된 형식: ${detected.label})`);
    }
    if (!detectedMatchesDeclared(mimeType, detected.mime)) {
      throw new BadRequestException(`파일 내용이 확장자/형식과 일치하지 않습니다. (감지된 형식: ${detected.label})`);
    }
    const risk = contentRisk(buf, detected);
    if (risk) {
      await this.audit.forUser(auth, 'file.blocked_content', { entityType: 'file', metadata: { name: originalName, reason: risk, size: buf.length } });
      throw new UnsupportedMediaTypeException(`보안상 업로드할 수 없는 파일입니다: ${risk}. 매크로·첨부·스크립트를 뺀 뒤 다시 올려 주세요.`);
    }
    const detectedMime = canonicalDetectedMime(detected.mime, mimeType, originalName);

    if (dto.targetType && dto.targetId) {
      const need = UPLOAD_NEED[dto.targetType] ?? 'view';
      if (!(await this.entityAccess.can(auth, dto.targetType, dto.targetId, need))) {
        throw new ForbiddenException('해당 대상에 파일을 첨부할 권한이 없습니다.');
      }
    }

    const checksum = createHash('sha256').update(buf).digest('hex');
    const scan = await this.scanForUpload(auth, buf, { name: originalName, checksum, size: buf.length });

    const key = this.storage.generateKey(auth.organizationId);
    await this.storage.put(key, buf, detectedMime);
    try {
      const row = await this.prisma.file.create({
        data: {
          organizationId: auth.organizationId,
          storageKey: key,
          originalName,
          mimeType,
          detectedMime,
          size: buf.length,
          checksum,
          scanStatus: scan.status,
          scanEngine: scan.engine,
          scannedAt: scan.scannedAt,
          targetType: dto.targetType ?? null,
          targetId: dto.targetId ?? null,
          uploadedById: auth.userId,
        },
      });
      if (scan.status === 'ERROR') {
        await this.audit.forUser(auth, 'file.scan_failed', { entityType: 'file', entityId: row.id, metadata: { name: originalName, error: scan.error } });
      }
      return presentFile(row);
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined);
      throw e;
    }
  }

  /**
   * 업로드 악성코드 정책.
   * - 내장 EICAR 검사는 모드와 무관하게 항상 수행
   * - off: SKIPPED / clamav: 엔진 오류 시 ERROR 로 저장(다운로드 차단) / required: 엔진 오류 시 업로드 거부(503)
   * - 감염 판정 시 저장하지 않고 422 + 감사 로그
   */
  async scanForUpload(
    auth: AuthContext,
    buf: Buffer,
    info: { name: string; checksum: string; size: number },
  ): Promise<{ status: FileScanStatus; engine: string | null; scannedAt: Date | null; error?: string }> {
    const infected = async (engine: string, signature: string): Promise<never> => {
      await this.audit.forUser(auth, 'file.malware_detected', { entityType: 'file', metadata: { ...info, engine, signature } });
      this.logger.warn(`악성코드 업로드 차단 user=${auth.userId} sig=${signature} sha256=${info.checksum}`);
      throw new UnprocessableEntityException('악성코드가 탐지되어 업로드할 수 없습니다.');
    };
    if (containsEicar(buf)) await infected('builtin-eicar', 'EICAR-Test-File');

    const mode = this.scanner.mode();
    if (mode === 'off') return { status: 'SKIPPED', engine: null, scannedAt: null };

    const r: ScanOutcome = await this.scanner.scanWithEngine(buf);
    if (r.status === 'INFECTED') await infected(r.engine, r.signature);
    if (r.status === 'CLEAN') return { status: 'CLEAN', engine: r.engine, scannedAt: new Date() };
    // 엔진 오류
    const error = r.status === 'ERROR' ? r.error : 'unknown';
    this.logger.error(`악성코드 검사 실패(mode=${mode}): ${error}`);
    if (mode === 'required') throw new ServiceUnavailableException('악성코드 검사 서비스를 사용할 수 없어 업로드할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    return { status: 'ERROR', engine: r.engine, scannedAt: null, error };
  }

  /** 파일 접근 판단: files.read + (업로더 본인 또는 연결 대상 열람 가능) */
  async canView(auth: AuthContext, f: FileRow): Promise<boolean> {
    if (f.organizationId !== auth.organizationId || f.deletedAt) return false;
    if (!auth.permissions.has('files.read')) return false;
    if (f.uploadedById === auth.userId) return true;
    if (f.targetType && f.targetId) return this.entityAccess.can(auth, f.targetType, f.targetId, 'view');
    return false;
  }

  private async requireViewable(auth: AuthContext, id: string): Promise<FileRow> {
    const f = await this.prisma.file.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!f || !(await this.canView(auth, f))) throw new NotFoundException('파일을 찾을 수 없습니다.');
    return f;
  }

  async meta(auth: AuthContext, id: string) {
    return presentFile(await this.requireViewable(auth, id));
  }

  async open(auth: AuthContext, id: string, range?: { start: number; end: number }, preloaded?: FileRow): Promise<{ file: FileRow; stream: Readable }> {
    const file = preloaded ?? (await this.requireViewable(auth, id));
    if (BLOCKED_SCAN.includes(file.scanStatus)) {
      throw new HttpException(
        file.scanStatus === 'INFECTED'
          ? '악성코드가 탐지된 파일은 다운로드할 수 없습니다.'
          : '악성코드 검사가 완료되지 않아 다운로드할 수 없습니다. 재검사 후 다시 시도해 주세요.',
        HttpStatus.LOCKED,
      );
    }
    try {
      return { file, stream: await this.storage.getStream(file.storageKey, range) };
    } catch (e) {
      this.logger.error(`스토리지 읽기 실패 ${file.id}: ${(e as Error).message}`);
      throw new NotFoundException('파일 내용을 찾을 수 없습니다.');
    }
  }

  /**
   * 다운로드 대상 (13단계).
   * - 서명 URL 을 지원하는 드라이버(supabase/s3): 권한 확인 후 짧은 수명의 서명 URL (Range 지원 — 동영상 탐색)
   * - local: API 가 직접 스트리밍
   * attachment(내려받기)일 때만 다운로드 횟수를 센다(보기·미리보기는 제외).
   */
  async downloadTarget(auth: AuthContext, id: string, disposition: 'inline' | 'attachment' | undefined, opts: { count?: boolean } = {}) {
    const file = await this.requireViewable(auth, id);
    if (BLOCKED_SCAN.includes(file.scanStatus)) {
      throw new HttpException(
        file.scanStatus === 'INFECTED'
          ? '악성코드가 탐지된 파일은 다운로드할 수 없습니다.'
          : '악성코드 검사가 완료되지 않아 다운로드할 수 없습니다. 재검사 후 다시 시도해 주세요.',
        HttpStatus.LOCKED,
      );
    }
    const type = file.detectedMime ?? (INLINE_TYPES.has(file.mimeType) ? file.mimeType : 'application/octet-stream');
    const attachment = disposition === 'attachment' || !INLINE_TYPES.has(type);
    if (attachment && opts.count !== false) {
      await this.prisma.file.update({ where: { id }, data: { downloadCount: { increment: 1 }, lastDownloadedAt: new Date() } }).catch(() => undefined);
    }
    const ttl = loadConfig().storage.signedUrlTtlSec;
    let url: string | null = null;
    try {
      url = await this.storage.signedDownloadUrl(file.storageKey, { expiresInSec: ttl, download: attachment ? { fileName: file.originalName } : null });
    } catch (e) {
      this.logger.error(`서명 URL 발급 실패 ${file.id}: ${(e as Error).message}`);
      throw new ServiceUnavailableException('다운로드 주소를 만들 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    return { file, type, attachment, url, expiresAt: url ? new Date(Date.now() + ttl * 1000) : null };
  }

  /**
   * 이미지 미리보기 (WebP). 한 번 만든 것은 스토리지에 저장해 다시 쓴다.
   * 썸네일을 만들 수 없는 형식·크기면 null → 컨트롤러가 원본으로 보낸다.
   * 권한·검사 상태 확인은 다운로드와 같다 (다운로드 횟수는 세지 않음).
   */
  async thumbnail(auth: AuthContext, id: string, width: ThumbWidth): Promise<{ file: FileRow; data: Buffer } | null> {
    const file = await this.requireViewable(auth, id);
    if (BLOCKED_SCAN.includes(file.scanStatus)) {
      throw new HttpException('악성코드 검사가 완료되지 않은 파일은 미리 볼 수 없습니다.', HttpStatus.LOCKED);
    }
    if (!file.detectedMime || !THUMB_SOURCE_TYPES.has(file.detectedMime) || file.size > THUMB_MAX_SOURCE_BYTES) return null;
    const key = thumbKey(file.storageKey, width);
    let job = thumbInFlight.get(key);
    if (!job) {
      job = this.loadOrMakeThumb(file, key, Number(width)).finally(() => thumbInFlight.delete(key));
      thumbInFlight.set(key, job);
    }
    const data = await job;
    return data ? { file, data } : null;
  }

  private async loadOrMakeThumb(file: FileRow, key: string, width: number): Promise<Buffer | null> {
    try {
      if (await this.storage.stat(key)) return await readAll(await this.storage.getStream(key), 8 * 1024 * 1024);
    } catch {
      // 저장된 썸네일을 못 읽으면 새로 만든다
    }
    return thumbLimiter.run(async () => {
      let src: Buffer;
      try {
        src = await readAll(await this.storage.getStream(file.storageKey), THUMB_MAX_SOURCE_BYTES + 1024);
      } catch (e) {
        this.logger.error(`썸네일 원본 읽기 실패 ${file.id}: ${(e as Error).message}`);
        throw new NotFoundException('파일 내용을 찾을 수 없습니다.');
      }
      let out: Buffer;
      try {
        const sharp = (await import('sharp')).default;
        out = await sharp(src, { limitInputPixels: THUMB_MAX_INPUT_PIXELS, failOn: 'error', animated: false })
          .rotate()
          .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: width <= 960 ? 72 : 80, effort: 3 })
          .toBuffer();
      } catch (e) {
        // 손상·초대형 이미지 → 원본으로 대신 보낸다
        this.logger.warn(`썸네일 생성 실패 ${file.id}: ${(e as Error).message}`);
        return null;
      }
      await this.storage.put(key, out, 'image/webp').catch((e) => this.logger.warn(`썸네일 저장 실패 ${file.id}: ${(e as Error).message}`));
      return out;
    });
  }

  /** 원본과 함께 저장된 썸네일도 지운다 (없으면 무시) */
  async deleteThumbs(storageKey: string) {
    for (const k of thumbKeys(storageKey)) await this.storage.delete(k).catch(() => undefined);
  }

  async list(auth: AuthContext, q: FileQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    let where: Prisma.FileWhereInput;
    if (q.targetType && q.targetId) {
      if (!(await this.entityAccess.can(auth, q.targetType, q.targetId, 'view'))) throw new NotFoundException('대상을 찾을 수 없습니다.');
      where = {
        organizationId: auth.organizationId,
        deletedAt: null,
        targetType: q.targetType,
        targetId: q.targetId,
        ...(q.mine === 'true' ? { uploadedById: auth.userId } : {}),
      };
    } else {
      // 대상 미지정: 본인이 올린 파일만
      where = { organizationId: auth.organizationId, deletedAt: null, uploadedById: auth.userId };
    }
    if (q.q) where = { ...where, originalName: { contains: q.q, mode: 'insensitive' } };
    const sortField = ['createdAt', 'originalName', 'size'].includes(q.sort ?? '') ? q.sort! : 'createdAt';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.file.findMany({ where, skip, take, orderBy: { [sortField]: q.order ?? 'desc' } }),
      this.prisma.file.count({ where }),
    ]);
    const uploaders = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.uploadedById))] } }, select: { id: true, name: true } });
    const u = new Map(uploaders.map((x) => [x.id, x]));
    return paginated(rows.map((r) => ({ ...presentFile(r), uploadedBy: u.get(r.uploadedById) ?? null, canDelete: r.uploadedById === auth.userId })), total, page, pageSize);
  }

  /** 재검사: 검사 미완료(ERROR/PENDING) 또는 미검사(SKIPPED) 파일을 엔진으로 다시 검사. 업로더 본인 또는 settings.manage */
  async rescan(auth: AuthContext, id: string) {
    const f = await this.requireViewable(auth, id);
    if (!auth.permissions.has('files.write') || (f.uploadedById !== auth.userId && !auth.permissions.has('settings.manage'))) {
      throw new ForbiddenException('파일을 재검사할 권한이 없습니다.');
    }
    if (f.scanStatus === 'CLEAN') return presentFile(f);
    if (this.scanner.mode() === 'off') throw new ConflictException('악성코드 검사 엔진이 비활성화되어 있어 재검사할 수 없습니다.');

    const chunks: Buffer[] = [];
    try {
      for await (const c of await this.storage.getStream(f.storageKey)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    } catch (e) {
      this.logger.error(`스토리지 읽기 실패 ${f.id}: ${(e as Error).message}`);
      throw new NotFoundException('파일 내용을 찾을 수 없습니다.');
    }
    const buf = Buffer.concat(chunks);
    const r: ScanOutcome = containsEicar(buf)
      ? { status: 'INFECTED', engine: 'builtin-eicar', signature: 'EICAR-Test-File' }
      : await this.scanner.scanWithEngine(buf);
    if (r.status === 'ERROR') {
      this.logger.error(`재검사 실패 ${f.id}: ${r.error}`);
      throw new ServiceUnavailableException('악성코드 검사 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (r.status === 'INFECTED') {
      // 감염 파일은 보관하지 않는다: 오브젝트 삭제 + 소프트 삭제
      await this.storage.delete(f.storageKey).catch((e) => this.logger.warn(`감염 오브젝트 삭제 실패 ${f.id}: ${(e as Error).message}`));
      await this.prisma.file.update({ where: { id }, data: { scanStatus: 'INFECTED', scanEngine: r.engine, scannedAt: new Date(), deletedAt: new Date() } });
      await this.audit.forUser(auth, 'file.malware_detected', { entityType: 'file', entityId: id, metadata: { name: f.originalName, engine: r.engine, signature: r.signature, checksum: f.checksum, rescan: true } });
      throw new UnprocessableEntityException('악성코드가 탐지되어 파일을 삭제했습니다.');
    }
    const row = await this.prisma.file.update({ where: { id }, data: { scanStatus: 'CLEAN', scanEngine: r.engine, scannedAt: new Date() } });
    await this.audit.forUser(auth, 'file.rescanned', { entityType: 'file', entityId: id, metadata: { result: 'CLEAN', engine: r.engine } });
    return presentFile(row);
  }

  /** 삭제: 업로더 본인, 또는 files.write + 대상 편집 권한 */
  async remove(auth: AuthContext, id: string) {
    const f = await this.requireViewable(auth, id);
    const own = f.uploadedById === auth.userId;
    const targetEditor = !!f.targetType && !!f.targetId && (await this.entityAccess.can(auth, f.targetType, f.targetId, 'edit'));
    if (!auth.permissions.has('files.write') || (!own && !targetEditor)) throw new ForbiddenException('파일을 삭제할 권한이 없습니다.');
    await this.prisma.file.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.storage.delete(f.storageKey).catch((e) => this.logger.warn(`오브젝트 삭제 실패(지연 정리 필요) ${f.id}: ${(e as Error).message}`));
    await this.deleteThumbs(f.storageKey);
    await this.audit.forUser(auth, 'file.deleted', { entityType: 'file', entityId: id, metadata: { name: f.originalName, targetType: f.targetType, targetId: f.targetId } });
    return { ok: true };
  }
}
