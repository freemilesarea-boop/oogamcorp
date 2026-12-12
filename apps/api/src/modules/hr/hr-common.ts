import type { EmploymentStatus } from '@prisma/client';
import type { PrismaService } from '../../common/prisma/prisma.service';

export interface MemberInfo {
  userId: string;
  name: string;
  email: string;
  department: string | null;
  departmentId: string | null;
  title: string | null;
  employeeNumber: string | null;
  hireDate: string | null;
  employmentStatus: EmploymentStatus;
  active: boolean;
}

export const ymd = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** 한국 날짜 YYYY-MM-DD */
export function kstToday(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

export function monthLastDay(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function addDaysYmd(s: string, n: number): string {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 조직 구성원 정보 (이름·부서·직함·입사일) */
export async function memberInfos(prisma: PrismaService, organizationId: string, userIds?: string[]): Promise<Map<string, MemberInfo>> {
  const rows = await prisma.membership.findMany({
    where: { organizationId, ...(userIds ? { userId: { in: userIds } } : {}) },
    select: {
      userId: true, title: true, employeeNumber: true, hireDate: true, employmentStatus: true, departmentId: true,
      department: { select: { name: true } },
      user: { select: { name: true, email: true, status: true, deletedAt: true } },
    },
  });
  return new Map(
    rows.map((m) => [
      m.userId,
      {
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
        department: m.department?.name ?? null,
        departmentId: m.departmentId,
        title: m.title,
        employeeNumber: m.employeeNumber,
        hireDate: ymd(m.hireDate),
        employmentStatus: m.employmentStatus,
        active: m.employmentStatus !== 'RESIGNED' && m.user.status === 'ACTIVE' && !m.user.deletedAt,
      },
    ]),
  );
}

export interface CompanyInfo {
  name: string;
  legalName: string | null;
  representative: string;
  businessNumber: string | null;
  address: string | null;
  phone: string | null;
}

/** 회사 정보: 시스템 설정 company.info 가 있으면 그 값을, 없으면 조직 이름을 쓴다 */
export async function companyInfo(prisma: PrismaService, organizationId: string): Promise<CompanyInfo> {
  const [org, setting] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
    prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: 'company.info' } }, select: { value: true } }),
  ]);
  const v = (setting?.value && typeof setting.value === 'object' && !Array.isArray(setting.value) ? setting.value : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof v[k] === 'string' && (v[k] as string).trim() ? (v[k] as string).trim() : null);
  const name = str('name') ?? org.name;
  return {
    name,
    legalName: str('legalName'),
    representative: str('ceo') ?? name,
    businessNumber: str('businessNumber'),
    address: str('address'),
    phone: str('phone'),
  };
}
