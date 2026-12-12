import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InquiryStatus, NotificationType, Prisma, ResourceType } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { orderByArg, pageArgs, paginated } from '../../common/dto/pagination.dto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { toCsv } from '../crm/crm-utils';
import { InquiryQueryDto, UpdateInquiryDto } from './dto/cms.dto';

type Meta = { ip?: string; userAgent?: string };

export const INQUIRY_STATUS_LABEL: Record<InquiryStatus, string> = {
  NEW: '새 문의', IN_PROGRESS: '확인', RESOLVED: '답변 완료', ARCHIVED: '보관', SPAM: '스팸',
};
const CATEGORY_LABEL: Record<string, string> = { PROJECT: '프로젝트', PARTNERSHIP: '제휴·파트너십', CAREER: '채용', PRESS: '언론', GENERAL: '기타' };

/** 접수 시각 → 한국 시간 문자열 (CSV) */
function kst(d: Date | null | undefined): string {
  if (!d) return '';
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * 문의 접수 (개인정보 포함 → cms.inquiries 권한 전용, 상세 열람·변경·내보내기는 감사 로그).
 * 처리 흐름: 새 문의 → 확인 → 답변 완료 → 보관 (스팸은 별도). 담당자·내부 메모, 거래처(CRM) 등록.
 */
@Injectable()
export class InquiriesService {
  private readonly logger = new Logger(InquiriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  private where(auth: AuthContext, q: InquiryQueryDto): Prisma.ContactInquiryWhereInput {
    const createdAt: Prisma.DateTimeFilter = {};
    if (q.from) createdAt.gte = new Date(`${q.from}T00:00:00+09:00`);
    if (q.to) createdAt.lt = new Date(new Date(`${q.to}T00:00:00+09:00`).getTime() + 86_400_000);
    if ((q.from && Number.isNaN(+createdAt.gte!)) || (q.to && Number.isNaN(+createdAt.lt!))) throw new BadRequestException('날짜가 올바르지 않습니다.');
    const assignee = q.assignee === 'me' ? auth.userId : q.assignee === 'none' ? null : q.assignee;
    return {
      organizationId: auth.organizationId,
      // 기본 목록: 보관·스팸 제외
      ...(q.status === 'ALL' ? {} : q.status ? { status: q.status } : { status: { notIn: ['ARCHIVED', 'SPAM'] as InquiryStatus[] } }),
      ...(q.category ? { category: q.category } : {}),
      ...(q.assignee !== undefined ? { assigneeId: assignee } : {}),
      ...(q.from || q.to ? { createdAt } : {}),
      ...(q.q
        ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { company: { contains: q.q, mode: 'insensitive' } }] }
        : {}),
    };
  }

  private async userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  async list(auth: AuthContext, q: InquiryQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where = this.where(auth, q);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.contactInquiry.findMany({
        where, skip, take,
        orderBy: orderByArg(q, ['createdAt', 'updatedAt', 'status', 'name'] as const, 'createdAt'),
        // 목록에서는 해시·UA·메모·내용 제외
        select: {
          id: true, name: true, email: true, company: true, category: true, status: true, createdAt: true, updatedAt: true, handledById: true,
          assigneeId: true, clientId: true,
        },
      }),
      this.prisma.contactInquiry.count({ where }),
    ]);
    const names = await this.userNames(items.map((i) => i.assigneeId));
    return paginated(
      items.map((i) => ({ ...i, assignee: i.assigneeId ? { id: i.assigneeId, name: names.get(i.assigneeId) ?? '—' } : null })),
      total, page, pageSize,
    );
  }

  private async find(auth: AuthContext, id: string) {
    const inq = await this.prisma.contactInquiry.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!inq) throw new NotFoundException('문의를 찾을 수 없습니다.');
    return inq;
  }

  private async present(inq: Awaited<ReturnType<InquiriesService['find']>>) {
    const names = await this.userNames([inq.handledById, inq.assigneeId]);
    const client = inq.clientId
      ? await this.prisma.client.findFirst({ where: { id: inq.clientId, deletedAt: null }, select: { id: true, name: true } })
      : null;
    return {
      ...inq,
      handledBy: inq.handledById ? { id: inq.handledById, name: names.get(inq.handledById) ?? '—' } : null,
      assignee: inq.assigneeId ? { id: inq.assigneeId, name: names.get(inq.assigneeId) ?? '—' } : null,
      client,
    };
  }

  async get(auth: AuthContext, id: string, meta: Meta) {
    const inq = await this.find(auth, id);
    await this.audit.forUser(auth, 'cms.inquiry.viewed', { entityType: 'contact_inquiry', entityId: id, ...meta });
    return this.present(inq);
  }

  async update(auth: AuthContext, id: string, dto: UpdateInquiryDto, meta: Meta) {
    const before = await this.find(auth, id);
    if (dto.assigneeId) {
      const handlers = await this.handlerIds(auth.organizationId);
      if (!handlers.includes(dto.assigneeId)) throw new BadRequestException('담당자는 문의 관리 권한(cms.inquiries)이 있는 활성 사용자여야 합니다.');
    }
    const inq = await this.prisma.contactInquiry.update({
      where: { id },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.internalNote !== undefined ? { internalNote: dto.internalNote } : {}),
        ...(dto.assigneeId !== undefined ? { assigneeId: dto.assigneeId } : {}),
        handledById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'cms.inquiry.updated', {
      entityType: 'contact_inquiry', entityId: id, ...meta,
      metadata: {
        from: before.status, to: inq.status, noteChanged: dto.internalNote !== undefined,
        ...(dto.assigneeId !== undefined && dto.assigneeId !== before.assigneeId ? { assigneeFrom: before.assigneeId, assigneeTo: dto.assigneeId } : {}),
      },
    });
    // 다른 사람이 나를 담당자로 지정하면 알림 (개인정보 미포함)
    if (dto.assigneeId && dto.assigneeId !== before.assigneeId && dto.assigneeId !== auth.userId) {
      await this.notify
        .send({
          organizationId: auth.organizationId, userIds: [dto.assigneeId], actorId: auth.userId, type: NotificationType.SYSTEM,
          title: '홈페이지 문의 담당자로 지정되었습니다.', body: `분류: ${CATEGORY_LABEL[inq.category] ?? inq.category}`, link: `/admin/cms/inquiries?id=${id}`,
        })
        .catch((e: unknown) => this.logger.error(`담당자 알림 실패: ${(e as Error).message}`));
    }
    return this.present(inq);
  }

  /** 개인정보 파기 요청 대응용 영구 삭제 */
  async remove(auth: AuthContext, id: string, meta: Meta) {
    await this.find(auth, id);
    await this.prisma.contactInquiry.delete({ where: { id } });
    await this.audit.forUser(auth, 'cms.inquiry.deleted', { entityType: 'contact_inquiry', entityId: id, ...meta });
    return { ok: true };
  }

  /** 담당자 후보 (cms.inquiries 보유 활성 사용자) */
  async assignees(auth: AuthContext) {
    const ids = await this.handlerIds(auth.organizationId);
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return users;
  }

  /** CSV 내보내기 (필터 동일, 최대 5,000건). 개인정보 반출이므로 감사 로그 */
  async exportCsv(auth: AuthContext, q: InquiryQueryDto, meta: Meta): Promise<string> {
    const rows = await this.prisma.contactInquiry.findMany({ where: this.where(auth, q), orderBy: { createdAt: 'desc' }, take: 5000 });
    const names = await this.userNames(rows.map((r) => r.assigneeId));
    const header = ['접수 일시', '상태', '유형', '이름', '이메일', '연락처', '회사·소속', '문의 내용', '담당자', '내부 메모', '동의 일시', '동의 안내문 버전', '거래처 등록'];
    const lines = rows.map((r) => [
      kst(r.createdAt), INQUIRY_STATUS_LABEL[r.status], CATEGORY_LABEL[r.category] ?? r.category, r.name, r.email, r.phone, r.company, r.message,
      r.assigneeId ? names.get(r.assigneeId) : '', r.internalNote, kst(r.consentAt), r.consentVersion, r.clientId ? kst(r.convertedAt) : '',
    ]);
    await this.audit.forUser(auth, 'cms.inquiry.exported', { entityType: 'contact_inquiry', ...meta, metadata: { count: rows.length, status: q.status ?? null } });
    return toCsv(header, lines);
  }

  /**
   * "거래처로 등록": 문의자를 CRM 거래처(상태: 잠재 LEAD) + 대표 연락처로 만든다.
   * crm.write 필요 — 백오피스(CRM)가 꺼진 배포에서는 세션에서 crm.* 권한이 제거되므로 자동으로 막힌다.
   */
  async convertToClient(auth: AuthContext, id: string, meta: Meta) {
    if (!auth.permissions.has('crm.write')) throw new ForbiddenException('거래처 등록 권한(crm.write)이 필요합니다.');
    const inq = await this.find(auth, id);
    if (inq.clientId) {
      const existing = await this.prisma.client.findFirst({ where: { id: inq.clientId, organizationId: auth.organizationId, deletedAt: null }, select: { id: true } });
      if (existing) throw new ConflictException('이미 거래처로 등록된 문의입니다.');
    }
    const clientId = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          organizationId: auth.organizationId,
          name: (inq.company || inq.name).slice(0, 200),
          kind: inq.company ? 'OTHER' : 'INDIVIDUAL',
          status: 'LEAD',
          phone: inq.phone,
          email: inq.email,
          ownerId: inq.assigneeId ?? auth.userId,
          tags: ['홈페이지 문의'],
          memo: `홈페이지 문의에서 등록 (${kst(inq.createdAt)} 접수, 유형: ${CATEGORY_LABEL[inq.category] ?? inq.category})`,
          createdById: auth.userId,
        },
      });
      await tx.clientContact.create({ data: { clientId: client.id, name: inq.name.slice(0, 100), phone: inq.phone, email: inq.email, isPrimary: true } });
      await tx.clientActivity.create({
        data: { clientId: client.id, kind: 'NOTE', occurredAt: inq.createdAt, summary: `[홈페이지 문의] ${inq.message}`.slice(0, 2000), authorId: auth.userId },
      });
      await tx.contactInquiry.update({
        where: { id },
        data: { clientId: client.id, convertedAt: new Date(), handledById: auth.userId, ...(inq.status === 'NEW' ? { status: 'IN_PROGRESS' } : {}) },
      });
      await this.audit.forUser(auth, 'crm.client.created', { entityType: 'client', entityId: client.id, metadata: { name: client.name, kind: client.kind, fromInquiry: id } }, tx);
      await this.audit.forUser(auth, 'cms.inquiry.converted', { entityType: 'contact_inquiry', entityId: id, ...meta, metadata: { clientId: client.id } }, tx);
      return client.id;
    });
    return { ...(await this.present(await this.find(auth, id))), clientId };
  }

  /** cms.inquiries 권한 보유자 (역할 권한 ∪ 모듈 단위 명시 부여), 활성 사용자만 */
  async handlerIds(orgId: string): Promise<string[]> {
    const now = new Date();
    const [byRole, grants] = await Promise.all([
      this.prisma.membership.findMany({
        where: {
          organizationId: orgId, employmentStatus: 'ACTIVE', user: { status: 'ACTIVE' },
          role: { permissions: { some: { permission: { key: 'cms.inquiries' } } } },
        },
        select: { userId: true },
      }),
      this.prisma.resourceGrant.findMany({
        where: {
          organizationId: orgId, resourceType: ResourceType.MODULE, resourceId: 'cms.inquiries',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: { userId: true, departmentId: true },
      }),
    ]);
    const deptIds = grants.map((g) => g.departmentId).filter((d): d is string => !!d);
    const byDept = deptIds.length
      ? await this.prisma.membership.findMany({
          where: { organizationId: orgId, departmentId: { in: deptIds }, employmentStatus: 'ACTIVE', user: { status: 'ACTIVE' } },
          select: { userId: true },
        })
      : [];
    const direct = grants.map((g) => g.userId).filter((u): u is string => !!u);
    const all = [...new Set([...byRole.map((m) => m.userId), ...byDept.map((m) => m.userId), ...direct])];
    if (!direct.length) return all;
    // 직접 부여 대상도 활성 사용자만
    const active = await this.prisma.membership.findMany({
      where: { organizationId: orgId, userId: { in: all }, employmentStatus: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: { userId: true },
    });
    return [...new Set(active.map((m) => m.userId))];
  }
}
