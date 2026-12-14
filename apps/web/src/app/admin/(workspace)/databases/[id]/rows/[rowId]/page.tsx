'use client';
import { useParams } from 'next/navigation';
import { RowPage } from '@/features/databases/row-page';

/** 데이터베이스 행 페이지 (속성 + 본문 + 댓글) */
export default function DatabaseRowPage() {
  const { id, rowId } = useParams<{ id: string; rowId: string }>();
  return <RowPage key={rowId} databaseId={id} rowId={rowId} mode="full" />;
}
