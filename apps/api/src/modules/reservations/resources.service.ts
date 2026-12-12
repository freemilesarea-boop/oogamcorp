import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ReservationResource } from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { rulesError } from './reservation-rules';
import { CreateResourceDto, UpdateResourceDto } from './reservations.dto';

/** 감사 로그에 남길 규칙·속성 필드 */
const AUDIT_FIELDS = [
  'name', 'type', 'location', 'capacity', 'active', 'minDurationMin', 'maxDurationMin', 'openMinute', 'closeMinute', 'maxAdvanceDays',
  'requiresApproval', 'approverIds', 'allowedRoleKeys', 'allowedDepartmentIds', 'photoFileId',
] as const;

export const canManage = (auth: AuthContext) => auth.permissions.has('reservations.manage');

/** 이 사용자가 이 자원을 예약할 수 있는지 (역할·부서 제한). 관리 권한자는 제한 없음 */
export function canBook(auth: AuthContext, r: Pick<ReservationResource, 'active' | 'allowedRoleKeys' | 'allowedDepartmentIds'>): boolean {
  if (!r.active) return false;
  if (canManage(auth)) return true;
  if (!r.allowedRoleKeys.length && !r.allowedDepartmentIds.length) return true;
  return r.allowedRoleKeys.includes(auth.roleKey) || (!!auth.departmentId && r.allowedDepartmentIds.includes(auth.departmentId));
}

