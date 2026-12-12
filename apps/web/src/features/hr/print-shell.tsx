'use client';
import { ArrowLeft, Printer } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/misc';
import { ApiError } from '@/lib/api';
import { MeProvider, useMeQuery } from '@/lib/auth';

/**
 * 인쇄용 화면 틀 (A4). 워크스페이스 메뉴·머리글 없이 문서만 보여 주며, 인증·MFA 처리는 AdminShell 과 같다.
 * 실제 접근 제어는 API 가 한다(본인 문서가 아니면 404).
 */
export function PrintShell({ children }: { children: React.ReactNode }) {
  const { data: me, error, isLoading } = useMeQuery();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) router.replace(`/admin/login?next=${encodeURIComponent(pathname)}`);
  }, [error, pathname, router]);
  const mfaGate = me && (!me.mfa.verified ? '/admin/mfa' : me.mfa.required && !me.mfa.enabled ? '/admin/mfa/setup' : null);
  useEffect(() => {
    if (mfaGate) router.replace(`${mfaGate}?next=${encodeURIComponent(pathname)}`);
  }, [mfaGate, pathname, router]);

  if (isLoading || !me || mfaGate) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        {error && !(error instanceof ApiError && error.status === 401) ? <p className="text-sm">불러오지 못했습니다: {(error as Error).message}</p> : <Spinner />}
      </div>
    );
  }
  return (
    <MeProvider value={me}>
      <style>{'@page { size: A4; margin: 14mm; } @media print { html, body { background: #fff !important; } }'}</style>
      <div className="min-h-screen bg-gray-100 py-6 print:bg-white print:py-0 dark:bg-gray-900">
        <div className="mx-auto mb-4 flex w-full max-w-[210mm] items-center justify-between px-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => (window.history.length > 1 ? router.back() : router.push('/admin'))}><ArrowLeft /> 돌아가기</Button>
          <Button size="sm" onClick={() => window.print()}><Printer /> 인쇄 · PDF 저장</Button>
        </div>
        <main className="mx-auto min-h-[297mm] w-full max-w-[210mm] bg-white p-[16mm] text-[13px] leading-relaxed text-gray-900 shadow-lg print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
          {children}
        </main>
      </div>
    </MeProvider>
  );
}
