import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { fromMinor, toMinor } from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { orderByArg, pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AutomationEventsService } from '../automations/automation-events.service';
import { contractInclude, ContractsService } from './contracts.service';
import { formatBusinessNumber, normalizeBusinessNumber, normalizeTags, toCsv } from './crm-utils';
import { CrmRepository, type Db } from './crm.repository';
import {
  ActivityQueryDto, ClientOptionsQueryDto, ClientQueryDto, CreateActivityDto, CreateClientDto, CreateContactDto, UpdateClientDto, UpdateContactDto,
} from './dto/crm.dto';

const clientInclude = {
  businessUnit: { select: { id: true, name: true, code: true } },
  parent: { select: { id: true, name: true, kind: true, deletedAt: true } },
  _count: {
    select: {
      contracts: { where: { deletedAt: null } },
      children: { where: { deletedAt: null } },
    },
  },
} satisfies Prisma.ClientInclude;

type ClientRow = Prisma.ClientGetPayload<{ include: typeof clientInclude }>;

export const CLIENT_KIND_LABEL = { STORE: '매장', FRANCHISE_HQ: '가맹본사', PARTNER: '파트너', VENDOR: '공급처', INDIVIDUAL: '개인', OTHER: '기타' } as const;
export const CLIENT_STATUS_LABEL = { LEAD: '잠재', ACTIVE: '거래 중', PAUSED: '일시 중단', ENDED: '거래 종료' } as const;