/** 예약 자원(회의실·장비·차량 등) 관리. 조회는 reservations.read, 등록·수정은 reservations.manage */
@Injectable()
export class ReservationResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private async present(auth: AuthContext, rows: ReservationResource[]) {
    const ids = [...new Set(rows.flatMap((r) => r.approverIds))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatarUrl: true } }) : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    const manage = canManage(auth);
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      location: r.location,
      capacity: r.capacity,
      description: r.description,
      hasPhoto: !!r.photoFileId,
      photoFileId: manage ? r.photoFileId : undefined,
      active: r.active,
      minDurationMin: r.minDurationMin,
      maxDurationMin: r.maxDurationMin,
      openMinute: r.openMinute,
      closeMinute: r.closeMinute,
      maxAdvanceDays: r.maxAdvanceDays,
      requiresApproval: r.requiresApproval,
      approvers: r.approverIds.map((id) => byId.get(id)).filter((u): u is NonNullable<typeof u> => !!u),
      allowedRoleKeys: r.allowedRoleKeys,
      allowedDepartmentIds: r.allowedDepartmentIds,
      position: r.position,
      canBook: canBook(auth, r),
      isApprover: r.approverIds.includes(auth.userId),
      updatedAt: r.updatedAt,
    }));
  }

  async list(auth: AuthContext, includeInactive = false) {
    const rows = await this.prisma.reservationResource.findMany({
      where: { organizationId: auth.organizationId, ...(includeInactive && canManage(auth) ? {} : { active: true }) },
      orderBy: [{ active: 'desc' }, { type: 'asc' }, { position: 'asc' }, { name: 'asc' }],
      take: 500,
    });
    return this.present(auth, rows);
  }

  async require(auth: AuthContext, id: string): Promise<ReservationResource> {
    const r = await this.prisma.reservationResource.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!r || (!r.active && !canManage(auth))) throw new NotFoundException('예약 자원을 찾을 수 없습니다.');
    return r;
  }

  async get(auth: AuthContext, id: string) {
    const [r] = await this.present(auth, [await this.require(auth, id)]);
    return r;
  }

  private assertManage(auth: AuthContext) {
    if (!canManage(auth)) throw new ForbiddenException('예약 자원은 관리 권한(reservations.manage)이 있어야 관리할 수 있습니다.');
  }

  /** 승인자·부서·사진 참조 검증 + 규칙 검증 */
  private async validate(auth: AuthContext, merged: ReservationResource | (Omit<ReservationResource, 'id'> & { id?: string }), dto: CreateResourceDto | UpdateResourceDto) {
    const err = rulesError(merged);
    if (err) throw new BadRequestException(err);
    if (merged.requiresApproval && merged.approverIds.length === 0) throw new BadRequestException('승인이 필요한 자원은 승인자를 1명 이상 지정해야 합니다.');
    if (dto.approverIds?.length) {
      const ids = [...new Set(dto.approverIds)];
      const n = await this.prisma.membership.count({ where: { organizationId: auth.organizationId, userId: { in: ids }, user: { status: 'ACTIVE' } } });
      if (n !== ids.length) throw new BadRequestException('조직의 활성 구성원만 승인자로 지정할 수 있습니다.');
    }
    if (dto.allowedDepartmentIds?.length) {
      const ids = [...new Set(dto.allowedDepartmentIds)];
      const n = await this.prisma.department.count({ where: { organizationId: auth.organizationId, id: { in: ids }, deletedAt: null } });
      if (n !== ids.length) throw new BadRequestException('부서를 찾을 수 없습니다.');
    }
    if (dto.photoFileId) {
      const f = await this.prisma.file.findFirst({ where: { id: dto.photoFileId, organizationId: auth.organizationId, deletedAt: null } });
      const mime = f?.detectedMime ?? f?.mimeType ?? '';
      if (!f || !mime.startsWith('image/')) throw new BadRequestException('사진은 업로드한 이미지 파일만 지정할 수 있습니다.');
    }
  }

  private dup(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('같은 이름의 예약 자원이 이미 있습니다.');
    throw e;
  }

  private auditChanges(before: Partial<ReservationResource> | null, after: ReservationResource) {
    const changes: Record<string, unknown> = {};
    for (const k of AUDIT_FIELDS) {
      const a = JSON.stringify(after[k] ?? null);
      if (!before || JSON.stringify(before[k] ?? null) !== a) changes[k] = after[k] ?? null;
    }
    return changes;
  }

  async create(auth: AuthContext, dto: CreateResourceDto) {
    this.assertManage(auth);
    const data = {
      organizationId: auth.organizationId,
      type: dto.type ?? 'ROOM',
      name: dto.name.trim(),
      location: dto.location ?? null,
      capacity: dto.capacity ?? null,
      description: dto.description ?? null,
      photoFileId: dto.photoFileId ?? null,
      active: dto.active ?? true,
      minDurationMin: dto.minDurationMin ?? 30,
      maxDurationMin: dto.maxDurationMin ?? 240,
      openMinute: dto.openMinute ?? 480,
      closeMinute: dto.closeMinute ?? 1320,
      maxAdvanceDays: dto.maxAdvanceDays ?? 60,
      requiresApproval: dto.requiresApproval ?? false,
      approverIds: [...new Set(dto.approverIds ?? [])],
      allowedRoleKeys: [...new Set(dto.allowedRoleKeys ?? [])],
      allowedDepartmentIds: [...new Set(dto.allowedDepartmentIds ?? [])],
      createdById: auth.userId,
    } satisfies Prisma.ReservationResourceUncheckedCreateInput;
    await this.validate(auth, { ...data, position: 0, createdAt: new Date(), updatedAt: new Date() }, dto);
    const last = await this.prisma.reservationResource.aggregate({ where: { organizationId: auth.organizationId }, _max: { position: true } });
    const r = await this.prisma.reservationResource.create({ data: { ...data, position: (last._max.position ?? 0) + 1 } }).catch((e) => this.dup(e));
    await this.audit.forUser(auth, 'reservation.resource.created', { entityType: 'reservation_resource', entityId: r.id, metadata: this.auditChanges(null, r) });
    return this.get(auth, r.id);
  }

  async update(auth: AuthContext, id: string, dto: UpdateResourceDto) {
    this.assertManage(auth);
    const before = await this.require(auth, id);
    const patch: Prisma.ReservationResourceUncheckedUpdateInput = {};
    const merged: ReservationResource = { ...before };
    const set = <K extends keyof ReservationResource>(k: K, v: ReservationResource[K] | undefined) => {
      if (v === undefined) return;
      merged[k] = v;
      (patch as Record<string, unknown>)[k] = v;
    };
    set('name', dto.name?.trim());
    set('type', dto.type);
    set('location', dto.location);
    set('capacity', dto.capacity);
    set('description', dto.description);
    set('photoFileId', dto.photoFileId);
    set('active', dto.active);
    set('minDurationMin', dto.minDurationMin);
    set('maxDurationMin', dto.maxDurationMin);
    set('openMinute', dto.openMinute);
    set('closeMinute', dto.closeMinute);
    set('maxAdvanceDays', dto.maxAdvanceDays);
    set('requiresApproval', dto.requiresApproval);
    set('approverIds', dto.approverIds ? [...new Set(dto.approverIds)] : undefined);
    set('allowedRoleKeys', dto.allowedRoleKeys ? [...new Set(dto.allowedRoleKeys)] : undefined);
    set('allowedDepartmentIds', dto.allowedDepartmentIds ? [...new Set(dto.allowedDepartmentIds)] : undefined);
    await this.validate(auth, merged, dto);
    const r = await this.prisma.reservationResource.update({ where: { id }, data: patch }).catch((e) => this.dup(e));
    const changes = this.auditChanges(before, r);
    if (Object.keys(changes).length) {
      await this.audit.forUser(auth, 'reservation.resource.updated', { entityType: 'reservation_resource', entityId: id, metadata: { name: r.name, changes } });
    }
    return this.get(auth, id);
  }

  /** 자원 사진 — 예약 권한이 있는 모든 구성원이 볼 수 있다 (이미지·검사 통과 파일만) */
  async photo(auth: AuthContext, id: string): Promise<{ mime: string; size: number; stream: Readable }> {
    const r = await this.require(auth, id);
    if (!r.photoFileId) throw new NotFoundException('사진이 없습니다.');
    const f = await this.prisma.file.findFirst({ where: { id: r.photoFileId, organizationId: auth.organizationId, deletedAt: null } });
    const mime = f?.detectedMime ?? f?.mimeType ?? '';
    if (!f || !mime.startsWith('image/') || mime === 'image/svg+xml') throw new NotFoundException('사진이 없습니다.');
    if (f.scanStatus === 'PENDING' || f.scanStatus === 'ERROR' || f.scanStatus === 'INFECTED') throw new HttpException('사진 파일 검사가 완료되지 않았습니다.', HttpStatus.LOCKED);
    try {
      return { mime, size: f.size, stream: await this.storage.getStream(f.storageKey) };
    } catch {
      throw new NotFoundException('사진 파일을 찾을 수 없습니다.');
    }
  }
}
