import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { normalizePolicy, type AttendancePolicy } from './attendance-rules';

export const POLICY_KEY = 'attendance.policy';

export interface MemberLite {
  userId: string;
  name: string;
  email: string;
  title: string | null;
  department: string | null;
  roleKey: string;
  hireDate: string | null;
}

/**
 * 근태·휴가 열람 범위.
 * - 본인: 언제나
 * - attendance.manage 보유자(기본: 대표·경영진): 전 직원
 * - 부서장(부서의 managerId): 그 부서 구성원
 */
@Injectable()
export class AttendanceScope {
  constructor(private readonly prisma: PrismaService) {}

  isManager(auth: AuthContext): boolean {
    return auth.permissions.has('attendance.manage');
  }

  /** 본인 외에 볼 수 있는 직원: 'all' 또는 userId 집합 */
  async scope(auth: AuthContext): Promise<'all' | Set<string>> {
    if (this.isManager(auth)) return 'all';
    const depts = await this.prisma.department.findMany({
      where: { organizationId: auth.organizationId, managerId: auth.userId, deletedAt: null },
      select: { id: true },
    });
    if (!depts.length) return new Set();
    const ms = await this.prisma.membership.findMany({
      where: { organizationId: auth.organizationId, departmentId: { in: depts.map((d) => d.id) } },
      select: { userId: true },
    });
    return new Set(ms.map((m) => m.userId).filter((id) => id !== auth.userId));
  }

  async canView(auth: AuthContext, userId: string): Promise<boolean> {
    if (userId === auth.userId) return true;
    const s = await this.scope(auth);
    if (s !== 'all' && !s.has(userId)) return false;
    return !!(await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId: auth.organizationId, userId } }, select: { id: true } }));
  }

  async assertCanView(auth: AuthContext, userId: string): Promise<void> {
    if (!(await this.canView(auth, userId))) throw new ForbiddenException('이 직원의 근태 기록을 볼 권한이 없습니다.');
  }

  /** 승인·반려 가능 여부. 본인 건은 대표(OWNER)만 스스로 처리할 수 있다 */
  async canDecide(auth: AuthContext, userId: string): Promise<boolean> {
    if (userId === auth.userId) return auth.roleKey === 'OWNER' && this.isManager(auth);
    const s = await this.scope(auth);
    return s === 'all' || s.has(userId);
  }

  /** 승인자: 신청자 부서의 부서장 + attendance.manage 보유자 (본인 제외) */
  async approversFor(organizationId: string, userId: string): Promise<string[]> {
    const m = await this.prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { department: { select: { managerId: true, deletedAt: true } } },
    });
    const ids = new Set(await this.managerIds(organizationId));
    const head = m?.department && !m.department.deletedAt ? m.department.managerId : null;
    if (head) ids.add(head);
    ids.delete(userId);
    return [...ids];
  }

  /** attendance.manage 보유자 (역할·개별·부서 부여 포함, 퇴사자 제외) */
  async managerIds(organizationId: string): Promise<string[]> {
    const managers = await this.prisma.membership.findMany({
      where: {
        organizationId,
        employmentStatus: { not: 'RESIGNED' },
        user: { status: 'ACTIVE', deletedAt: null },
        role: { permissions: { some: { permission: { key: 'attendance.manage' } } } },
      },
      select: { userId: true },
    });
    // 개별·부서 단위로 attendance.manage 를 받은 사람
    const now = new Date();
    const grants = await this.prisma.resourceGrant.findMany({
      where: {
        organizationId, resourceType: 'MODULE', resourceId: 'attendance.manage',
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { userId: true, departmentId: true },
    });
    const grantDepts = grants.map((g) => g.departmentId).filter((x): x is string => !!x);
    const deptMembers = grantDepts.length
      ? await this.prisma.membership.findMany({ where: { organizationId, departmentId: { in: grantDepts }, employmentStatus: { not: 'RESIGNED' } }, select: { userId: true } })
      : [];
    return [...new Set([...managers.map((x) => x.userId), ...grants.map((g) => g.userId).filter((x): x is string => !!x), ...deptMembers.map((x) => x.userId)])];
  }

  async policy(organizationId: string): Promise<AttendancePolicy> {
    const row = await this.prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: POLICY_KEY } } });
    return normalizePolicy(row?.value);
  }

  /** 범위 안의 재직 구성원 (퇴사자는 includeResigned 일 때만) */
  async members(auth: AuthContext, opts: { includeSelf?: boolean; includeResigned?: boolean } = {}): Promise<MemberLite[]> {
    const s = await this.scope(auth);
    const ids = s === 'all' ? undefined : [...s, ...(opts.includeSelf ? [auth.userId] : [])];
    const rows = await this.prisma.membership.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(ids ? { userId: { in: ids } } : {}),
        ...(opts.includeResigned ? {} : { employmentStatus: { not: 'RESIGNED' } }),
        user: { deletedAt: null, status: { not: 'INVITED' } },
      },
      select: {
        userId: true, title: true, hireDate: true,
        user: { select: { name: true, email: true } },
        department: { select: { name: true } },
        role: { select: { key: true } },
      },
      orderBy: { user: { name: 'asc' } },
    });
    return rows.map((r) => ({
      userId: r.userId,
      name: r.user.name,
      email: r.user.email,
      title: r.title,
      department: r.department?.name ?? null,
      roleKey: r.role.key,
      hireDate: r.hireDate ? r.hireDate.toISOString().slice(0, 10) : null,
    }));
  }
}
