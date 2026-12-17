'use client';
import { PageHeader } from '@/components/admin/states';
import { FinanceGate, FinanceNotice } from '@/features/finance/common';
import { RevenueView } from '@/features/finance/revenue-view';

export default function RevenuePage() {
  return (
    <>
      <PageHeader title="총 매출" description="srr.kr·듣다·스튜디오보다·E2UM·247streams 결제를 한곳에 모아 봅니다 · 10분마다 자동으로 다시 읽음" />
      <FinanceNotice />
      <FinanceGate>
        <RevenueView />
      </FinanceGate>
    </>
  );
}
