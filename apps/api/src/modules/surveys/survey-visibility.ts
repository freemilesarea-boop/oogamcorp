import type { Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';

/**
 * '내가 대상인' 일반 설문 조건 (목록·통합 검색 공용). 초안 제외, 공지 투표(ANNOUNCEMENT)는 공지 화면에서만 보인다.
 * - ALL: 조직 전체 · DEPARTMENTS: 내 부서가 포함 · USERS: 내가 지정됨
 */
export function surveyAudienceWhere(auth: AuthContext): Prisma.SurveyWhereInput {
  return {
    organizationId: auth.organizationId,
    deletedAt: null,
    kind: 'SURVEY',
    status: { not: 'DRAFT' },
    OR: [
      { audience: 'ALL' },
      ...(auth.departmentId ? [{ audience: 'DEPARTMENTS' as const, audienceDeptIds: { has: auth.departmentId } }] : []),
      { audience: 'USERS', audienceUserIds: { has: auth.userId } },
    ],
  };
}
