import type { AssetMaintenanceType, AssetStatus } from '@prisma/client';
export { addDays, daysBetween, kstToday, parseDate, toCsv, ymd } from '../crm/crm-utils';

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  IN_STOCK: '재고', ASSIGNED: '지급 중', IN_REPAIR: '수리 중', LOST: '분실', DISPOSED: '폐기',
};
export const MAINTENANCE_TYPE_LABEL: Record<AssetMaintenanceType, string> = { INSPECTION: '점검', REPAIR: '수리', UPGRADE: '업그레이드' };
export const RETURN_CONDITIONS = ['GOOD', 'FAIR', 'DAMAGED', 'MISSING_PARTS'] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];
export const RETURN_CONDITION_LABEL: Record<ReturnCondition, string> = { GOOD: '양호', FAIR: '사용감 있음', DAMAGED: '파손', MISSING_PARTS: '구성품 누락' };

/** 만료 임박 기준(일) — 목록 '만료 임박' 필터와 알림 기준 */
export const EXPIRING_DAYS = 30;

/** 자산 번호: OG-<분류 접두어>-<4자리 순번> (1만 개를 넘으면 자릿수가 늘어난다) */
export const formatTag = (code: string, seq: number) => `OG-${code}-${String(seq).padStart(4, '0')}`;

/** 분류 접두어: 영문 대문자·숫자 2~6자 */
export const CATEGORY_CODE = /^[A-Z0-9]{2,6}$/;
