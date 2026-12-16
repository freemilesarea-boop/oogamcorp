'use client';
import { periodLabel, periodStartOf, previousPeriodStart, todayKst, type WorkReportPeriodKey } from '@oogam/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageSquare, NotebookPen, Plus } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Avatar } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost, type Paginated } from '@/lib/api';
import { useCan } from '@/lib/auth';
import type { WorkReportListItem } from './types';
import { OutcomeSummary, StatusBadge } from './ui';

/** 최근 기간 목록 (전체 보기에서 기간 고르기) */
function recentPeriods(period: WorkReportPeriodKey, n: number): string[] {
  let cur = periodStartOf(period, todayKst());
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(cur);
    cur = previousPeriodStart(period, cur);
  }
  return out;
}

export function WorkReportsView() {
  const can = useCan();
  const readAll = can('workreports.read_all');
  const canWrite = can('workreports.write');
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const period: WorkReportPeriodKey = sp.get('period') === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY';
  const scope = readAll && sp.get('scope') === 'all' ? 'all' : 'mine';
  const periodStart = scope === 'all' ? sp.get('start') ?? '' : '';
  const [page, setPage] = useState(1);
  const [otherDate, setOtherDate] = useState('');

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'start') next.delete('start');
    setPage(1);
    router.replace(`${pathname}?${next.toString()}`);
  };

  const list = useQuery({
    queryKey: ['work-reports', 'list', { period, scope, periodStart, page }],
    queryFn: () => apiGet<Paginated<WorkReportListItem>>('/work-reports', { period, scope, page, pageSize: 20, ...(periodStart ? { periodStart } : {}) }),
  });

  const create = useMutation({
    mutationFn: (date: string) => apiPost<{ id: string; created: boolean }>('/work-reports', { period, date }),
    onSuccess: (r) => router.push(`/admin/work-reports/${r.id}`),
    onError: (e) => toast.error(e instanceof Error ? e.message : '보고를 만들지 못했습니다.'),
  });

  const periods = useMemo(() => recentPeriods(period, period === 'WEEKLY' ? 12 : 12), [period]);
  const thisLabel = period === 'WEEKLY' ? '이번 주 보고 쓰기' : '이번 달 보고 쓰기';

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={period} onValueChange={(v) => setParam('period', v === 'MONTHLY' ? 'MONTHLY' : null)}>
            <TabsList aria-label="보고 주기">
              <TabsTrigger value="WEEKLY" noPanel>주간 보고</TabsTrigger>
              <TabsTrigger value="MONTHLY" noPanel>월간 보고</TabsTrigger>
            </TabsList>
          </Tabs>
          {readAll ? (
            <Tabs value={scope} onValueChange={(v) => setParam('scope', v === 'all' ? 'all' : null)}>
              <TabsList aria-label="보기 범위">
                <TabsTrigger value="mine" noPanel>내 보고</TabsTrigger>
                <TabsTrigger value="all" noPanel>전체 보고</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          {scope === 'all' ? (
            <NativeSelect aria-label="기간" className="w-auto min-w-52" value={periodStart} onChange={(e) => setParam('start', e.target.value || null)}>
              <option value="">전체 기간</option>
              {periods.map((p) => <option key={p} value={p}>{periodLabel(period, p)}</option>)}
            </NativeSelect>
          ) : null}
        </div>
        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="다른 기간 날짜"
              className="w-auto"
              value={otherDate}
              onChange={(e) => setOtherDate(e.target.value)}
            />
            <Button variant="outline" disabled={!otherDate || create.isPending} onClick={() => create.mutate(otherDate)}>
              그 기간 보고 쓰기
            </Button>
            <Button disabled={create.isPending} onClick={() => create.mutate(todayKst())}>
              <Plus />{thisLabel}
            </Button>
          </div>
        ) : null}
      </div>

      {list.error ? <ErrorState error={list.error} /> : !list.data ? <LoadingRows /> : list.data.items.length === 0 ? (
        <EmptyState
          icon={NotebookPen}
          title={scope === 'all' ? '제출된 보고가 없습니다' : '아직 작성한 보고가 없습니다'}
          description={scope === 'all' ? '구성원이 보고를 제출하면 여기에 모입니다.' : `'${thisLabel}'를 눌러 시작하세요. 지난 보고의 업무가 자동으로 불러와져 지난 대비 변화를 바로 적을 수 있습니다.`}
        />
      ) : (
        <>
          <ul className="space-y-2" aria-label="업무 보고 목록">
            {list.data.items.map((r) => (
              <li key={r.id}>
                <Link href={`/admin/work-reports/${r.id}`} className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Card className="p-4 transition-colors hover:bg-muted/40">
                    <div className="flex flex-wrap items-center gap-2">
                      {scope === 'all' ? (
                        <span className="flex items-center gap-1.5 text-sm font-medium">
                          <Avatar name={r.author.name} src={r.author.avatarUrl} className="size-6" />
                          {r.author.name}
                        </span>
                      ) : null}
                      <span className="text-sm font-semibold">{r.periodLabel}</span>
                      {r.title ? <span className="text-sm text-muted-foreground">· {r.title}</span> : null}
                      <StatusBadge status={r.status} />
                      {r.commentCount ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><MessageSquare className="size-3" />{r.commentCount}</span>
                      ) : null}
                    </div>
                    <div className="mt-1.5"><OutcomeSummary counts={r.counts} /></div>
                    {r.summaryPreview ? <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{r.summaryPreview}</p> : null}
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={list.data.page} totalPages={list.data.totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
