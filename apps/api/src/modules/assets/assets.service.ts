import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { depreciationSummary } from '@oogam/shared';
import * as QRCode from 'qrcode';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { addDays, EXPIRING_DAYS, kstToday, parseDate, ymd } from './asset-utils';
import { assetInclude, AssetsRepository, categoryFields, presentAsset, type AssetRow } from './assets.repository';
import { AssetQueryDto, CreateAssetDto, CreateCategoryDto, LabelsQueryDto, UpdateAssetDto, UpdateCategoryDto } from './dto/assets.dto';

/** 비품·자산: 분류, 자산 등록·조회·수정, 통계·감가상각 요약, 라벨(QR), 내 자산 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: AssetsRepository,
    private readonly audit: AuditService,
  ) {}

  // ───────────── 분류 ─────────────

  async categories(auth: AuthContext) {
    const rows = await this.prisma.assetCategory.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { assets: true } } },
    });
    return rows.map(({ _count, ...c }) => ({ ...c, fields: categoryFields(c.fields), assetCount: _count.assets }));
  }

  private async assertCategoryUnique(auth: AuthContext, dto: { name?: string; code?: string }, exceptId?: string) {
    const not = exceptId ? { id: { not: exceptId } } : {};
    if (dto.name && (await this.prisma.assetCategory.count({ where: { organizationId: auth.organizationId, name: dto.name, ...not } }))) {
      throw new ConflictException('같은 이름의 분류가 있습니다.');
    }
    if (dto.code && (await this.prisma.assetCategory.count({ where: { organizationId: auth.organizationId, code: dto.code, ...not } }))) {
      throw new ConflictException('같은 접두어의 분류가 있습니다.');
    }
  }

  async createCategory(auth: AuthContext, dto: CreateCategoryDto) {
    await this.assertCategoryUnique(auth, dto);
    const c = await this.prisma.$transaction(async (tx) => {
      const row = await tx.assetCategory.create({
        data: {
          organizationId: auth.organizationId,
          name: dto.name,
          code: dto.code,
          usefulLifeMonths: dto.usefulLifeMonths ?? 60,
          isSoftware: dto.isSoftware ?? false,
          fields: (dto.fields ?? []) as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.forUser(auth, 'asset.category.created', { entityType: 'asset_category', entityId: row.id, metadata: { name: row.name, code: row.code } }, tx);
      return row;
    });
    return { ...c, fields: categoryFields(c.fields), assetCount: 0 };
  }

  /** 접두어(code)는 이미 발급한 자산 번호와 맞지 않게 되므로 바꾸지 않는다 */
  async updateCategory(auth: AuthContext, id: string, dto: UpdateCategoryDto) {
    await this.repo.category(auth, id);
    await this.assertCategoryUnique(auth, { name: dto.name }, id);
    const data: Prisma.AssetCategoryUpdateInput = {
      name: dto.name,
      usefulLifeMonths: dto.usefulLifeMonths,
      isSoftware: dto.isSoftware,
      fields: dto.fields === undefined ? undefined : (dto.fields as unknown as Prisma.InputJsonValue),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.assetCategory.update({ where: { id }, data });
      await this.audit.forUser(auth, 'asset.category.updated', {
        entityType: 'asset_category', entityId: id, metadata: { fields: Object.entries(data).filter(([, v]) => v !== undefined).map(([k]) => k) },
      }, tx);
    });
    return (await this.categories(auth)).find((c) => c.id === id)!;
  }

  async deleteCategory(auth: AuthContext, id: string) {
    const c = await this.repo.category(auth, id);
    if (await this.prisma.asset.count({ where: { categoryId: id } })) throw new ConflictException('이 분류에 자산이 있어 삭제할 수 없습니다. 자산의 분류를 먼저 바꾸세요.');
    await this.prisma.$transaction(async (tx) => {
      await tx.assetCategory.delete({ where: { id } });
      await this.audit.forUser(auth, 'asset.category.deleted', { entityType: 'asset_category', entityId: id, metadata: { name: c.name, code: c.code } }, tx);
    });
    return { ok: true };
  }

  // ───────────── 목록·조회 ─────────────

  async present(auth: AuthContext, rows: AssetRow[]) {
    const users = await this.repo.users(rows.map((r) => r.assigneeId));
    const today = kstToday();
    return rows.map((r) => presentAsset(r, auth, today, users));
  }

  where(auth: AuthContext, q: AssetQueryDto): Prisma.AssetWhereInput {
    const today = kstToday();
    const soon = addDays(today, EXPIRING_DAYS);
    const and: Prisma.AssetWhereInput[] = [];
    if (q.expiring === 'true') {
      and.push({ status: { notIn: ['DISPOSED', 'LOST'] } });
      and.push({
        OR: [
          { warrantyEndDate: { gte: today, lte: soon } },
          { licenseExpiryDate: { gte: today, lte: soon } },
          { nextInspectionDate: { lte: soon } },
        ],
      });
    }
    if (q.q) {
      and.push({
        OR: [
          { tag: { contains: q.q, mode: 'insensitive' } },
          { name: { contains: q.q, mode: 'insensitive' } },
          { serialNumber: { contains: q.q, mode: 'insensitive' } },
          { model: { contains: q.q, mode: 'insensitive' } },
          { manufacturer: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    }
    return {
      organizationId: auth.organizationId,
      ...(q.status ? { status: q.status } : q.includeDisposed === 'true' ? {} : { status: { not: 'DISPOSED' } }),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.assigneeId ? { assigneeId: q.assigneeId } : {}),
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.location ? { location: { contains: q.location, mode: 'insensitive' } } : {}),
      ...(and.length ? { AND: and } : {}),
    };
  }

  orderBy(q: AssetQueryDto): Prisma.AssetOrderByWithRelationInput[] {
    const dir = q.order ?? 'desc';
    switch (q.sort) {
      case 'tag':
        return [{ tag: dir }];
      case 'name':
        return [{ name: dir }, { tag: 'asc' }];
      case 'purchaseDate':
        return [{ purchaseDate: { sort: dir, nulls: 'last' } }, { tag: 'asc' }];
      case 'warrantyEndDate':
        return [{ warrantyEndDate: { sort: dir, nulls: 'last' } }, { tag: 'asc' }];
      default:
        return [{ createdAt: dir }, { tag: 'asc' }];
    }
  }

  async list(auth: AuthContext, q: AssetQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where = this.where(auth, q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.asset.findMany({ where, skip, take, orderBy: this.orderBy(q), include: assetInclude }),
      this.prisma.asset.count({ where }),
    ]);
    return paginated(await this.present(auth, rows), total, page, pageSize);
  }

  /** 상세: 지급 이력 타임라인·점검 기록·사진(첨부 파일). 점검 비용은 assets.cost 권한자에게만 */
  async get(auth: AuthContext, id: string) {
    const a = await this.repo.find(auth, id);
    const [presented] = await this.present(auth, [a]);
    const [assignments, maintenances, files] = await Promise.all([
      this.prisma.assetAssignment.findMany({ where: { assetId: id }, orderBy: { assignedAt: 'desc' }, take: 200 }),
      this.prisma.assetMaintenance.findMany({ where: { assetId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 200 }),
      this.prisma.file.findMany({
        where: { organizationId: auth.organizationId, targetType: 'ASSET', targetId: id, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, originalName: true, mimeType: true, size: true, scanStatus: true, createdAt: true },
      }),
    ]);
    const users = await this.repo.users([a.createdById, ...assignments.flatMap((x) => [x.userId, x.assignedById, x.returnedById]), ...maintenances.map((m) => m.createdById)]);
    const canCost = auth.permissions.has('assets.cost');
    return {
      ...presented,
      createdBy: users.get(a.createdById) ?? null,
      assignments: assignments.map((x) => ({
        id: x.id,
        user: users.get(x.userId) ?? { id: x.userId, name: '(알 수 없음)', email: '', avatarUrl: null },
        assignedAt: x.assignedAt,
        returnedAt: x.returnedAt,
        returnCondition: x.returnCondition,
        note: x.note,
        returnNote: x.returnNote,
        assignedBy: users.get(x.assignedById) ?? null,
        returnedBy: x.returnedById ? users.get(x.returnedById) ?? null : null,
      })),
      maintenances: maintenances.map((m) => ({
        id: m.id,
        date: ymd(m.date),
        type: m.type,
        ...(canCost ? { cost: m.cost == null ? null : m.cost.toFixed(2) } : {}),
        vendor: m.vendor,
        note: m.note,
        nextDueDate: ymd(m.nextDueDate),
        createdBy: users.get(m.createdById) ?? null,
        createdAt: m.createdAt,
      })),
      files: files.map((f) => ({
        ...f,
        isImage: f.mimeType.startsWith('image/'),
        url: `/api/v1/files/${f.id}/download`,
        downloadable: !['PENDING', 'ERROR', 'INFECTED'].includes(f.scanStatus),
      })),
    };
  }

  // ───────────── 등록·수정 ─────────────

  private assertCostAllowed(auth: AuthContext, dto: { purchaseCost?: string | null }) {
    if (dto.purchaseCost !== undefined && !auth.permissions.has('assets.cost')) throw new ForbiddenException('구입가를 입력할 권한이 없습니다.');
  }

  private assertSoftwareFields(isSoftware: boolean, dto: { licenseExpiryDate?: string | null; licenseSeats?: number | null }) {
    if (!isSoftware && ((dto.licenseExpiryDate ?? null) !== null || (dto.licenseSeats ?? null) !== null)) {
      throw new BadRequestException('라이선스 만료일·수량은 소프트웨어 분류에서만 입력할 수 있습니다.');
    }
  }

  async create(auth: AuthContext, dto: CreateAssetDto) {
    this.assertCostAllowed(auth, dto);
    const category = await this.repo.category(auth, dto.categoryId);
    this.assertSoftwareFields(category.isSoftware, dto);
    await this.repo.assertClient(auth, dto.clientId);
    if (dto.tag) await this.repo.assertTagFree(auth, dto.tag);
    const customFields = this.repo.cleanCustomFields(categoryFields(category.fields), dto.customFields) ?? {};
    const id = await this.prisma.$transaction(async (tx) => {
      const tag = dto.tag || (await this.repo.nextTag(tx, auth.organizationId, category.id));
      const a = await tx.asset.create({
        data: {
          organizationId: auth.organizationId,
          categoryId: category.id,
          tag,
          name: dto.name,
          serialNumber: dto.serialNumber ?? null,
          manufacturer: dto.manufacturer ?? null,
          model: dto.model ?? null,
          location: dto.location ?? null,
          clientId: dto.clientId ?? null,
          purchaseDate: dto.purchaseDate ? parseDate(dto.purchaseDate, '구입일') : null,
          vendor: dto.vendor ?? null,
          purchaseCost: dto.purchaseCost ?? null,
          usefulLifeMonths: dto.usefulLifeMonths ?? null,
          warrantyEndDate: dto.warrantyEndDate ? parseDate(dto.warrantyEndDate, '보증 만료일') : null,
          licenseExpiryDate: dto.licenseExpiryDate ? parseDate(dto.licenseExpiryDate, '라이선스 만료일') : null,
          licenseSeats: dto.licenseSeats ?? null,
          notes: dto.notes ?? null,
          customFields: customFields as Prisma.InputJsonValue,
          createdById: auth.userId,
        },
      });
      await this.audit.forUser(auth, 'asset.created', { entityType: 'asset', entityId: a.id, metadata: { tag, name: a.name, categoryId: category.id } }, tx);
      return a.id;
    });
    return this.get(auth, id);
  }

  async update(auth: AuthContext, id: string, dto: UpdateAssetDto) {
    this.assertCostAllowed(auth, dto);
    const before = await this.repo.find(auth, id);
    if (before.status === 'DISPOSED') throw new ConflictException('폐기된 자산은 수정할 수 없습니다.');
    const category = dto.categoryId && dto.categoryId !== before.categoryId ? await this.repo.category(auth, dto.categoryId) : null;
    const isSoftware = (category ?? before.category).isSoftware;
    this.assertSoftwareFields(isSoftware, {
      licenseExpiryDate: dto.licenseExpiryDate === undefined ? ymd(before.licenseExpiryDate) : dto.licenseExpiryDate,
      licenseSeats: dto.licenseSeats === undefined ? before.licenseSeats : dto.licenseSeats,
    });
    if (dto.clientId) await this.repo.assertClient(auth, dto.clientId);
    const defs = categoryFields((category ?? before.category).fields);
    const date = (v: string | null | undefined, label: string) => (v === undefined ? undefined : v ? parseDate(v, label) : null);
    const data: Prisma.AssetUncheckedUpdateInput = {
      categoryId: category?.id,
      name: dto.name,
      serialNumber: dto.serialNumber,
      manufacturer: dto.manufacturer,
      model: dto.model,
      location: dto.location,
      clientId: dto.clientId,
      purchaseDate: date(dto.purchaseDate, '구입일'),
      vendor: dto.vendor,
      purchaseCost: dto.purchaseCost,
      usefulLifeMonths: dto.usefulLifeMonths,
      warrantyEndDate: date(dto.warrantyEndDate, '보증 만료일'),
      licenseExpiryDate: date(dto.licenseExpiryDate, '라이선스 만료일'),
      licenseSeats: dto.licenseSeats,
      notes: dto.notes,
      customFields: this.repo.cleanCustomFields(defs, dto.customFields) as Prisma.InputJsonValue | undefined,
    };
    const changed = Object.entries(data).filter(([, v]) => v !== undefined).map(([k]) => k);
    await this.prisma.$transaction(async (tx) => {
      // 폐기와 동시에 수정되지 않도록 상태 조건부로 갱신
      const res = await tx.asset.updateMany({ where: { id, status: { not: 'DISPOSED' } }, data: data as Prisma.AssetUncheckedUpdateManyInput });
      if (!res.count) throw new ConflictException('폐기된 자산은 수정할 수 없습니다.');
      await this.audit.forUser(auth, 'asset.updated', {
        entityType: 'asset', entityId: id,
        metadata: { tag: before.tag, fields: changed, ...(dto.purchaseCost !== undefined ? { costChanged: true } : {}) },
      }, tx);
    });
    return this.get(auth, id);
  }

  /** 잘못 등록한 자산 삭제 — 지급 이력이 없는 자산만 (그 외는 폐기 처리) */
  async remove(auth: AuthContext, id: string) {
    const a = await this.repo.find(auth, id);
    if (await this.prisma.assetAssignment.count({ where: { assetId: id } })) {
      throw new ConflictException('지급 이력이 있는 자산은 삭제할 수 없습니다. 폐기 처리하세요.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.asset.delete({ where: { id } });
      await this.audit.forUser(auth, 'asset.deleted', { entityType: 'asset', entityId: id, metadata: { tag: a.tag, name: a.name } }, tx);
    });
    return { ok: true };
  }

  // ───────────── 통계·감가상각 ─────────────

  /** 상태별 수량·만료 임박 수 (assets.read) */
  async stats(auth: AuthContext) {
    const [byStatus, expiring] = await Promise.all([
      this.prisma.asset.groupBy({ by: ['status'], where: { organizationId: auth.organizationId }, _count: { _all: true } }),
      this.prisma.asset.count({ where: this.where(auth, { expiring: 'true' } as AssetQueryDto) }),
    ]);
    const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
    return {
      total: byStatus.reduce((n, s) => n + (s.status === 'DISPOSED' ? 0 : s._count._all), 0),
      byStatus: { IN_STOCK: 0, ASSIGNED: 0, IN_REPAIR: 0, LOST: 0, DISPOSED: 0, ...counts },
      expiring,
    };
  }

  /** 감가상각 요약 (assets.cost): 총 구입가·장부가액·분류별. 폐기 자산은 제외, 분실 자산은 장부가 0 */
  async depreciation(auth: AuthContext) {
    const rows = await this.prisma.asset.findMany({
      where: { organizationId: auth.organizationId, status: { not: 'DISPOSED' }, purchaseCost: { not: null } },
      select: { categoryId: true, purchaseCost: true, purchaseDate: true, usefulLifeMonths: true, status: true, category: { select: { name: true, usefulLifeMonths: true } } },
      take: 50_000,
    });
    const asOf = ymd(kstToday())!;
    return {
      asOf,
      ...depreciationSummary(
        rows.map((r) => ({
          categoryId: r.categoryId,
          categoryName: r.category.name,
          cost: r.purchaseCost!.toFixed(2),
          purchaseDate: ymd(r.purchaseDate),
          usefulLifeMonths: r.usefulLifeMonths ?? r.category.usefulLifeMonths,
          writtenOff: r.status === 'LOST',
        })),
        asOf,
      ),
    };
  }

  // ───────────── 라벨 ─────────────

  /** QR 라벨: 자산 상세 주소를 담은 SVG (서버에서 생성 — 외부 서비스 없음) */
  async labels(auth: AuthContext, q: LabelsQueryDto) {
    const ids = [...new Set(q.ids.split(',').map((s) => s.trim()).filter(Boolean))];
    if (!ids.length) throw new BadRequestException('라벨을 만들 자산을 선택하세요.');
    if (ids.length > 200) throw new BadRequestException('라벨은 한 번에 200개까지 만들 수 있습니다.');
    if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new BadRequestException('자산 ID 가 올바르지 않습니다.');
    const origins = loadConfig().webOrigins;
    const origin = q.origin && origins.includes(q.origin) ? q.origin : origins[0] ?? '';
    const rows = await this.prisma.asset.findMany({
      where: { id: { in: ids }, organizationId: auth.organizationId },
      select: { id: true, tag: true, name: true, serialNumber: true, category: { select: { name: true } } },
      orderBy: { tag: 'asc' },
    });
    return Promise.all(
      rows.map(async (r) => {
        const url = `${origin}/admin/assets/${r.id}`;
        const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
        return { id: r.id, tag: r.tag, name: r.name, serialNumber: r.serialNumber, category: r.category.name, url, svg };
      }),
    );
  }

  // ───────────── 퇴사·내 자산 ─────────────

  /** 직원의 반납되지 않은 자산 (직원 상세·퇴사 체크리스트에서 표시) */
  async openAssignments(auth: AuthContext, userId: string) {
    const rows = await this.prisma.assetAssignment.findMany({
      where: { organizationId: auth.organizationId, userId, returnedAt: null },
      orderBy: { assignedAt: 'asc' },
      include: { asset: { select: { id: true, tag: true, name: true, serialNumber: true, status: true, category: { select: { name: true } } } } },
    });
    return rows.map((r) => ({
      assignmentId: r.id,
      assignedAt: r.assignedAt,
      note: r.note,
      asset: { id: r.asset.id, tag: r.asset.tag, name: r.asset.name, serialNumber: r.asset.serialNumber, status: r.asset.status, category: r.asset.category.name },
    }));
  }

  /** 내 자산: 지금 지급받은 자산 + 반납한 이력 (구입가 등 관리 정보는 포함하지 않는다) */
  async mine(auth: AuthContext) {
    const rows = await this.prisma.assetAssignment.findMany({
      where: { organizationId: auth.organizationId, userId: auth.userId },
      orderBy: { assignedAt: 'desc' },
      take: 200,
      include: {
        asset: {
          select: {
            id: true, tag: true, name: true, serialNumber: true, manufacturer: true, model: true, status: true, location: true,
            warrantyEndDate: true, licenseExpiryDate: true, category: { select: { name: true, isSoftware: true } },
          },
        },
      },
    });
    const item = (r: (typeof rows)[number]) => ({
      assignmentId: r.id,
      assignedAt: r.assignedAt,
      returnedAt: r.returnedAt,
      returnCondition: r.returnCondition,
      note: r.note,
      asset: {
        id: r.asset.id, tag: r.asset.tag, name: r.asset.name, serialNumber: r.asset.serialNumber, manufacturer: r.asset.manufacturer, model: r.asset.model,
        location: r.asset.location, category: r.asset.category.name, isSoftware: r.asset.category.isSoftware,
        warrantyEndDate: ymd(r.asset.warrantyEndDate), licenseExpiryDate: ymd(r.asset.licenseExpiryDate),
      },
    });
    return { current: rows.filter((r) => !r.returnedAt).map(item), history: rows.filter((r) => r.returnedAt).map(item) };
  }

  /** 내 자산 상세 (현재 지급받은 자산만) — QR 로 들어온 직원용 */
  async mineOne(auth: AuthContext, id: string) {
    const mine = await this.mine(auth);
    const hit = mine.current.find((x) => x.asset.id === id);
    if (!hit) throw new NotFoundException('지급받은 자산이 아닙니다.');
    return hit;
  }
}
