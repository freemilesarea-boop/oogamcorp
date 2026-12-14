'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ClipboardList, PenLine, Settings2, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDate } from '@/lib/utils';
import { FeedbackTab } from './feedback-tab';
import { OneOnOneTab } from './one-on-one-tab';
import { CYCLE_TYPE_LABELS, dueLabel, kstToday } from './review-utils';
import type { MyReviews } from './types';
import { KindBadge, StageBadge, WriteBadge } from './ui';

type Tab = 'mine' | 'write' | 'feedback' | 'one-on-one';
const TABS: Tab[] = ['mine', 'write', 'feedback', 'one-on-one'];

export function useMyReviews() {
  return useQuery({ queryKey: ['reviews', 'me'], queryFn: () => apiGet<MyReviews>('/reviews/me') });
}

export function ReviewsHome() {
  const can = useCan();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tab = (TABS.includes(sp.get('tab') as Tab) ? sp.get('tab') : 'mine') as Tab;
  const setTab = (t: string) => router.replace(`${pathname}?tab=${t}`);
  const me = useMyReviews();
  const pendingWrite = me.data?.toWrite.filter((t) => t.writable && t.status !== 'SUBMITTED').length ?? 0;

  return (
    <div className="space-y-4">
      {can('reviews.manage') && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild variant="outline" size="sm"><Link href="/admin/reviews/templates"><ClipboardList />평가 양식</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href="/admin/reviews/cycles"><Settings2 />평가 주기 관리</Link></Button>
        </div>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="mine">내 평가</TabsTrigger>
          <TabsTrigger value="write">내가 쓸 평가{pendingWrite > 0 && <Badge variant="danger" className="ml-1">{pendingWrite}</Badge>}</TabsTrigger>
          <TabsTrigger value="feedback">피드백</TabsTrigger>
          <TabsTrigger value="one-on-one">1:1</TabsTrigger>
        </TabsList>
        <TabsContent value="mine">{me.error ? <ErrorState error={me.error} /> : !me.data ? <LoadingRows /> : <MineTab data={me.data} />}</TabsContent>
        <TabsContent value="write">{me.error ? <ErrorState error={me.error} /> : !me.data ? <LoadingRows /> : <WriteTab data={me.data} />}</TabsContent>
        <TabsContent value="feedback"><FeedbackTab /></TabsContent>
        <TabsContent value="one-on-one"><OneOnOneTab /></TabsContent>
      </Tabs>
    </div>
  );
}

function MineTab({ data }: { data: MyReviews }) {
  if (!data.mine.length) return <EmptyState title="진행 중이거나 지난 평가가 없습니다" description="인사 담당자가 평가 주기를 시작하면 여기에 표시됩니다." />;
  return (
    <ul className="space-y-2">
      {data.mine.map((m) => (
        <li key={m.participantId}>
          <Link href={`/admin/reviews/participants/${m.participantId}`} className="block">
            <Card className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/40">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{m.cycle.name}</p>
                <p className="text-xs text-muted-foreground">{CYCLE_TYPE_LABELS[m.cycle.type]} · {formatDate(m.cycle.periodStart)} ~ {formatDate(m.cycle.periodEnd)}</p>
              </div>
              <StageBadge status={m.cycle.status} />
              {m.released
                ? (m.acknowledgedAt ? <Badge variant="success">결과 확인함</Badge> : <Badge variant="warning">결과 확인 필요</Badge>)
                : <span className="flex items-center gap-1 text-xs text-muted-foreground">자기 평가 <WriteBadge status={m.selfStatus} /></span>}
              <ChevronRight className="size-4 text-muted-foreground" />
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function WriteTab({ data }: { data: MyReviews }) {
  const today = kstToday();
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><PenLine className="size-4" />작성할 평가</h2>
        {data.toWrite.length === 0 ? (
          <EmptyState title="작성할 평가가 없습니다" />
        ) : (
          <ul className="space-y-2">
            {data.toWrite.map((t) => {
              const href = t.kind === 'PEER' ? `/admin/reviews/participants/${t.participantId}/peer` : `/admin/reviews/participants/${t.participantId}`;
              const due = t.writable && t.status !== 'SUBMITTED' ? dueLabel(t.dueDate, today) : null;
              return (
                <li key={`${t.participantId}-${t.kind}`}>
                  <Link href={href} className="block">
                    <Card className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/40">
                      <KindBadge kind={t.kind} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{t.kind === 'SELF' ? '나의 자기 평가' : `${t.reviewee?.name ?? ''} ${t.reviewee?.department ? `· ${t.reviewee.department}` : ''}`}</p>
                        <p className="text-xs text-muted-foreground">{t.cycle.name} · <StageInline status={t.cycle.status} /></p>
                      </div>
                      {due && <Badge variant={due.includes('지남') || due === '오늘 마감' ? 'danger' : 'warning'}>{due}</Badge>}
                      {!t.writable && t.status !== 'SUBMITTED' && <Badge variant="muted">작성 기간 아님</Badge>}
                      <WriteBadge status={t.status} />
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {data.team.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Users className="size-4" />팀원 평가 현황
            {data.pendingApprovals > 0 && <Badge variant="warning">동료 지명 승인 대기 {data.pendingApprovals}</Badge>}
          </h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2">팀원</th><th className="px-3 py-2">주기</th><th className="px-3 py-2">자기 평가</th><th className="px-3 py-2">동료 평가</th><th className="px-3 py-2">매니저 평가</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody>
                {data.team.map((t) => (
                  <tr key={t.participantId} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">{t.reviewee.name}</td>
                    <td className="px-3 py-2"><span className="mr-1">{t.cycle.name}</span><StageBadge status={t.cycle.status} /></td>
                    <td className="px-3 py-2"><WriteBadge status={t.selfStatus} /></td>
                    <td className="px-3 py-2 text-xs tabular-nums">{t.cycle.peerEnabled ? `${t.peers.submitted}/${t.peers.approved}${t.peers.proposed ? ` (승인 대기 ${t.peers.proposed})` : ''}` : '—'}</td>
                    <td className="px-3 py-2"><WriteBadge status={t.managerStatus} /></td>
                    <td className="px-3 py-2 text-right"><Button asChild size="sm" variant="ghost"><Link href={`/admin/reviews/participants/${t.participantId}`}>열기</Link></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function StageInline({ status }: { status: MyReviews['toWrite'][number]['cycle']['status'] }) {
  return <StageBadge status={status} />;
}
