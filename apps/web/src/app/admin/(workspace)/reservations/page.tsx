import { Suspense } from 'react';
import { LoadingRows } from '@/components/admin/states';
import { ReservationsPage } from '@/features/reservations/reservations-page';

export default function Page() {
  return (
    <Suspense fallback={<LoadingRows rows={8} />}>
      <ReservationsPage />
    </Suspense>
  );
}
