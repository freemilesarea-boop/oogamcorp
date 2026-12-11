import { Suspense } from 'react';
import { Spinner } from '@/components/ui/misc';
import { MessengerPage } from '@/features/messenger/messenger-page';

export default function Page() {
  return (
    <Suspense fallback={<div className="flex h-64 items-center justify-center"><Spinner /></div>}>
      <MessengerPage />
    </Suspense>
  );
}
