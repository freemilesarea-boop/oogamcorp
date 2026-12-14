import { Suspense } from 'react';
import { LoadingRows } from '@/components/admin/states';
import { DatabasePage } from '@/features/databases/database-page';

/** 문서에 속한 데이터베이스를 문서 영역(트리 포함) 안에서 전체 페이지로 연다 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<LoadingRows rows={8} />}>
      <DatabasePage key={id} id={id} />
    </Suspense>
  );
}
