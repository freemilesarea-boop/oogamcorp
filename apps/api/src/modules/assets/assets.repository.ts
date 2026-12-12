import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { straightLineBookValue } from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { daysBetween, EXPIRING_DAYS, formatTag, ymd } from './asset-utils';

export type Db = Prisma.TransactionClient | PrismaService;

export interface UserRef { id: string; name: string; email: string; avatarUrl: string | null }

export const assetInclude = {
  category: { select: { id: true, name: true, code: true, usefulLifeMonths: true, isSoftware: true, fields: true } },
  client: { select: { id: true, name: true, deletedAt: true } },
} satisfies Prisma.AssetInclude;

export type AssetRow = Prisma.AssetGetPayload<{ include: typeof assetInclude }>;

export interface CategoryField { key: string; label: string; type: 'text' | 'number' | 'date' }

export function categoryFields(json: Prisma.JsonValue): CategoryField[] {
  return Array.isArray(json) ? (json as unknown as CategoryField[]).filter((f) => f && typeof f.key === 'string') : [];
}

/** 남은 일수 (없으면 null) */
const left = (d: Date | null, today: Date) => (d ? daysBetween(today, d) : null);

/** 보증·라이선스 만료 30일 이내(지나지 않은 것) 또는 점검 예정 30일 이내(지난 것 포함). 폐기·분실 자산은 제외 */
export function expiringFlags(a: Pick<AssetRow, 'status' | 'warrantyEndDate' | 'licenseExpiryDate' | 'nextInspectionDate'>, today: Date) {
  const active = a.status !== 'DISPOSED' && a.status !== 'LOST';
  const w = left(a.warrantyEndDate, today);
  const l = left(a.licenseExpiryDate, today);
  const i = left(a.nextInspectionDate, today);
  const warranty = active && w != null && w >= 0 && w <= EXPIRING_DAYS;
  const license = active && l != null && l >= 0 && l <= EXPIRING_DAYS;
  const inspection = active && i != null && i <= EXPIRING_DAYS;
  return { warrantyDaysLeft: w, licenseDaysLeft: l, inspectionDaysLeft: i, expiringSoon: warranty || license || inspection, expiring: { warranty, license, inspection } };
}

/**
 * 자산 응답 직렬화. 구입가·장부가액은 assets.cost 권한이 있을 때만 포함한다 (키 자체를 생략).
 * 장부가액은 정액법(@oogam/shared straightLineBookValue)으로 한국 날짜 기준 계산하며 폐기·분실 자산은 0.
 */
