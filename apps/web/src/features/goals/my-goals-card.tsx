'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { apiGet } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { Panel, PanelEmpty } from '@/features/dashboard/widgets';
import type { GoalSummary } from './types';
import { GoalProgress } from './ui';

/** 대시보드 '내 목표' 카드: 진행 중 주기의 내 목표 진행률 + 체크인이 필요한 내 핵심 결과 */
export function MyGoalsCard({ className }: { className?: string }) {
  const q = useQuery({ queryKey: ['goals', 'summary'], queryFn: () => apiGet<GoalSummary>('/goals/summary'), refetchInterval: 300_000 });
  const d = q.data;
  return (
    <Panel
      title="내 목표"
      className={className}
      action={<Link href="/admin/goals?tab=mine" className="text-xs text-muted-foreground hover:text-foreground">전체 보기</Link>}
    >
      {q.error ? <PanelEmpty>목표를 불러오지 못했습니다.</PanelEmpty> : !d ? <PanelEmpty>불러오는 중…</PanelEmpty> : d.objectives.length === 0 && d.needCheckIn.length === 0 ? (
        <PanelEmpty>진행 중인 주기에 내 목표가 없습니다.</PanelEmpty>
      ) : (
        <div className="space-y-3">
          {d.objectives.length > 0 && (
            <ul>
              {d.objectives.slice(0, 5).map((o) => (
                <li key={o.id}>
                  <Link href={`/admin/goals/${o.id}`} className="block rounded-md px-3 py-2 hover:bg-muted/60">
                    <span className="block truncate text-sm">{o.title}</span>
                    <GoalProgress className="mt-1" value={o.progress} status={o.status} thin label={`${o.title} 진행률`} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {d.needCheckIn.length > 0 && (
            <div className="px-3">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">체크인 필요 <Badge variant="warning">{d.needCheckInCount}</Badge></p>
              <ul className="space-y-1">
                {d.needCheckIn.slice(0, 5).map((k) => (
                  <li key={k.id}>
                    <Link href={`/admin/goals/${k.objectiveId}`} className="flex items-center gap-2 text-sm hover:underline">
                      <span className="min-w-0 flex-1 truncate">{k.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{k.lastCheckInAt ? timeAgo(k.lastCheckInAt) : '기록 없음'}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
