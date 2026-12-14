import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AutomationEventsService } from '../automations/automation-events.service';
import { contractPayload } from '../automations/automation-payloads';
import { daysBetween, kstToday, parseDate, toCsv, ymd } from './crm-utils';
import { CrmRepository, type Db, type UserRef } from './crm.repository';
import { ContractQueryDto, CreateContractDto, UpdateContractDto } from './dto/crm.dto';

export const contractInclude = {
  client: { select: { id: true, name: true, kind: true, deletedAt: true } },
  businessUnit: { select: { id: true, name: true, code: true } },
} satisfies Prisma.ContractInclude;

export type ContractRow = Prisma.ContractGetPayload<{ include: typeof contractInclude }>;

export const CONTRACT_STATUS_LABEL = { DRAFT: '작성 중', ACTIVE: '진행 중', EXPIRED: '만료', TERMINATED: '해지' } as const;
export const BILLING_LABEL = { ONE_TIME: '일시', MONTHLY: '월', QUARTERLY: '분기', YEARLY: '연' } as const;

/** 진행 중 + 종료일까지 남은 날 ≤ 알림 기간 (지난 종료일은 만료 처리 대상이라 제외) */
export function isExpiringSoon(c: { status: string; endDate: Date | null; noticeDays: number }, today: Date): boolean {
  if (c.status !== 'ACTIVE' || !c.endDate) return false;
  const left = daysBetween(today, c.endDate);
  return left >= 0 && left <= c.noticeDays;
}

/**
 * 계약 응답 직렬화. 금액(amount)은 crm.contracts.amount 권한이 있을 때만 포함한다 (키 자체를 생략).
 * '만료 임박'(expiringSoon)과 남은 날(daysLeft)은 저장하지 않고 한국 날짜 기준으로 계산한다.
 */
export function presentContract(c: ContractRow, auth: AuthContext, today: Date, users: Map<string, UserRef>) {
  const canAmount = auth.permissions.has('crm.contracts.amount');
  return {
    id: c.id,
    clientId: c.clientId,
    client: { id: c.client.id, name: c.client.name, kind: c.client.kind, deleted: !!c.client.deletedAt },
    title: c.title,
    number: c.number,
    status: c.status,
    startDate: ymd(c.startDate),
    endDate: ymd(c.endDate),
    autoRenew: c.autoRenew,
    noticeDays: c.noticeDays,
    ...(canAmount ? { amount: c.amount == null ? null : c.amount.toFixed(2) } : {}),
    currency: c.currency,
    billingCycle: c.billingCycle,
    businessUnitId: c.businessUnitId,
    businessUnit: c.businessUnit,
    ownerId: c.ownerId,
    owner: c.ownerId ? users.get(c.ownerId) ?? null : null,
    memo: c.memo,
    expiringSoon: isExpiringSoon(c, today),
    daysLeft: c.endDate ? daysBetween(today, c.endDate) : null,
    createdById: c.createdById,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    deletedAt: c.deletedAt,
  };
}

