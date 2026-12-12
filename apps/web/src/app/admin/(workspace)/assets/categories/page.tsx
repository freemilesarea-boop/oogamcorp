'use client';
import { PageHeader } from '@/components/admin/states';
import { CategoriesView } from '@/features/assets/categories-view';
import { AssetsGate } from '@/features/assets/ui';

export default function AssetCategoriesPage() {
  return (
    <>
      <PageHeader title="자산 분류" description="분류마다 자산 번호 접두어(OG-NB-0001)와 기본 내용연수(감가상각), 추가 입력 항목을 정합니다." />
      <AssetsGate><CategoriesView /></AssetsGate>
    </>
  );
}
