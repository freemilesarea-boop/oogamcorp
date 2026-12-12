'use client';
import { PageHeader } from '@/components/admin/states';
import { SurveyBuilder } from '@/features/surveys/builder';

export default function NewSurveyPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="설문 만들기" description="문항을 추가하고 대상·익명 여부·기간을 정한 뒤 시작합니다. 시작 전까지는 언제든 고칠 수 있습니다." />
      <SurveyBuilder survey={null} />
    </div>
  );
}
