'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AUTOMATION_PRESETS } from '@oogam/shared';
import { LoadingRows, PageHeader } from '@/components/admin/states';
import { emptyDraft, fromPreset } from '@/features/automations/automation-utils';
import { AutomationBuilder } from '@/features/automations/builder';

function NewRule() {
  const params = useSearchParams();
  const preset = AUTOMATION_PRESETS.find((p) => p.key === params.get('preset'));
  return <AutomationBuilder key={preset?.key ?? 'blank'} rule={null} initial={preset ? fromPreset(preset) : emptyDraft()} />;
}

export default function NewAutomationPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="자동화 규칙 만들기" description="언제 → 조건 → 실행할 작업 순서로 정합니다. 저장 전에 '테스트 실행'으로 예시 사건에서 어떻게 동작할지 확인할 수 있습니다." />
      <Suspense fallback={<LoadingRows rows={4} />}><NewRule /></Suspense>
    </div>
  );
}
