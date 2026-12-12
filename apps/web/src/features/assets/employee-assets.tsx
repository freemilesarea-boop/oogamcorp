'use client';
import Link from 'next/link';
import { isBackoffice, isCmsSite } from '@/lib/site-mode';
import { useCan } from '@/lib/auth';
import { formatDate } from '@/lib/utils';
import { useOpenAssignments } from './api';

/** 이 배포에서 자산 기능을 쓸 수 있는지 (백오피스 배포 또는 자체 호스팅) + assets.read */
export function useAssetsAvailable(): boolean {
  const can = useCan();
  return (!isCmsSite || isBackoffice) && can('assets.read');
}

/** 직원 상세: 지급 중인(반납되지 않은) 자산 — 퇴사 처리 전에 확인 */
export function EmployeeAssets({ userId }: { userId: string }) {
  const available = useAssetsAvailable();
  const q = useOpenAssignments(userId, available);
  if (!available) return null;
  const items = q.data ?? [];
  return (
    <section className="space-y-2 border-t border-border pt-5" aria-label="지급 자산">
      <h3 className="text-sm font-semibold">지급 자산 {items.length > 0 && <span className="text-muted-foreground">({items.length})</span>}</h3>
      {q.isLoading ? <p className="text-xs text-muted-foreground">불러오는 중…</p> : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">지급 중인 자산이 없습니다.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {items.map((x) => (
            <li key={x.assignmentId} className="flex flex-wrap items-baseline gap-2">
              <Link href={`/admin/assets/${x.asset.id}`} className="hover:underline">{x.asset.name}</Link>
              <span className="font-mono text-xs text-muted-foreground">{x.asset.tag}</span>
              <span className="text-xs text-muted-foreground">{x.asset.category} · {formatDate(x.assignedAt)} 지급</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 퇴사 체크리스트 시작 시 제안: 미반납 자산이 있으면 '자산 반납' 할 일 문구 */
export function assetReturnItemTitle(items: { asset: { tag: string } }[]): string {
  const tags = items.map((x) => x.asset.tag);
  const shown = tags.slice(0, 5).join(', ');
  return `자산 반납 (${items.length}건: ${shown}${tags.length > 5 ? ' 외' : ''})`.slice(0, 200);
}
