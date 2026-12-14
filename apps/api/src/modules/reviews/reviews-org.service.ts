import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface PersonLite {
  id: string;
  name: string;
  email: string;
  title: string | null;
  department: string | null;
  departmentId: string | null;
}

interface DeptLite { id: string; parentId: string | null; managerId: string | null }

/**
 * 조직 관계 (인사 모듈과 같은 기준: 부서의 managerId = 부서장).
 * - 직원의 매니저 = 소속 부서의 부서장. 본인이 부서장이면 상위 부서로 올라가며 처음 만나는 다른 부서장.
 * - 팀원(직속) = 매니저가 나인 사람.
 */
@Injectable()
export class ReviewsOrgService {
  constructor(private readonly prisma: PrismaService) {}

  /** 재직 중(퇴사 아님·활성 계정) 조직 구성원인지 */
  async isActiveMember(organizationId: string, userId: string): Promise<boolean> {
    return (await this.prisma.membership.count({
      where: { organizationId, userId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
    })) > 0;
  }

  async activeMemberIds(organizationId: string, userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.prisma.membership.findMany({
      where: { organizationId, userId: { in: userIds }, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  private async departments(organizationId: string): Promise<Map<string, DeptLite>> {
    const rows = await this.prisma.department.findMany({ where: { organizationId, deletedAt: null }, select: { id: true, parentId: true, managerId: true } });
    return new Map(rows.map((d) => [d.id, d]));
  }

  private static resolveManager(depts: Map<string, DeptLite>, userId: string, departmentId: string | null): string | null {
    let d = departmentId ? depts.get(departmentId) : undefined;
    for (let i = 0; d && i < 20; i++) {
      if (d.managerId && d.managerId !== userId) return d.managerId;
      d = d.parentId ? depts.get(d.parentId) : undefined;
    }
    return null;
  }

  /** 여러 직원의 매니저를 한 번에 (userId → managerId|null) */
  async managersOf(organizationId: string, userIds: string[]): Promise<Map<string, string | null>> {
    if (!userIds.length) return new Map();
    const [depts, ms] = await Promise.all([
      this.departments(organizationId),
      this.prisma.membership.findMany({ where: { organizationId, userId: { in: userIds } }, select: { userId: true, departmentId: true } }),
    ]);
    const out = new Map<string, string | null>(userIds.map((id) => [id, null]));
    for (const m of ms) out.set(m.userId, ReviewsOrgService.resolveManager(depts, m.userId, m.departmentId));
    return out;
  }

  async managerOf(organizationId: string, userId: string): Promise<string | null> {
    return (await this.managersOf(organizationId, [userId])).get(userId) ?? null;
  }

  /** 매니저가 나인 재직 구성원 */
  async reportsOf(organizationId: string, managerId: string): Promise<string[]> {
    const depts = await this.departments(organizationId);
    const ms = await this.prisma.membership.findMany({
      where: { organizationId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null }, userId: { not: managerId } },
      select: { userId: true, departmentId: true },
    });
    return ms.filter((m) => ReviewsOrgService.resolveManager(depts, m.userId, m.departmentId) === managerId).map((m) => m.userId);
  }

  /** 두 사람이 매니저-팀원 관계면 { managerId, reportId }, 아니면 null */
  async relationship(organizationId: string, a: string, b: string): Promise<{ managerId: string; reportId: string } | null> {
    const m = await this.managersOf(organizationId, [a, b]);
    if (m.get(b) === a) return { managerId: a, reportId: b };
    if (m.get(a) === b) return { managerId: b, reportId: a };
    return null;
  }

  async people(organizationId: string, userIds: (string | null | undefined)[]): Promise<Map<string, PersonLite>> {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (!ids.length) return new Map();
    const rows = await this.prisma.membership.findMany({
      where: { organizationId, userId: { in: ids } },
      select: { userId: true, title: true, departmentId: true, department: { select: { name: true } }, user: { select: { name: true, email: true } } },
    });
    return new Map(rows.map((r) => [r.userId, { id: r.userId, name: r.user.name, email: r.user.email, title: r.title, department: r.department?.name ?? null, departmentId: r.departmentId }]));
  }

  /** 특정 권한 보유자 (역할 기준, 재직자) */
  async holdersOf(organizationId: string, permission: string): Promise<string[]> {
    const rows = await this.prisma.membership.findMany({
      where: {
        organizationId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null },
        role: { permissions: { some: { permission: { key: permission } } } },
      },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }
}
