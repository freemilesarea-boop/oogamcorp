import type { ObjectiveLevel, ObjectiveVisibility, Prisma } from '@prisma/client';
import { ROLE_RANK } from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';

/**
 * 목표(OKR) 열람·편집 규칙 — 목록·상세·트리·검색·대시보드가 모두 이 함수를 쓴다.
 * - goals.manage(기본: 대표·경영진): 모든 목표 열람, 주기·회사 목표 관리
 * - PUBLIC: goals.read 보유자 전원
 * - TEAM: 목표의 부서(departmentId)와 같은 부서 구성원 + 담당자 + goals.manage
 * - PRIVATE: 담당자 + goals.manage
 */
export const isGoalAdmin = (auth: AuthContext) => auth.permissions.has('goals.manage');
export const MANAGER_RANK = ROLE_RANK.MANAGER;
export const EMPLOYEE_RANK = ROLE_RANK.EMPLOYEE;

export function objectiveVisibleWhere(auth: AuthContext): Prisma.ObjectiveWhereInput {
  const base: Prisma.ObjectiveWhereInput = { organizationId: auth.organizationId, deletedAt: null };
  if (isGoalAdmin(auth)) return base;
  return {
    ...base,
    OR: [
      { visibility: 'PUBLIC' },
      { ownerId: auth.userId },
      ...(auth.departmentId ? [{ visibility: 'TEAM' as const, departmentId: auth.departmentId }] : []),
    ],
  };
}

export interface ObjectiveAccessFields {
  organizationId: string;
  ownerId: string;
  departmentId: string | null;
  visibility: ObjectiveVisibility;
  level: ObjectiveLevel;
  deletedAt?: Date | null;
}

/** 특정 사용자 기준 열람 가능 여부 (auth 대신 사용자 속성으로 판단 — KR 담당자 지정 검사 등) */
export function canViewAs(
  viewer: { userId: string; organizationId: string; departmentId: string | null; admin: boolean },
  o: ObjectiveAccessFields,
): boolean {
  if (o.organizationId !== viewer.organizationId || o.deletedAt) return false;
  if (viewer.admin || o.ownerId === viewer.userId) return true;
  if (o.visibility === 'PUBLIC') return true;
  if (o.visibility === 'TEAM') return !!viewer.departmentId && o.departmentId === viewer.departmentId;
  return false;
}

export function canViewObjective(auth: AuthContext, o: ObjectiveAccessFields): boolean {
  return canViewAs({ userId: auth.userId, organizationId: auth.organizationId, departmentId: auth.departmentId, admin: isGoalAdmin(auth) }, o);
}

/** 목표 편집 (마감된 주기는 누구도 편집 불가) */
export function canEditObjective(auth: AuthContext, o: ObjectiveAccessFields, cycleStatus: string): boolean {
  if (cycleStatus === 'CLOSED') return false;
  if (!canViewObjective(auth, o)) return false;
  if (isGoalAdmin(auth) || o.ownerId === auth.userId) return true;
  // 팀 목표: 그 부서의 매니저 이상
  return o.level === 'TEAM' && auth.roleRank >= MANAGER_RANK && !!auth.departmentId && o.departmentId === auth.departmentId;
}

/** KR 편집·체크인: 목표 편집 권한자 또는 KR 담당자 */
export function canEditKeyResult(auth: AuthContext, o: ObjectiveAccessFields, kr: { ownerId: string }, cycleStatus: string): boolean {
  if (cycleStatus === 'CLOSED') return false;
  if (canEditObjective(auth, o, cycleStatus)) return true;
  return kr.ownerId === auth.userId && canViewObjective(auth, o);
}

/** 목표 생성 가능 여부 (수준별). 실패 사유 문자열 또는 null */
export function createDenialReason(auth: AuthContext, level: ObjectiveLevel, departmentId: string | null | undefined): string | null {
  if (level === 'COMPANY') return isGoalAdmin(auth) ? null : '회사 목표는 목표 관리 권한자(대표·경영진)만 만들 수 있습니다.';
  if (level === 'TEAM') {
    if (isGoalAdmin(auth)) return null;
    if (auth.roleRank < MANAGER_RANK) return '팀 목표는 매니저 이상만 만들 수 있습니다.';
    if (!auth.departmentId) return '소속 부서가 없어 팀 목표를 만들 수 없습니다.';
    if (departmentId && departmentId !== auth.departmentId) return '본인 부서의 팀 목표만 만들 수 있습니다.';
    return null;
  }
  return auth.roleRank >= EMPLOYEE_RANK ? null : '게스트 계정은 목표를 만들 수 없습니다.';
}
