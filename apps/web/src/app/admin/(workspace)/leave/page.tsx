'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { LeaveView } from '@/features/attendance/leave-view';

export default function LeavePage() {
  return (
    <>
      <PageHeader title="휴가" description="연차·월차 잔여 확인과 휴가 신청·승인. 승인된 휴가는 캘린더에 자동으로 표시됩니다." />
      <Suspense fallback={<LoadingRows />}><LeaveView /></Suspense>
    </>
  );
}
