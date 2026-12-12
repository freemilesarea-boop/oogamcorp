'use client';
import { Suspense } from 'react';
import { LoadingRows } from '@/components/admin/states';
import { ReportsView } from '@/features/reports/reports-view';

export default function ReportsPage() {
  return (
    <Suspense fallback={<LoadingRows />}>
      <ReportsView />
    </Suspense>
  );
}
