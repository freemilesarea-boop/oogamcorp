'use client';
import { Suspense } from 'react';
import Link from 'next/link';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { ClientsView } from '@/features/crm/clients-view';
import { CrmGate } from '@/features/crm/ui';

export default function CrmClientsPage() {
  return (
    <>
      <PageHeader
        title="거래처"
        description="매장·가맹본사·파트너·공급처와 담당자 연락처, 응대 기록, 계약을 한곳에서 관리합니다."
        actions={<Button variant="outline" asChild><Link href="/admin/crm/contracts">계약 보기</Link></Button>}
      />
      <CrmGate>
        <Suspense fallback={<LoadingRows />}><ClientsView /></Suspense>
      </CrmGate>
    </>
  );
}
