'use client';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, type Paginated } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { StatusBadge } from '@/features/surveys/status-badge';
import { ANONYMITY_LABELS, type SurveyListItem } from '@/features/surveys/types';

type Tab = 'open' | 'mine' | 'closed';

export default function SurveysPage() {
  const can = useCan();
  const [tab, setTab] = useState<Tab>('open');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['surveys', 'list', tab, q, page],
    queryFn: () => apiGet<Paginated<SurveyListItem>>('/surveys', { tab, q: q || undefined, page, pageSize: 20 }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="설문"
        description="사내 설문·투표에 참여하고 결과를 확인합니다. 익명 설문은 응답자를 기록하지 않습니다."
        actions={can('surveys.create') ? <Button size="sm" asChild><Link href="/admin/surveys/new"><Plus />설문 만들기</Link></Button> : undefined}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => { setTab(v as Tab); setPage(1); }}>
          <TabsList>
            <TabsTrigger noPanel value="open">진행 중</TabsTrigger>
            {can('surveys.create') && <TabsTrigger noPanel value="mine">내가 만든</TabsTrigger>}
            <TabsTrigger noPanel value="closed">마감</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="제목 검색" className="pl-8" aria-label="설문 검색" />
        </div>
      </div>
      {list.isLoading ? <LoadingRows rows={6} /> : list.error ? <ErrorState error={list.error} /> : !list.data?.items.length ? (
        <EmptyState icon={ClipboardList} title={tab === 'open' ? '진행 중인 설문이 없습니다' : tab === 'mine' ? '만든 설문이 없습니다' : '마감된 설문이 없습니다'} />
      ) : (
        <>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {list.data.items.map((s) => (
              <li key={s.id}>
                <Link href={`/admin/surveys/${s.id}`} className="flex flex-col gap-1 px-4 py-3.5 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={s.effectiveStatus} />
                      {s.kind === 'POLL' && <Badge variant="outline">공지 투표</Badge>}
                      <Badge variant="muted">{ANONYMITY_LABELS[s.anonymity]}</Badge>
                      <span className="truncate text-[15px] font-medium">{s.title}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {s.author?.name ?? '알 수 없음'} · 문항 {s.questionCount}개{s.closesAt ? ` · 마감 ${formatDateTime(s.closesAt)}` : ''}
                      {s.responseCount !== undefined ? ` · 응답 ${s.responseCount}명` : ''}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {s.responded ? <Badge variant="success">응답함</Badge> : s.effectiveStatus === 'OPEN' ? <Badge variant="info">미응답</Badge> : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={page} totalPages={list.data.totalPages} onChange={setPage} />
        </>
      )}
    </>
  );
}
