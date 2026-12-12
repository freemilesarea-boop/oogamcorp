'use client';
import { AlertTriangle } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { sharedReporter } from '@/features/monitoring/reporter';

/** 관리자 화면 오류 경계: 오류를 시스템 상태(모니터링)로 보고하고 다시 시도할 수 있게 한다 */
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    sharedReporter().report(error, 'react');
  }, [error]);
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 py-20 text-center">
      <AlertTriangle className="size-10 text-amber-500" aria-hidden />
      <h2 className="text-lg font-semibold">화면을 표시하는 중 오류가 발생했습니다</h2>
      <p className="text-sm text-muted-foreground">오류 내용은 관리자에게 자동으로 전달되었습니다. 다시 시도하거나 잠시 후 새로고침해 주세요.</p>
      {error.digest && <p className="font-mono text-xs text-muted-foreground">오류 코드: {error.digest}</p>}
      <Button onClick={reset}>다시 시도</Button>
    </div>
  );
}
