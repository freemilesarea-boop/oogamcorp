'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { WorkReportsView } from '@/features/work-reports/list-view';

export default function WorkReportsPage() {
  return (
    <>
      <PageHeader title="업무 보고" description="주간·월간 업무 보고를 쓰고 제출합니다. 같은 업무는 지난 보고와 비교해 몇 % 좋아졌는지·나빠졌는지 자동으로 보여 주고, 링크와 사진을 첨부할 수 있습니다." />
      <Suspense fallback={<LoadingRows />}><WorkReportsView /></Suspense>
    </>
  );
}
