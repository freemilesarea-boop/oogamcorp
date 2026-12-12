import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type CertificateType } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { companyInfo, kstToday, memberInfos } from './hr-common';
import type { CertificateQueryDto, IssueCertificateDto } from './hr.dto';

export const CERTIFICATE_LABELS: Record<CertificateType, string> = { EMPLOYMENT: '재직증명서', CAREER: '경력증명서' };

export interface CertificateSnapshot {
  name: string;
  employeeNumber: string | null;
  department: string | null;
  title: string | null;
  hireDate: string | null;
  endDate: string | null;
  duties: string | null;
  organizationName: string;
  legalName: string | null;
  representative: string;
  businessNumber: string | null;
  address: string | null;
  phone: string | null;
}

/** 재직·경력증명서. 발급 번호는 조직·연도별 일련번호(OG-YYYY-0001) */
@Injectable()
export class CertificatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 본인 재직증명서 즉시 발급 (재직 중인 직원만) */
  async issueSelf(auth: AuthContext, purpose: string) {
    return this.issue(auth, { userId: auth.userId, type: 'EMPLOYMENT', purpose }, true);
  }

  async issue(auth: AuthContext, dto: IssueCertificateDto, self = false) {
    const member = (await memberInfos(this.prisma, auth.organizationId, [dto.userId])).get(dto.userId);
    if (!member) throw new BadRequestException('직원을 찾을 수 없습니다.');
    const resigned = member.employmentStatus === 'RESIGNED';
    if (dto.type === 'EMPLOYMENT' && resigned) throw new BadRequestException('퇴사한 직원에게는 재직증명서를 발급할 수 없습니다. 경력증명서를 발급하세요.');
    if (dto.type === 'CAREER' && !resigned) throw new BadRequestException('경력증명서는 퇴사한 직원에게만 발급할 수 있습니다. 재직 중이면 재직증명서를 발급하세요.');
    const company = await companyInfo(this.prisma, auth.organizationId);
    const snapshot: CertificateSnapshot = {
      name: member.name,
      employeeNumber: member.employeeNumber,
      department: member.department,
      title: member.title,
      hireDate: member.hireDate,
      endDate: dto.type === 'CAREER' ? (dto.endDate ?? null) : null,
      duties: dto.type === 'CAREER' ? (dto.duties ?? null) : null,
      organizationName: company.name,
      legalName: company.legalName,
      representative: company.representative,
      businessNumber: company.businessNumber,
      address: company.address,
      phone: company.phone,
    };
    if (snapshot.endDate && snapshot.hireDate && snapshot.endDate < snapshot.hireDate) throw new BadRequestException('퇴사일이 입사일보다 빠릅니다.');

    const year = kstToday().slice(0, 4);
    const prefix = `OG-${year}-`;
    const cert = await this.prisma.$transaction(async (tx) => {
      // 같은 조직의 번호 발급을 직렬화해 일련번호가 겹치지 않게 한다
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`certificate-number:${auth.organizationId}`}))`;
      const last = await tx.certificateIssue.findFirst({
        where: { organizationId: auth.organizationId, number: { startsWith: prefix } },
        orderBy: { number: 'desc' },
        select: { number: true },
      });
      const seq = (last ? Number(last.number.slice(prefix.length)) : 0) + 1;
      return tx.certificateIssue.create({
        data: {
          organizationId: auth.organizationId,
          userId: dto.userId,
          type: dto.type,
          purpose: dto.purpose,
          number: `${prefix}${String(seq).padStart(4, '0')}`,
          issuedById: auth.userId,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
      });
    });
    await this.audit.forUser(auth, 'hr.certificate.issued', { entityType: 'certificate_issue', entityId: cert.id, metadata: { type: cert.type, number: cert.number, userId: dto.userId, self } });
    return this.present(cert);
  }

  private present(c: { id: string; userId: string; type: CertificateType; purpose: string; number: string; issuedAt: Date; issuedById: string; snapshot: Prisma.JsonValue }) {
    return { id: c.id, userId: c.userId, type: c.type, typeLabel: CERTIFICATE_LABELS[c.type], purpose: c.purpose, number: c.number, issuedAt: c.issuedAt, issuedById: c.issuedById, snapshot: c.snapshot as unknown as CertificateSnapshot };
  }

  async mine(auth: AuthContext) {
    const rows = await this.prisma.certificateIssue.findMany({ where: { organizationId: auth.organizationId, userId: auth.userId }, orderBy: { issuedAt: 'desc' }, take: 200 });
    return rows.map((r) => this.present(r));
  }

  async list(auth: AuthContext, q: CertificateQueryDto) {
    const rows = await this.prisma.certificateIssue.findMany({
      where: { organizationId: auth.organizationId, ...(q.userId ? { userId: q.userId } : {}), ...(q.type ? { type: q.type } : {}) },
      orderBy: { issuedAt: 'desc' },
      take: 500,
    });
    return rows.map((r) => this.present(r));
  }

  /** 본인 증명서이거나 employees.manage 권한이 있을 때만 (다른 사람 것은 404) */
  async get(auth: AuthContext, id: string) {
    const c = await this.prisma.certificateIssue.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!c || (c.userId !== auth.userId && !auth.permissions.has('employees.manage'))) throw new NotFoundException('증명서를 찾을 수 없습니다.');
    return this.present(c);
  }
}