export function presentAsset(a: AssetRow, auth: AuthContext, today: Date, users: Map<string, UserRef>) {
  const canCost = auth.permissions.has('assets.cost');
  const life = a.usefulLifeMonths ?? a.category.usefulLifeMonths;
  const cost = a.purchaseCost == null ? null : a.purchaseCost.toFixed(2);
  const bookValue = cost == null
    ? null
    : a.status === 'DISPOSED' || a.status === 'LOST'
      ? '0.00'
      : a.purchaseDate
        ? straightLineBookValue({ cost, purchaseDate: ymd(a.purchaseDate)!, usefulLifeMonths: life, asOf: ymd(today)! })
        : cost;
  return {
    id: a.id,
    tag: a.tag,
    name: a.name,
    categoryId: a.categoryId,
    category: { id: a.category.id, name: a.category.name, code: a.category.code, isSoftware: a.category.isSoftware, fields: categoryFields(a.category.fields) },
    serialNumber: a.serialNumber,
    manufacturer: a.manufacturer,
    model: a.model,
    status: a.status,
    location: a.location,
    clientId: a.clientId,
    client: a.client ? { id: a.client.id, name: a.client.name, deleted: !!a.client.deletedAt } : null,
    assigneeId: a.assigneeId,
    assignee: a.assigneeId ? users.get(a.assigneeId) ?? null : null,
    purchaseDate: ymd(a.purchaseDate),
    vendor: a.vendor,
    ...(canCost ? { purchaseCost: cost, bookValue } : {}),
    usefulLifeMonths: a.usefulLifeMonths,
    effectiveUsefulLifeMonths: life,
    warrantyEndDate: ymd(a.warrantyEndDate),
    licenseExpiryDate: ymd(a.licenseExpiryDate),
    licenseSeats: a.licenseSeats,
    nextInspectionDate: ymd(a.nextInspectionDate),
    notes: a.notes,
    customFields: (a.customFields && typeof a.customFields === 'object' && !Array.isArray(a.customFields) ? a.customFields : {}) as Record<string, unknown>,
    statusReason: a.statusReason,
    disposedAt: a.disposedAt,
    ...expiringFlags(a, today),
    createdById: a.createdById,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** 자산 모듈 공통: 조직 격리 조회·참조 검증·번호 발급 */
@Injectable()
export class AssetsRepository {
  constructor(readonly prisma: PrismaService) {}

  async find(auth: AuthContext, id: string, db: Db = this.prisma): Promise<AssetRow> {
    const a = await db.asset.findFirst({ where: { id, organizationId: auth.organizationId }, include: assetInclude });
    if (!a) throw new NotFoundException('자산을 찾을 수 없습니다.');
    return a;
  }

  async category(auth: AuthContext, id: string, db: Db = this.prisma) {
    const c = await db.assetCategory.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!c) throw new BadRequestException('자산 분류를 찾을 수 없습니다.');
    return c;
  }

  /** 지급 대상은 같은 조직의 재직 중인 활성 사용자여야 한다 */
  async assertMember(auth: AuthContext, userId: string, db: Db = this.prisma) {
    const ok = await db.membership.count({
      where: { organizationId: auth.organizationId, userId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
    });
    if (!ok) throw new BadRequestException('지급할 직원을 찾을 수 없습니다. (재직 중인 활성 계정만 가능)');
  }

  async assertClient(auth: AuthContext, clientId: string | null | undefined, db: Db = this.prisma) {
    if (!clientId) return;
    if (!(await db.client.count({ where: { id: clientId, organizationId: auth.organizationId, deletedAt: null } }))) {
      throw new BadRequestException('거래처를 찾을 수 없습니다.');
    }
  }

  async assertTagFree(auth: AuthContext, tag: string, db: Db = this.prisma) {
    if (await db.asset.count({ where: { organizationId: auth.organizationId, tag } })) throw new ConflictException(`이미 사용 중인 자산 번호입니다: ${tag}`);
  }

  /**
   * 분류 순번을 원자적으로 1 올려 자산 번호를 발급한다 (행 잠금으로 동시 발급 직렬화, 번호 재사용 없음).
   * 직접 입력한 번호와 겹치면 다음 순번으로 건너뛴다.
   */
  async nextTag(db: Prisma.TransactionClient, organizationId: string, categoryId: string): Promise<string> {
    for (let i = 0; i < 1000; i++) {
      const rows = await db.$queryRaw<{ code: string; lastSeq: number }[]>`
        UPDATE asset_categories SET "lastSeq" = "lastSeq" + 1, "updatedAt" = now()
        WHERE id = ${categoryId}::uuid AND "organizationId" = ${organizationId}::uuid
        RETURNING code, "lastSeq"`;
      if (!rows[0]) throw new BadRequestException('자산 분류를 찾을 수 없습니다.');
      const tag = formatTag(rows[0].code, rows[0].lastSeq);
      if (!(await db.asset.count({ where: { organizationId, tag } }))) return tag;
    }
    throw new ConflictException('자산 번호를 발급하지 못했습니다.');
  }

  /** 분류 추가 항목 값 검사·정리 (정의에 없는 키는 버린다) */
  cleanCustomFields(defs: CategoryField[], input: Record<string, unknown> | undefined): Record<string, string | number> | undefined {
    if (input === undefined) return undefined;
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('추가 항목 형식이 올바르지 않습니다.');
    const out: Record<string, string | number> = {};
    for (const f of defs) {
      const v = input[f.key];
      if (v === undefined || v === null || v === '') continue;
      if (f.type === 'number') {
        const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
        if (!Number.isFinite(n)) throw new BadRequestException(`${f.label}은(는) 숫자여야 합니다.`);
        out[f.key] = n;
      } else if (f.type === 'date') {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException(`${f.label}은(는) YYYY-MM-DD 형식이어야 합니다.`);
        out[f.key] = v;
      } else {
        const s = String(v).trim();
        if (s.length > 500) throw new BadRequestException(`${f.label}은(는) 500자 이하여야 합니다.`);
        if (s) out[f.key] = s;
      }
    }
    return out;
  }

  async users(ids: (string | null | undefined)[]): Promise<Map<string, UserRef>> {
    const uniq = [...new Set(ids.filter(Boolean))] as string[];
    if (!uniq.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true, email: true, avatarUrl: true } });
    return new Map(rows.map((u) => [u.id, u]));
  }
}
