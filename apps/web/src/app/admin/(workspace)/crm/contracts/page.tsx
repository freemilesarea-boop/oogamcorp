'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { ContractsView } from '@/features/crm/contracts-view';
import { CrmGate } from '@/features/crm/ui';

export default function CrmContractsPage() {
  return (
    <>
      <PageHeader title="계약" description="거래처별 계약 기간·자동 갱신·만료 임박(D-n)을 확인합니다. 만료 예정 계약은 담당자에게 알림이 갑니다." />
      <CrmGate>
        <Suspense fallback={<LoadingRows />}><ContractsView /></Suspense>
      </CrmGate>
    </>
  );
}
