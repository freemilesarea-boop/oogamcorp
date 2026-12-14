'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Database as DatabaseIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { createDatabase } from '@/features/databases/api';

/** 문서 메뉴: 이 문서에 속한 전체 페이지 데이터베이스 만들기 (트리에서 문서 아래 표시) */
export function AddChildDatabaseItem({ pageId }: { pageId: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <DropdownMenuItem
      onSelect={async () => {
        try {
          const db = await createDatabase({ name: '제목 없는 데이터베이스', parentPageId: pageId });
          void qc.invalidateQueries({ queryKey: ['docs'] });
          void qc.invalidateQueries({ queryKey: ['databases'] });
          router.push(`/admin/docs/db/${db.id}`);
        } catch (e) {
          toast.error((e as Error).message);
        }
      }}
    >
      <DatabaseIcon /> 하위 데이터베이스 추가
    </DropdownMenuItem>
  );
}
