'use client';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { EmptyState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/auth';
import { ApprovalSettingsView } from '@/features/approvals/settings-view';

export default function ApprovalPoliciesPage() {
  const can = useCan();
  return (
    <>
      <PageHeader
        title="결재 양식·전결 규정"
        description="결재 작성에 쓰는 양식과 금액·부서별 결재선(위임 전결) 규정을 관리합니다."
        actions={<Button variant="outline" asChild><Link href="/admin/approvals"><ArrowLeft /> 전자결재</Link></Button>}
      />
      {can('approvals.manage')
        ? <Suspense fallback={<LoadingRows />}><ApprovalSettingsView /></Suspense>
        : <EmptyState title="권한이 없습니다" description="결재 양식·전결 규정 관리 권한(approvals.manage)이 필요합니다." />}
    </>
  );
}