/** 거래처 · 담당자 연락처 · 응대 기록 */
@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: CrmRepository,
    private readonly contracts: ContractsService,
    private readonly audit: AuditService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  private async present(rows: ClientRow[]) {
    const users = await this.repo.users(rows.map((r) => r.ownerId));
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      status: c.status,
      businessNumber: c.businessNumber,
      businessNumberDisplay: formatBusinessNumber(c.businessNumber),
      representative: c.representative,
      phone: c.phone,
      email: c.email,
      address: c.address,
      website: c.website,
      businessUnitId: c.businessUnitId,
      businessUnit: c.businessUnit,
      ownerId: c.ownerId,
      owner: c.ownerId ? users.get(c.ownerId) ?? null : null,
      tags: c.tags,
      memo: c.memo,
      parentId: c.parentId,
      parent: c.parent ? { id: c.parent.id, name: c.parent.name, kind: c.parent.kind, deleted: !!c.parent.deletedAt } : null,
      contractsCount: c._count.contracts,
      childrenCount: c._count.children,
      createdById: c.createdById,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      deletedAt: c.deletedAt,
    }));
  }

  private where(auth: AuthContext, q: ClientQueryDto): Prisma.ClientWhereInput {
    const digits = q.q?.replace(/[\s-]/g, '');
    return {
      organizationId: auth.organizationId,
      deletedAt: q.deleted === 'true' ? { not: null } : null,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.ownerId ? { ownerId: q.ownerId } : {}),
      ...(q.parentId ? { parentId: q.parentId } : {}),
      ...(q.businessUnitId ? { businessUnitId: q.businessUnitId } : {}),
      ...(q.tag ? { tags: { has: q.tag.trim().replace(/^#/, '') } } : {}),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { representative: { contains: q.q, mode: 'insensitive' } },
              { phone: { contains: q.q } },
              { email: { contains: q.q, mode: 'insensitive' } },
              ...(digits && /^\d{3,10}$/.test(digits) ? [{ businessNumber: { contains: digits } }] : []),
              { contacts: { some: { name: { contains: q.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
  }

  private orderBy(q: ClientQueryDto) {
    return [orderByArg(q, ['name', 'createdAt', 'updatedAt', 'status', 'kind'] as const, 'updatedAt'), { id: 'asc' as const }];
  }

  async list(auth: AuthContext, q: ClientQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where = this.where(auth, q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({ where, skip, take, orderBy: this.orderBy(q), include: clientInclude }),
      this.prisma.client.count({ where }),
    ]);
    return paginated(await this.present(rows), total, page, pageSize);
  }

  /** 선택 상자용 (이름·종류만) */
  async options(auth: AuthContext, q: ClientOptionsQueryDto) {
    return this.prisma.client.findMany({
      where: {
        organizationId: auth.organizationId,
        deletedAt: null,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
      take: 200,
      select: { id: true, name: true, kind: true, status: true },
    });
  }

  /** 사업 구분 선택 목록 (재무 권한 없이도 거래처·계약에 지정할 수 있도록 이름만) */
  businessUnits(auth: AuthContext) {
    return this.prisma.businessUnit.findMany({
      where: { organizationId: auth.organizationId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true },
    });
  }

  /** 사용 중인 태그 목록 (필터용) */
  async tags(auth: AuthContext) {
    const rows = await this.prisma.$queryRaw<{ tag: string; n: bigint }[]>`
      SELECT t AS tag, COUNT(*) AS n FROM clients, unnest("tags") AS t
      WHERE "organizationId" = ${auth.organizationId}::uuid AND "deletedAt" IS NULL
      GROUP BY t ORDER BY n DESC, t ASC LIMIT 100`;
    return rows.map((r) => ({ tag: r.tag, count: Number(r.n) }));
  }

  private async find(auth: AuthContext, id: string, opts: { deleted?: boolean } = {}, db: Db = this.prisma) {
    const c = await db.client.findFirst({ where: { id, organizationId: auth.organizationId, ...(opts.deleted ? {} : { deletedAt: null }) }, include: clientInclude });
    if (!c) throw new NotFoundException('거래처를 찾을 수 없습니다.');
    return c;
  }

  async get(auth: AuthContext, id: string) {
    const c = await this.find(auth, id, { deleted: true });
    const [client] = await this.present([c]);
    const [contacts, activities, activityTotal, contractRows, children] = await Promise.all([
      this.prisma.clientContact.findMany({ where: { clientId: id }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }),
      this.prisma.clientActivity.findMany({ where: { clientId: id }, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }], take: 20 }),
      this.prisma.clientActivity.count({ where: { clientId: id } }),
      this.prisma.contract.findMany({ where: { clientId: id, organizationId: auth.organizationId, deletedAt: null }, include: contractInclude, orderBy: [{ startDate: 'desc' }] }),
      this.prisma.client.findMany({
        where: { parentId: id, organizationId: auth.organizationId, deletedAt: null },
        orderBy: { name: 'asc' },
        take: 200,
        select: { id: true, name: true, kind: true, status: true, phone: true, address: true },
      }),
    ]);
    const authors = await this.repo.users(activities.map((a) => a.authorId));
    return {
      ...client,
      contacts,
      activities: activities.map((a) => ({ ...a, author: authors.get(a.authorId) ?? null })),
      activityTotal,
      contracts: await this.contracts.present(auth, contractRows),
      children,
      ...(auth.permissions.has('finance.read') ? { finance: await this.linkedTransactions(auth, id) } : {}),
    };
  }

  /** 연결된 재무 거래 (finance.read 권한자만) — 반려 제외 합계, 문자열 Decimal 연산 */
  private async linkedTransactions(auth: AuthContext, clientId: string) {
    const where: Prisma.FinancialTransactionWhereInput = { organizationId: auth.organizationId, clientId, deletedAt: null };
    const [items, sums, count] = await Promise.all([
      this.prisma.financialTransaction.findMany({
        where, orderBy: [{ txDate: 'desc' }, { createdAt: 'desc' }], take: 20,
        select: { id: true, txDate: true, type: true, status: true, description: true, totalAmount: true, currency: true },
      }),
      this.prisma.financialTransaction.groupBy({ by: ['type'], where: { ...where, status: { not: 'REJECTED' } }, _sum: { totalAmount: true }, orderBy: { type: 'asc' } }),
      this.prisma.financialTransaction.count({ where }),
    ]);
    let revenue = 0n;
    let expense = 0n;
    for (const s of sums) {
      const v = toMinor((s._sum?.totalAmount ?? new Prisma.Decimal(0)).toFixed(2));
      if (s.type === 'REVENUE') revenue += v;
      else expense += v;
    }
    return {
      count,
      revenue: fromMinor(revenue),
      expense: fromMinor(expense),
      net: fromMinor(revenue - expense),
      items: items.map((t) => ({ ...t, txDate: t.txDate.toISOString().slice(0, 10), totalAmount: t.totalAmount.toFixed(2) })),
    };
  }

  // ───────────── 등록·수정 ─────────────

  private async assertBusinessNumberFree(auth: AuthContext, bn: string | null | undefined, exceptId?: string) {
    if (!bn) return;
    const dup = await this.prisma.client.findFirst({
      where: { organizationId: auth.organizationId, businessNumber: bn, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    if (dup) throw new ConflictException(`이미 등록된 사업자등록번호입니다. (${dup.name})`);
  }

  /** 상위 거래처: 같은 조직·삭제되지 않음·자기 자신/하위로 순환 금지 */
  private async assertParent(auth: AuthContext, parentId: string | null | undefined, selfId?: string) {
    if (!parentId) return;
    if (parentId === selfId) throw new BadRequestException('자기 자신을 상위 거래처로 지정할 수 없습니다.');
    let cur: string | null = parentId;
    for (let depth = 0; cur && depth < 20; depth++) {
      const p: { id: string; parentId: string | null } | null = await this.prisma.client.findFirst({
        where: { id: cur, organizationId: auth.organizationId, ...(depth === 0 ? { deletedAt: null } : {}) },
        select: { id: true, parentId: true },
      });
      if (!p) {
        if (depth === 0) throw new BadRequestException('상위 거래처를 찾을 수 없습니다.');
        break;
      }
      if (selfId && p.parentId === selfId) throw new BadRequestException('하위 거래처를 상위 거래처로 지정할 수 없습니다.');
      cur = p.parentId;
    }
  }

  async create(auth: AuthContext, dto: CreateClientDto) {
    const businessNumber = normalizeBusinessNumber(dto.businessNumber) ?? null;
    await this.assertBusinessNumberFree(auth, businessNumber);
    await this.repo.assertOwner(auth, dto.ownerId);
    await this.repo.assertBusinessUnit(auth, dto.businessUnitId);
    await this.assertParent(auth, dto.parentId);
    const created = await this.prisma.$transaction(async (tx) => {
      const c = await tx.client.create({
        data: {
          organizationId: auth.organizationId,
          name: dto.name,
          kind: dto.kind ?? 'STORE',
          status: dto.status ?? 'ACTIVE',
          businessNumber,
          representative: dto.representative ?? null,
          phone: dto.phone ?? null,
          email: dto.email ?? null,
          address: dto.address ?? null,
          website: dto.website ?? null,
          businessUnitId: dto.businessUnitId ?? null,
          ownerId: dto.ownerId ?? null,
          tags: normalizeTags(dto.tags) ?? [],
          memo: dto.memo ?? null,
          parentId: dto.parentId ?? null,
          createdById: auth.userId,
        },
      });
      await this.audit.forUser(auth, 'crm.client.created', { entityType: 'client', entityId: c.id, metadata: { name: c.name, kind: c.kind } }, tx);
      return c;
    });
    this.automation?.emit(auth.organizationId, 'crm.client_created', { clientId: created.id, name: created.name, kind: created.kind, ownerId: created.ownerId, creatorId: auth.userId }, auth.userId);
    return this.get(auth, created.id);
  }

  async update(auth: AuthContext, id: string, dto: UpdateClientDto) {
    await this.find(auth, id);
    const businessNumber = normalizeBusinessNumber(dto.businessNumber);
    await this.assertBusinessNumberFree(auth, businessNumber, id);
    await this.repo.assertOwner(auth, dto.ownerId);
    await this.repo.assertBusinessUnit(auth, dto.businessUnitId);
    await this.assertParent(auth, dto.parentId, id);
    const data: Prisma.ClientUncheckedUpdateInput = {
      name: dto.name,
      kind: dto.kind,
      status: dto.status,
      businessNumber,
      representative: dto.representative,
      phone: dto.phone,
      email: dto.email,
      address: dto.address,
      website: dto.website,
      businessUnitId: dto.businessUnitId,
      ownerId: dto.ownerId,
      tags: normalizeTags(dto.tags),
      memo: dto.memo,
      parentId: dto.parentId,
    };
    const fields = Object.entries(data).filter(([, v]) => v !== undefined).map(([k]) => k);
    await this.prisma.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data });
      await this.audit.forUser(auth, 'crm.client.updated', { entityType: 'client', entityId: id, metadata: { fields } }, tx);
    });
    return this.get(auth, id);
  }

  async remove(auth: AuthContext, id: string) {
    const c = await this.find(auth, id);
    const active = await this.prisma.contract.count({ where: { clientId: id, deletedAt: null, status: 'ACTIVE' } });
    if (active) throw new ConflictException(`진행 중인 계약 ${active}건이 있어 삭제할 수 없습니다. 계약을 먼저 해지하거나 삭제하세요.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.forUser(auth, 'crm.client.deleted', { entityType: 'client', entityId: id, metadata: { name: c.name } }, tx);
    });
    return { ok: true };
  }

  async restore(auth: AuthContext, id: string) {
    const c = await this.prisma.client.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: { not: null } } });
    if (!c) throw new NotFoundException('삭제된 거래처를 찾을 수 없습니다.');
    await this.assertBusinessNumberFree(auth, c.businessNumber, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data: { deletedAt: null } });
      await this.audit.forUser(auth, 'crm.client.restored', { entityType: 'client', entityId: id, metadata: { name: c.name } }, tx);
    });
    return this.get(auth, id);
  }

  // ───────────── 담당자 연락처 ─────────────

  private async contact(auth: AuthContext, clientId: string, contactId: string) {
    const ct = await this.prisma.clientContact.findFirst({ where: { id: contactId, clientId, client: { organizationId: auth.organizationId, deletedAt: null } } });
    if (!ct) throw new NotFoundException('연락처를 찾을 수 없습니다.');
    return ct;
  }

  async addContact(auth: AuthContext, clientId: string, dto: CreateContactDto) {
    await this.find(auth, clientId);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) await tx.clientContact.updateMany({ where: { clientId, isPrimary: true }, data: { isPrimary: false } });
      const ct = await tx.clientContact.create({
        data: { clientId, name: dto.name, title: dto.title ?? null, phone: dto.phone ?? null, email: dto.email ?? null, isPrimary: dto.isPrimary ?? false, memo: dto.memo ?? null },
      });
      await this.audit.forUser(auth, 'crm.contact.created', { entityType: 'client', entityId: clientId, metadata: { contactId: ct.id, name: ct.name } }, tx);
      return ct;
    });
  }

  async updateContact(auth: AuthContext, clientId: string, contactId: string, dto: UpdateContactDto) {
    await this.contact(auth, clientId, contactId);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) await tx.clientContact.updateMany({ where: { clientId, isPrimary: true, id: { not: contactId } }, data: { isPrimary: false } });
      const ct = await tx.clientContact.update({
        where: { id: contactId },
        data: { name: dto.name, title: dto.title, phone: dto.phone, email: dto.email, isPrimary: dto.isPrimary, memo: dto.memo },
      });
      await this.audit.forUser(auth, 'crm.contact.updated', { entityType: 'client', entityId: clientId, metadata: { contactId } }, tx);
      return ct;
    });
  }

  async removeContact(auth: AuthContext, clientId: string, contactId: string) {
    const ct = await this.contact(auth, clientId, contactId);
    await this.prisma.$transaction(async (tx) => {
      await tx.clientContact.delete({ where: { id: contactId } });
      await this.audit.forUser(auth, 'crm.contact.deleted', { entityType: 'client', entityId: clientId, metadata: { contactId, name: ct.name } }, tx);
    });
    return { ok: true };
  }

  // ───────────── 응대 기록 ─────────────

  async listActivities(auth: AuthContext, clientId: string, q: ActivityQueryDto) {
    await this.find(auth, clientId, { deleted: true });
    const { skip, take, page, pageSize } = pageArgs(q);
    const where: Prisma.ClientActivityWhereInput = { clientId, ...(q.kind ? { kind: q.kind } : {}) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientActivity.findMany({ where, skip, take, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.clientActivity.count({ where }),
    ]);
    const authors = await this.repo.users(rows.map((a) => a.authorId));
    return paginated(rows.map((a) => ({ ...a, author: authors.get(a.authorId) ?? null })), total, page, pageSize);
  }

  async addActivity(auth: AuthContext, clientId: string, dto: CreateActivityDto) {
    await this.find(auth, clientId);
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) throw new BadRequestException('일시가 올바르지 않습니다.');
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.clientActivity.create({ data: { clientId, kind: dto.kind, occurredAt, summary: dto.summary.trim(), authorId: auth.userId } });
      await this.audit.forUser(auth, 'crm.activity.created', { entityType: 'client', entityId: clientId, metadata: { activityId: a.id, kind: a.kind } }, tx);
      const author = (await this.repo.users([auth.userId])).get(auth.userId) ?? null;
      return { ...a, author };
    });
  }

  /** 응대 기록 삭제: 작성자 본인만 */
  async removeActivity(auth: AuthContext, clientId: string, activityId: string) {
    const a = await this.prisma.clientActivity.findFirst({ where: { id: activityId, clientId, client: { organizationId: auth.organizationId, deletedAt: null } } });
    if (!a) throw new NotFoundException('응대 기록을 찾을 수 없습니다.');
    if (a.authorId !== auth.userId) throw new ForbiddenException('본인이 작성한 기록만 삭제할 수 있습니다.');
    await this.prisma.$transaction(async (tx) => {
      await tx.clientActivity.delete({ where: { id: activityId } });
      await this.audit.forUser(auth, 'crm.activity.deleted', { entityType: 'client', entityId: clientId, metadata: { activityId, kind: a.kind } }, tx);
    });
    return { ok: true };
  }

  // ───────────── CSV ─────────────

  /** 거래처 CSV (목록과 같은 필터, 최대 10,000건) */
  async exportCsv(auth: AuthContext, q: ClientQueryDto): Promise<string> {
    const rows = await this.prisma.client.findMany({ where: this.where(auth, q), orderBy: this.orderBy(q), include: clientInclude, take: 10_000 });
    const items = await this.present(rows);
    const primary = await this.prisma.clientContact.findMany({ where: { clientId: { in: items.map((i) => i.id) }, isPrimary: true }, select: { clientId: true, name: true, phone: true } });
    const pc = new Map(primary.map((p) => [p.clientId, p]));
    const header = ['거래처명', '종류', '상태', '사업자등록번호', '대표자', '전화', '이메일', '주소', '웹사이트', '사업 구분', '담당자', '상위 거래처', '대표 연락처', '연락처 전화', '태그', '계약 수', '메모', '등록일'];
    const lines = items.map((c) => [
      c.name, CLIENT_KIND_LABEL[c.kind], CLIENT_STATUS_LABEL[c.status], c.businessNumberDisplay, c.representative, c.phone, c.email, c.address, c.website,
      c.businessUnit?.name, c.owner?.name, c.parent?.name, pc.get(c.id)?.name, pc.get(c.id)?.phone, c.tags.join(' '), c.contractsCount, c.memo,
      c.createdAt.toISOString().slice(0, 10),
    ]);
    await this.audit.forUser(auth, 'crm.client.exported', { metadata: { count: rows.length } });
    return toCsv(header, lines);
  }
}
