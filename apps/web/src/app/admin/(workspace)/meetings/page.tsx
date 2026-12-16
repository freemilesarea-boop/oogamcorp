'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { MeetingsView } from '@/features/meetings/list-view';

export default function MeetingsPage() {
  return (
    <>
      <PageHeader title="회의록" description="회의 내용·결정 사항·할 일을 기록하고 참석자와 공유합니다. 할 일은 담당자의 업무로 바로 등록되고, 사진·링크를 첨부할 수 있습니다." />
      <Suspense fallback={<LoadingRows />}><MeetingsView /></Suspense>
    </>
  );
}
