'use client';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { AssetsView } from '@/features/assets/assets-view';
import { AssetsGate } from '@/features/assets/ui';
import { useCan } from '@/lib/auth';

export default function AssetsPage() {
  const can = useCan();
  return (
    <>
      <PageHeader
        title="자산"
        description="노트북·모니터·휴대폰·매장 플레이어·소프트웨어 라이선스·가구 등 회사 자산의 지급·반납·점검·만료를 관리합니다."
        actions={
          <>
            <Button variant="outline" asChild><Link href="/admin/assets/categories">분류 설정</Link></Button>
            {can('assets.manage') && <Button variant="outline" asChild><Link href="/admin/assets/import">CSV 가져오기</Link></Button>}
          </>
        }
      />
      <AssetsGate><AssetsView /></AssetsGate>
    </>
  );
}
