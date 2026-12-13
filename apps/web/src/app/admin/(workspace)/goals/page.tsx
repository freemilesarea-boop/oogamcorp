'use client';
import { Suspense } from 'react';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { GoalsView } from '@/features/goals/goals-view';

export default function GoalsPage() {
  return (
    <>
      <PageHeader title="목표" description="분기별 목표(Objective)와 핵심 결과(KR)를 세우고, 매주 체크인으로 진척을 공유합니다. 회사 → 팀 → 개인 목표로 정렬해 방향을 맞춥니다." />
      <Suspense fallback={<LoadingRows />}><GoalsView /></Suspense>
    </>
  );
}
