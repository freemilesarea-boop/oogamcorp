'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { AttendanceView } from '@/features/attendance/attendance-view';

export default function AttendancePage() {
  return (
    <>
      <PageHeader title="출퇴근" description="출근·퇴근 버튼으로 기록하고, 월별 근무 시간과 지각·누락을 확인합니다. 빠뜨린 기록은 수정 요청으로 고칠 수 있어요." />
      <Suspense fallback={<LoadingRows />}><AttendanceView /></Suspense>
    </>
  );
}
