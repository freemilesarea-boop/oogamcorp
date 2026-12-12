'use client';
import { useQueryClient } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

function subscribe(f: () => void) {
  window.addEventListener('online', f);
  window.addEventListener('offline', f);
  return () => {
    window.removeEventListener('online', f);
    window.removeEventListener('offline', f);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/** 연결이 끊기면 상단 안내 띠를 보여 주고, 다시 연결되면 화면의 모든 데이터를 새로 불러온다 */
export function OfflineBanner() {
  const online = useOnline();
  const qc = useQueryClient();
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return;
    }
    if (wasOffline.current) {
      wasOffline.current = false;
      void qc.invalidateQueries();
      toast.success('다시 연결되었습니다.');
    }
  }, [online, qc]);
  if (online) return null;
  return (
    <div role="status" className="sticky top-14 z-20 flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <WifiOff className="size-3.5 shrink-0" aria-hidden />
      오프라인 — 연결되면 자동으로 다시 불러옵니다
    </div>
  );
}