/** 계약 관리 (거래처별 계약, 만료 임박, 소프트 삭제·복원, CSV) */
@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: CrmRepository,
    private readonly audit: AuditService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  async present(auth: AuthContext, rows: ContractRow[]) {
    const users = await this.repo.users(rows.map((r) => r.ownerId));
    const today = kstToday();
    return rows.map((r) => presentContract(r, auth, today, users));
  }

  /** '만료 임박' 계약 ID (종료일 − 알림 기간 ≤ 오늘 ≤ 종료일). 컬럼 간 계산이라 SQL 로 */
  private async expiringIds(organizationId: string): Promise<string[]> {
    const today = ymd(kstToday());
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM contracts
      WHERE "organizationId" = ${organizationId}::uuid
        AND "deletedAt" IS NULL AND "status" = 'ACTIVE' AND "endDate" IS NOT NULL
        AND "endDate" >= ${today}::date
        AND ("endDate" - "noticeDays") <= ${today}::date`;
    return rows.map((r) => r.id);
  }

  private async where(auth: AuthContext, q: ContractQueryDto): Promise<Prisma.ContractWhereInput> {
    const deleted = q.deleted === 'true';
    return {
      organizationId: auth.organizationId,
      deletedAt: deleted ? { not: null } : null,
      // 삭제된 거래처의 계약은 기본 목록에서 숨긴다
      ...(deleted ? {} : { client: { deletedAt: null } }),
      ...(q.status ? { status: q.status } : {}),
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.ownerId ? { ownerId: q.ownerId } : {}),
      ...(q.businessUnitId ? { businessUnitId: q.businessUnitId } : {}),
      ...(q.expiring === 'true' ? { id: { in: await this.expiringIds(auth.organizationId) } } : {}),
      ...(q.q
        ? {
            OR: [
              { title: { contains: q.q, mode: 'insensitive' } },
              { number: { contains: q.q, mode: 'insensitive' } },
              { client: { name: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
  }

  private orderBy(q: ContractQueryDto): Prisma.ContractOrderByWithRelationInput[] {
    const dir = q.order ?? 'desc';
    switch (q.sort) {
      case 'endDate':
        return [{ endDate: { sort: dir, nulls: 'last' } }, { createdAt: 'desc' }];
      case 'startDate':
        return [{ startDate: dir }, { createdAt: 'desc' }];
      case 'title':
        return [{ title: dir }];
      default:
        // 만료 임박 목록은 종료일이 가까운 순
        if (q.expiring === 'true') return [{ endDate: { sort: 'asc', nulls: 'last' } }];
        return [{ createdAt: dir }];
    }
  }

  async list(auth: AuthContext, q: ContractQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where = await this.where(auth, q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.contract.findMany({ where, skip, take, orderBy: this.orderBy(q), include: contractInclude }),
      this.prisma.contract.count({ where }),
    ]);
    return paginated(await this.present(auth, rows), total, page, pageSize);
  }

  private async find(auth: AuthContext, id: string, opts: { deleted?: boolean } = {}, db: Db = this.prisma) {
    const c = await db.contract.findFirst({
      where: { id, organizationId: auth.organizationId, ...(opts.deleted ? {} : { deletedAt: null }) },
      include: contractInclude,
    });
    if (!c) throw new NotFoundException('계약을 찾을 수 없습니다.');
    return c;
  }

  async get(auth: AuthContext, id: string) {
    const c = await this.find(auth, id, { deleted: true });
    const [presented] = await this.present(auth, [c]);
    const files = await this.prisma.file.findMany({
      where: { organizationId: auth.organizationId, targetType: 'CONTRACT', targetId: id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, originalName: true, mimeType: true, size: true, scanStatus: true, uploadedById: true, createdAt: true },
    });
    const creator = (await this.repo.users([c.createdById])).get(c.createdById) ?? null;
    return {
      ...presented,
      createdBy: creator,
      files: files.map((f) => ({ ...f, url: `/api/v1/files/${f.id}/download`, downloadable: !['PENDING', 'ERROR', 'INFECTED'].includes(f.scanStatus) })),
    };
  }

  private assertAmountAllowed(auth: AuthContext, dto: { amount?: string | null }) {
    if (dto.amount !== undefined && !auth.permissions.has('crm.contracts.amount')) {
      throw new ForbiddenException('계약 금액을 입력할 권한이 없습니다.');
    }
  }

  private async assertClient(auth: AuthContext, clientId: string, db: Db = this.prisma) {
    if (!(await db.client.count({ where: { id: clientId, organizationId: auth.organizationId, deletedAt: null } }))) {
      throw new BadRequestException('거래처를 찾을 수 없습니다.');
    }
  }

  private dates(start: Date, end: Date | null) {
    if (end && end < start) throw new BadRequestException('종료일은 시작일 이후여야 합니다.');
  }

  /**
   * 조직별 연도 순번 계약 번호 CT-YYYY-NNNN (한국 날짜 기준 연도).
   * 삭제된 계약 번호도 재사용하지 않는다. 동시 생성 충돌은 (organizationId, number) 고유 제약 → 재시도.
   */
  private async nextNumber(db: Db, organizationId: string): Promise<string> {
    const prefix = `CT-${kstToday().getUTCFullYear()}-`;
    const rows = await db.$queryRaw<{ n: number | null }[]>`
      SELECT MAX(CAST(SUBSTRING("number" FROM ${prefix.length + 1}::int) AS INTEGER)) AS n
      FROM contracts
      WHERE "organizationId" = ${organizationId}::uuid
        AND "number" LIKE ${prefix + '%'}
        AND SUBSTRING("number" FROM ${prefix.length + 1}::int) ~ '^[0-9]{1,9}$'`;
    return `${prefix}${String(Number(rows[0]?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  private async assertNumberFree(auth: AuthContext, number: string, exceptId?: string) {
    const dup = await this.prisma.contract.count({ where: { organizationId: auth.organizationId, number, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (dup) throw new ConflictException('이미 사용 중인 계약 번호입니다.');
  }

  async create(auth: AuthContext, dto: CreateContractDto) {
    this.assertAmountAllowed(auth, dto);
    await this.assertClient(auth, dto.clientId);
    await this.repo.assertOwner(auth, dto.ownerId);
    await this.repo.assertBusinessUnit(auth, dto.businessUnitId);
    const startDate = parseDate(dto.startDate, '시작일');
    const endDate = dto.endDate ? parseDate(dto.endDate, '종료일') : null;
    this.dates(startDate, endDate);
    if (dto.number) await this.assertNumberFree(auth, dto.number);

    for (let attempt = 0; ; attempt++) {
      try {
        const id = await this.prisma.$transaction(async (tx) => {
          const number = dto.number || (await this.nextNumber(tx, auth.organizationId));
          const c = await tx.contract.create({
            data: {
              organizationId: auth.organizationId,
              clientId: dto.clientId,
              title: dto.title,
              number,
              status: dto.status ?? 'DRAFT',
              startDate,
              endDate,
              autoRenew: dto.autoRenew ?? false,
              noticeDays: dto.noticeDays ?? 30,
              amount: dto.amount ?? null,
              currency: dto.currency ?? 'KRW',
              billingCycle: dto.billingCycle ?? null,
              businessUnitId: dto.businessUnitId ?? null,
              ownerId: dto.ownerId ?? null,
              memo: dto.memo ?? null,
              createdById: auth.userId,
            },
          });
          await this.audit.forUser(auth, 'crm.contract.created', { entityType: 'contract', entityId: c.id, metadata: { clientId: c.clientId, number, title: c.title } }, tx);
          return c.id;
        });
        const out = await this.get(auth, id);
        if (out.status === 'ACTIVE') this.automation?.emit(auth.organizationId, 'crm.contract_signed', contractPayload(out), auth.userId);
        return out;
      } catch (e) {
        // 자동 번호가 동시에 같은 값으로 발급된 경우만 재시도
        if (!dto.number && attempt < 4 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
  }

  async update(auth: AuthContext, id: string, dto: UpdateContractDto) {
    this.assertAmountAllowed(auth, dto);
    const before = await this.find(auth, id);
    if (dto.clientId && dto.clientId !== before.clientId) await this.assertClient(auth, dto.clientId);
    await this.repo.assertOwner(auth, dto.ownerId);
    await this.repo.assertBusinessUnit(auth, dto.businessUnitId);
    const startDate = dto.startDate ? parseDate(dto.startDate, '시작일') : before.startDate;
    const endDate = dto.endDate === undefined ? before.endDate : dto.endDate ? parseDate(dto.endDate, '종료일') : null;
    this.dates(startDate, endDate);
    if (dto.number && dto.number !== before.number) await this.assertNumberFree(auth, dto.number, id);
    const data: Prisma.ContractUncheckedUpdateInput = {
      clientId: dto.clientId,
      title: dto.title,
      // 번호를 비우면 기존 번호 유지 (번호 없는 계약은 만들지 않는다)
      number: dto.number || undefined,
      status: dto.status,
      startDate: dto.startDate ? startDate : undefined,
      endDate: dto.endDate === undefined ? undefined : endDate,
      autoRenew: dto.autoRenew,
      noticeDays: dto.noticeDays,
      amount: dto.amount,
      currency: dto.currency,
      billingCycle: dto.billingCycle,
      businessUnitId: dto.businessUnitId,
      ownerId: dto.ownerId,
      memo: dto.memo,
    };
    const changed = Object.entries(data).filter(([, v]) => v !== undefined).map(([k]) => k);
    await this.prisma.$transaction(async (tx) => {
      await tx.contract.update({ where: { id }, data });
      await this.audit.forUser(auth, 'crm.contract.updated', {
        entityType: 'contract', entityId: id,
        metadata: { fields: changed, ...(dto.status && dto.status !== before.status ? { status: { from: before.status, to: dto.status } } : {}) },
      }, tx);
    });
    const out = await this.get(auth, id);
    if (dto.status === 'ACTIVE' && before.status !== 'ACTIVE') this.automation?.emit(auth.organizationId, 'crm.contract_signed', contractPayload(out), auth.userId);
    return out;
  }

  async remove(auth: AuthContext, id: string) {
    const c = await this.find(auth, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.contract.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.forUser(auth, 'crm.contract.deleted', { entityType: 'contract', entityId: id, metadata: { number: c.number, title: c.title } }, tx);
    });
    return { ok: true };
  }

  async restore(auth: AuthContext, id: string) {
    const c = await this.prisma.contract.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: { not: null } }, include: contractInclude });
    if (!c) throw new NotFoundException('삭제된 계약을 찾을 수 없습니다.');
    if (c.client.deletedAt) throw new ConflictException('거래처가 삭제되어 있습니다. 거래처를 먼저 복원하세요.');
    await this.prisma.$transaction(async (tx) => {
      await tx.contract.update({ where: { id }, data: { deletedAt: null } });
      await this.audit.forUser(auth, 'crm.contract.restored', { entityType: 'contract', entityId: id, metadata: { number: c.number } }, tx);
    });
    return this.get(auth, id);
  }

  /** 계약 CSV (목록과 같은 필터, 최대 10,000건). 금액 열은 금액 열람 권한이 있을 때만 */
  async exportCsv(auth: AuthContext, q: ContractQueryDto): Promise<string> {
    const rows = await this.prisma.contract.findMany({ where: await this.where(auth, q), orderBy: this.orderBy(q), include: contractInclude, take: 10_000 });
    const items = await this.present(auth, rows);
    const canAmount = auth.permissions.has('crm.contracts.amount');
    const header = ['계약 번호', '계약명', '거래처', '상태', '만료 임박', '시작일', '종료일', '남은 날', '자동 갱신', '알림(일 전)',
      ...(canAmount ? ['금액', '통화'] : []), '청구 주기', '사업 구분', '담당자', '메모'];
    const lines = items.map((c) => [
      c.number, c.title, c.client.name, CONTRACT_STATUS_LABEL[c.status], c.expiringSoon ? '예' : '', c.startDate, c.endDate, c.daysLeft,
      c.autoRenew ? '예' : '아니오', c.noticeDays,
      ...(canAmount ? [(c as { amount?: string | null }).amount, c.currency] : []),
      c.billingCycle ? BILLING_LABEL[c.billingCycle] : '', c.businessUnit?.name, c.owner?.name, c.memo,
    ]);
    await this.audit.forUser(auth, 'crm.contract.exported', { metadata: { count: rows.length, amount: canAmount } });
    return toCsv(header, lines);
  }
}
