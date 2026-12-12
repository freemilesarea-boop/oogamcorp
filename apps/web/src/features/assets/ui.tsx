'use client';
import { formatKRW } from '@oogam/shared';
import { ErrorState } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { ASSET_STATUS_LABELS, type Asset, type AssetStatus } from './types';

/** assets.read 없는 사용자에게는 권한 안내만 표시 (서버도 403 으로 강제) */
export function AssetsGate({ children, manage }: { children: React.ReactNode; manage?: boolean }) {
  const can = useCan();
  if (!can('assets.read')) return <ErrorState error={new ApiError(403, '비품·자산 열람 권한이 없습니다. 내게 지급된 자산은 내 정보 > 내 자산에서 볼 수 있습니다.')} />;
  if (manage && !can('assets.manage')) return <ErrorState error={new ApiError(403, '비품·자산 관리 권한이 없습니다.')} />;
  return <>{children}</>;
}

export function AssetStatusBadge({ status }: { status: AssetStatus }) {
  const v = { IN_STOCK: 'success', ASSIGNED: 'info', IN_REPAIR: 'warning', LOST: 'danger', DISPOSED: 'muted' } as const;
  return <Badge variant={v[status]}>{ASSET_STATUS_LABELS[status]}</Badge>;
}

/** 보증·라이선스 만료·점검 임박 배지 */
export function ExpiryBadges({ asset }: { asset: Pick<Asset, 'expiring' | 'warrantyDaysLeft' | 'licenseDaysLeft' | 'inspectionDaysLeft'> }) {
  const d = (n: number | null) => (n == null ? '' : n === 0 ? 'D-day' : n > 0 ? `D-${n}` : `${-n}일 지남`);
  return (
    <>
      {asset.expiring.warranty && <Badge variant={(asset.warrantyDaysLeft ?? 99) <= 7 ? 'danger' : 'warning'} title="보증 만료 임박">보증 {d(asset.warrantyDaysLeft)}</Badge>}
      {asset.expiring.license && <Badge variant={(asset.licenseDaysLeft ?? 99) <= 7 ? 'danger' : 'warning'} title="라이선스 만료 임박">라이선스 {d(asset.licenseDaysLeft)}</Badge>}
      {asset.expiring.inspection && <Badge variant={(asset.inspectionDaysLeft ?? 99) <= 0 ? 'danger' : 'warning'} title="점검 예정">점검 {d(asset.inspectionDaysLeft)}</Badge>}
    </>
  );
}

export function won(v: string | null | undefined): string {
  if (v == null || v === '') return '-';
  try {
    return formatKRW(v);
  } catch {
    return v;
  }
}

/** 오늘 (브라우저 기준 YYYY-MM-DD) */
export const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

