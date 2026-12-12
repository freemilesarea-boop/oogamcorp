'use client';
import { PlugZap } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/admin/states';
import { useCan } from '@/lib/auth';
import { IntegrationsSettings } from '@/features/reports/integrations-settings';

export default function IntegrationsPage() {
  const can = useCan();
  return (
    <>
      <PageHeader title="외부 연동" description="Claude 루틴 등 외부 도구가 받은 리포트로 결과를 보낼 때 쓰는 토큰을 관리합니다. 발급·폐기는 감사 로그에 기록됩니다." />
      {can('integrations.manage') ? (
        <IntegrationsSettings />
      ) : (
        <EmptyState icon={PlugZap} title="외부 연동을 관리할 권한이 없습니다" description="연동 토큰은 대표(최고관리자)만 만들고 폐기할 수 있습니다." />
      )}
    </>
  );
}
