'use client';
import { formatKRW } from '@oogam/shared';
import { ErrorState } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import {
  CLIENT_KIND_LABELS, CLIENT_STATUS_LABELS, CONTRACT_STATUS_LABELS, type ClientKind, type ClientStatus, type Contract, type ContractStatus,
} from './types';

/** crm.read 없는 사용자에게는 권한 안내만 표시 (서버도 403 으로 강제) */
export function CrmGate({ children }: { children: React.ReactNode }) {
  const can = useCan();
  if (!can('crm.read')) return <ErrorState error={new ApiError(403, '거래처·계약 열람 권한이 없습니다.')} />;
  return <>{children}</>;
}

export function ClientKindBadge({ kind }: { kind: ClientKind }) {
  const v = { STORE: 'outline', FRANCHISE_HQ: 'info', PARTNER: 'default', VENDOR: 'muted', INDIVIDUAL: 'outline', OTHER: 'muted' } as const;
  return <Badge variant={v[kind]}>{CLIENT_KIND_LABELS[kind]}</Badge>;
}

export function ClientStatusBadge({ status }: { status: ClientStatus }) {
  const v = { LEAD: 'warning', ACTIVE: 'success', PAUSED: 'muted', ENDED: 'outline' } as const;
  return <Badge variant={v[status]}>{CLIENT_STATUS_LABELS[status]}</Badge>;
}

export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  const v = { DRAFT: 'muted', ACTIVE: 'success', EXPIRED: 'outline', TERMINATED: 'danger' } as const;
  return <Badge variant={v[status]}>{CONTRACT_STATUS_LABELS[status]}</Badge>;
}

/** 만료 임박 D-n 배지 (진행 중 + 알림 기간 이내) */
export function DdayBadge({ contract }: { contract: Pick<Contract, 'expiringSoon' | 'daysLeft'> }) {
  if (!contract.expiringSoon || contract.daysLeft == null) return null;
  const label = contract.daysLeft === 0 ? 'D-day' : `D-${contract.daysLeft}`;
  return <Badge variant={contract.daysLeft <= 7 ? 'danger' : 'warning'} title="만료 임박">{label}</Badge>;
}

export function contractAmount(c: Pick<Contract, 'amount' | 'currency'>): string {
  if (c.amount == null) return '-';
  if (c.currency !== 'KRW') return `${c.amount} ${c.currency}`;
  try {
    return formatKRW(c.amount);
  } catch {
    return c.amount;
  }
}

/** 오늘 (브라우저 기준 YYYY-MM-DD) */
export const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
