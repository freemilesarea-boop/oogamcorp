'use client';
import { PageHeader } from '@/components/admin/states';
import { ImportView } from '@/features/assets/import-view';
import { AssetsGate } from '@/features/assets/ui';

export default function AssetImportPage() {
  return (
    <>
      <PageHeader title="자산 CSV 가져오기" description="엑셀에서 CSV(UTF-8)로 저장한 자산 목록을 미리보기·검증한 뒤 한 번에 등록합니다." />
      <AssetsGate manage><ImportView /></AssetsGate>
    </>
  );
}
