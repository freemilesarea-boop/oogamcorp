'use client';
import { Suspense } from 'react';
import { LoadingRows } from '@/components/admin/states';
import { SystemView } from '@/features/monitoring/system-view';

export default function SystemPage() {
  return (
    <Suspense fallback={<LoadingRows rows={6} />}>
      <SystemView />
    </Suspense>
  );
}
