'use client';
import { PageHeader } from '@/components/admin/states';
import { CycleWizard } from '@/features/reviews/cycle-wizard';

export default function NewReviewCyclePage() {
  return (
    <>
      <PageHeader title="평가 주기 만들기" description="기본 정보와 양식·단계·마감일을 정하고 대상자를 자동으로 만듭니다. 만든 뒤 '평가 시작'을 누르기 전까지는 직원에게 보이지 않습니다." />
      <CycleWizard />
    </>
  );
}
