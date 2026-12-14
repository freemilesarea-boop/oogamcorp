'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { apiGet } from '@/lib/api';
import { fromRule } from '@/features/automations/automation-utils';
import { AutomationBuilder } from '@/features/automations/builder';
import type { AutomationRule } from '@/features/automations/types';

export default function EditAutomationPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['automations', 'rule', id], queryFn: () => apiGet<AutomationRule>(`/automations/rules/${id}`) });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="자동화 규칙 수정" />
      {q.isLoading ? <LoadingRows rows={4} /> : q.error || !q.data ? <ErrorState error={q.error} /> : <AutomationBuilder rule={q.data} initial={fromRule(q.data)} />}
    </div>
  );
}
