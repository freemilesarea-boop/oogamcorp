'use client';
import { useQuery } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { Panel, PanelEmpty } from '@/features/dashboard/widgets';
import type { FeedbackItem } from './types';

/** 대시보드 '최근 칭찬' 카드: 공개 칭찬 최근 5건 (비공개 피드백은 표시하지 않음) */
export function PraiseCard({ className }: { className?: string }) {
  const q = useQuery({ queryKey: ['reviews', 'feedback', 'public', 'dashboard'], queryFn: () => apiGet<{ items: FeedbackItem[] }>('/reviews/feedback', { box: 'public', limit: 5 }), refetchInterval: 300_000 });
  return (
    <Panel title="최근 칭찬" className={className} action={<Link href="/admin/reviews?tab=feedback" className="text-xs text-muted-foreground hover:text-foreground">칭찬 보내기</Link>}>
      {q.error ? <PanelEmpty>칭찬을 불러오지 못했습니다.</PanelEmpty> : !q.data ? <PanelEmpty>불러오는 중…</PanelEmpty> : q.data.items.length === 0 ? (
        <PanelEmpty>아직 공개 칭찬이 없습니다. 동료에게 첫 칭찬을 보내 보세요.</PanelEmpty>
      ) : (
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {q.data.items.map((f) => (
            <li key={f.id} className="rounded-md px-3 py-2">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Heart className="size-3 text-rose-500" />{f.from.name} → <span className="text-foreground">{f.to.name}</span> · {timeAgo(f.createdAt)}</p>
              <p className="mt-0.5 line-clamp-2 text-sm">{f.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
