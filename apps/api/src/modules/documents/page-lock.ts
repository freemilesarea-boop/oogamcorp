import { ForbiddenException } from '@nestjs/common';

export const PAGE_LOCKED_CODE = 'PAGE_LOCKED';

/** 잠긴 페이지 편집 거부 (편집 권한자 포함). 잠금 해제는 PATCH /documents/:id/options { locked: false } */
export function assertUnlocked(page: { lockedAt: Date | null } | null | undefined): void {
  if (page?.lockedAt) {
    throw new ForbiddenException({ statusCode: 403, code: PAGE_LOCKED_CODE, message: '잠긴 페이지입니다. 편집하려면 먼저 잠금을 해제하세요.' });
  }
}
