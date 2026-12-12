'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, Clock, Search, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet } from '@/lib/api';
import { Highlight, ResultLink, SEARCH_TYPE_ICONS } from './search-ui';
import {
  addRecent, clearRecents, isSearchType, loadRecents, MIN_QUERY, parseTypes, removeRecent, SEARCH_TYPE_LABELS,
  type SearchHit, type SearchResponse, type SearchType,
} from './search-utils';

const OVERVIEW_LIMIT = 5;
const PAGE_SIZE = 20;

function HitRow({ h, q }: { h: SearchHit; q: string }) {
  const Icon = SEARCH_TYPE_ICONS[h.type];
  return (
    <li>
      <ResultLink href={h.href} onClick={() => addRecent(q)} className="flex items-start gap-3 px-4 py-3 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="min-w-0 truncate text-sm font-medium"><Highlight text={h.title} q={q} /></span>
            {h.meta && <span className="shrink-0 text-xs text-muted-foreground">{h.meta}</span>}
          </span>
          {h.snippet && <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground"><Highlight text={h.snippet} q={q} /></span>}
        </span>
      </ResultLink>
    </li>
  );
}

/** 통합 검색 결과 화면: 전체(유형별 상위 결과) + 유형별 탭(더 보기 페이지) */
export function SearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  // 하위 호환: ?types=a (하나) → ?type=a
  const legacy = parseTypes(params.get('types'));
  const typeParam = params.get('type') ?? (legacy.length === 1 ? legacy[0] : '');
  const tab: 'all' | SearchType = isSearchType(typeParam) ? typeParam : 'all';
  const [input, setInput] = useState(q);
  const [recents, setRecents] = useState<string[]>([]);
  useEffect(() => setInput(q), [q]);
  useEffect(() => {
    setRecents(q.length >= MIN_QUERY ? addRecent(q) : loadRecents());
  }, [q]);

  const push = (nextQ: string, nextTab: 'all' | SearchType) => {
    const sp = new URLSearchParams();
    if (nextQ) sp.set('q', nextQ);
    if (nextTab !== 'all') sp.set('type', nextTab);
    router.push(`${pathname}?${sp}`);
  };

  const overview = useQuery({
    queryKey: ['search', 'overview', q],
    enabled: q.length >= MIN_QUERY,
    queryFn: () => apiGet<SearchResponse>('/search', { q, limit: OVERVIEW_LIMIT }),
  });

  const typed = useInfiniteQuery({
    queryKey: ['search', 'typed', q, tab],
    enabled: q.length >= MIN_QUERY && tab !== 'all',
    initialPageParam: 0,
    queryFn: ({ pageParam }) => apiGet<SearchResponse>('/search', { q, types: tab, limit: PAGE_SIZE, offset: pageParam }),
    getNextPageParam: (last, pages) => (last.groups[0]?.hasMore ? pages.length * PAGE_SIZE : undefined),
  });

  const groups = overview.data?.groups ?? [];
  const tabTypes: SearchType[] = groups.map((g) => g.type);
  if (tab !== 'all' && !tabTypes.includes(tab)) tabTypes.push(tab);
  const countLabel = (t: SearchType) => {
    const g = groups.find((x) => x.type === t);
    return g ? `${g.items.length}${g.hasMore ? '+' : ''}` : null;
  };

  const typedItems = typed.data?.pages.flatMap((p) => p.groups[0]?.items ?? []) ?? [];

  return (
    <>
      <PageHeader title="검색" description="문서·업무·프로젝트·거래처·계약·직원·공지·파일·받은 리포트를 권한 범위 안에서 검색합니다." />
      <form
        role="search"
        className="mb-4 flex max-w-2xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          push(input.trim(), tab);
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`검색어 (${MIN_QUERY}자 이상)`} aria-label="검색어" className="pl-9" autoFocus maxLength={100} enterKeyHint="search" />
        </div>
        <Button type="submit">검색</Button>
      </form>

      {q.length < MIN_QUERY ? (
        <>
          {recents.length > 0 && (
            <section aria-labelledby="recent-h" className="mb-6 max-w-2xl">
              <div className="mb-2 flex items-center justify-between">
                <h2 id="recent-h" className="flex items-center gap-1.5 text-sm font-semibold"><Clock className="size-4" />최근 검색</h2>
                <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setRecents(clearRecents())}>모두 지우기</button>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {recents.map((r) => (
                  <li key={r} className="inline-flex items-center rounded-full border border-border text-sm">
                    <button type="button" className="py-1 pl-3 pr-1.5" onClick={() => push(r, tab)}>{r}</button>
                    <button type="button" className="mr-1 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setRecents(removeRecent(r))} aria-label={`최근 검색어 ${r} 삭제`}>
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <EmptyState icon={Search} title={`검색어를 ${MIN_QUERY}자 이상 입력하세요`} description="어느 화면에서든 Ctrl+K(맥은 ⌘K)로 검색창을 열 수 있습니다." />
        </>
      ) : (
        <>
          <Tabs value={tab} onValueChange={(v) => push(q, v as 'all' | SearchType)} className="mb-4">
            <TabsList aria-label="검색 유형">
              <TabsTrigger value="all" noPanel>전체{overview.data ? <span className="text-xs font-normal text-muted-foreground">{overview.data.total}{groups.some((g) => g.hasMore) ? '+' : ''}</span> : null}</TabsTrigger>
              {tabTypes.map((t) => {
                const Icon = SEARCH_TYPE_ICONS[t];
                const c = countLabel(t);
                return (
                  <TabsTrigger key={t} value={t} noPanel>
                    <Icon />{SEARCH_TYPE_LABELS[t]}{c && <span className="text-xs font-normal text-muted-foreground">{c}</span>}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>

          {tab === 'all' ? (
            overview.isLoading ? (
              <LoadingRows rows={6} />
            ) : overview.error ? (
              <ErrorState error={overview.error} />
            ) : !overview.data || overview.data.total === 0 ? (
              <EmptyState icon={Search} title={`"${q}"에 대한 결과가 없습니다`} description="다른 검색어를 사용해 보세요. 접근 권한이 없는 항목은 표시되지 않습니다." />
            ) : (
              <div className="space-y-8">
                <p className="sr-only" aria-live="polite">결과 {overview.data.total}건</p>
                {groups.map((g) => {
                  const Icon = SEARCH_TYPE_ICONS[g.type];
                  return (
                    <section key={g.type} aria-labelledby={`sg-${g.type}`}>
                      <h2 id={`sg-${g.type}`} className="mb-2 flex items-center gap-2 text-sm font-semibold">
                        <Icon className="size-4" />{g.label}<span className="font-normal text-muted-foreground">{g.items.length}{g.hasMore ? '+' : ''}</span>
                        {g.hasMore && (
                          <button type="button" onClick={() => push(q, g.type)} className="ml-auto inline-flex items-center text-xs font-normal text-muted-foreground underline-offset-2 hover:underline">
                            {g.label} 더 보기<ChevronRight className="size-3.5" />
                          </button>
                        )}
                      </h2>
                      <ul className="divide-y divide-border rounded-lg border border-border">
                        {g.items.map((h) => <HitRow key={`${h.type}-${h.id}`} h={h} q={q} />)}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )
          ) : typed.isLoading ? (
            <LoadingRows rows={8} />
          ) : typed.error ? (
            <ErrorState error={typed.error} />
          ) : typedItems.length === 0 ? (
            <EmptyState icon={Search} title={`${SEARCH_TYPE_LABELS[tab]}에서 "${q}"에 대한 결과가 없습니다`} description="전체 탭에서 다른 유형의 결과를 확인해 보세요." />
          ) : (
            <>
              <ul className="divide-y divide-border rounded-lg border border-border" aria-label={`${SEARCH_TYPE_LABELS[tab]} 검색 결과`}>
                {typedItems.map((h) => <HitRow key={`${h.type}-${h.id}`} h={h} q={q} />)}
              </ul>
              {typed.hasNextPage && (
                <div className="mt-4 flex justify-center">
                  <Button variant="outline" onClick={() => typed.fetchNextPage()} disabled={typed.isFetchingNextPage}>
                    {typed.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
