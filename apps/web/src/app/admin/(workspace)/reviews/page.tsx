'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { ReviewsHome } from '@/features/reviews/reviews-home';

export default function ReviewsPage() {
  return (
    <>
      <PageHeader title="평가·피드백" description="내 평가 결과와 작성할 평가, 동료와 주고받는 상시 피드백, 매니저와의 1:1 노트를 한곳에서 관리합니다." />
      <Suspense fallback={<LoadingRows />}><ReviewsHome /></Suspense>
    </>
  );
}
