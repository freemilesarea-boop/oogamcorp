'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { BusinessReportView } from '@/features/finance/business-report';
import { FinanceGate, FinanceNotice } from '@/features/finance/common';
import { filterFromSearch } from '@/features/finance/report-period';

function ReportWithParams() {
  const sp = useSearchParams();
  return <BusinessReportView initial={filterFromSearch(sp)} />;
}

export default function BusinessReportPage() {
  return (
    <>
      <PageHeader title="경영 리포트" description="월별 손익, 예산 대비 실적, 거래처별 실적, 인건비 요약 · 기간 비교 · 엑셀 내보내기" />
      <FinanceNotice />
      <FinanceGate>
        <Suspense fallback={<LoadingRows rows={6} />}>
          <ReportWithParams />
        </Suspense>
      </FinanceGate>
    </>
  );
}
