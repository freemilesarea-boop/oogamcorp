'use client';
import { BarChart3, CheckCheck, ExternalLink, Inbox, Layers, List, Search, Trash2, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { useCan } from '@/lib/auth';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';
import {
  SEVERITIES, SEVERITY_LABELS, SEVERITY_VARIANT, STATUSES, STATUS_LABELS, useBulkUpdateReports, useDeleteReport, useReport, useReportGroups, useReports,
  useReportSources, type QuickFilter, type ReportDetail, type ReportGroup, type ReportSeverity, type ReportStatus,
} from './api';
import { Markdown, safeHref } from './markdown';
import { ReportStatsView } from './report-stats';
import { ReportControls, ReportNotes, StatusBadge } from './report-workflow';

const QUICK: { value: QuickFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'open', label: '열린 것' },
  { value: 'mine', label: '내 담당' },
  { value: 'unassigned', label: '미배정' },
];
const isQuick = (v: string | null): v is QuickFilter => QUICK.some((q) => q.value === v);

const DESKTOP = '(min-width: 1024px)';
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(DESKTOP);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(DESKTOP).matches,
    () => true,
  );
}

export function SeverityBadge({ severity }: { severity: ReportSeverity }) {
  return <Badge variant={SEVERITY_VARIANT[severity]}>{SEVERITY_LABELS[severity]}</Badge>;
}

/** 받은 리포트: 왼쪽 목록 + 오른쪽 상세 (모바일은 전체 화면 대화상자) */
export function ReportsView() {
  const can = useCan();
  const allowed = can('reports.read');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get('id');
  const isDesktop = useIsDesktop();
  const [source, setSource] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const initialQuick = params.get('quick');
  const [quick, setQuick] = useState<QuickFilter>(isQuick(initialQuick) ? initialQuick : 'all');
  const [grouped, setGrouped] = useState(false);
  const [group, setGroup] = useState<ReportGroup | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [tab, setTab] = useState(params.get('tab') === 'stats' ? 'stats' : 'list');
  const manage = can('reports.manage');

  const list = useReports({ source, severity, status, quick, group: group?.key, q: q.trim(), page }, allowed && !grouped);
  const sources = useReportSources(allowed);
  const bulk = useBulkUpdateReports();
  const resetPage = () => { setPage(1); setSelected([]); };

  const bulkStatus = (next: ReportStatus) =>
    bulk.mutate({ ids: selected, status: next }, {
      onSuccess: (r) => { toast.success(`${r.statusChanged}건을 '${STATUS_LABELS[next]}'(으)로 바꿨습니다.`); setSelected([]); },
      onError: (e) => toast.error((e as Error).message),
    });

  const setOpen = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set('id', id);
    else sp.delete('id');
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };

  if (!allowed) {
    return (
      <>
        <PageHeader title="받은 리포트" />
        <EmptyState icon={Inbox} title="받은 리포트 열람 권한이 없습니다" />
      </>
    );
  }

  const filtered = !!(source || severity || status || q || group || quick !== 'all');
  const pageIds = list.data?.items.map((r) => r.id) ?? [];
  const allChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));

  return (
    <>
      <PageHeader title="받은 리포트" description="Claude 루틴 등 외부 연동에서 보낸 점검 결과와 정기 보고를 모아 보고 처리합니다." />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="list"><List />목록</TabsTrigger>
          <TabsTrigger value="stats"><BarChart3 />통계</TabsTrigger>
        </TabsList>
        <TabsContent value="stats" className="mt-0">
          {tab === 'stats' && <ReportStatsView />}
        </TabsContent>
        <TabsContent value="list" className="mt-0">
          <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="빠른 필터">
            {QUICK.map((f) => (
              <Button
                key={f.value}
                size="sm"
                variant={quick === f.value ? 'default' : 'outline'}
                aria-pressed={quick === f.value}
                onClick={() => { setQuick(f.value); resetPage(); }}
              >
                {f.label}
              </Button>
            ))}
            <Button
              size="sm"
              variant={grouped ? 'default' : 'ghost'}
              aria-pressed={grouped}
              className="ml-auto"
              onClick={() => { setGrouped((v) => !v); setSelected([]); }}
            >
              <Layers />묶어 보기
            </Button>
          </div>
          {group && !grouped && (
            <div className="mb-2 flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs">
              <Layers className="size-3.5 text-muted-foreground" aria-hidden />
              <span className="truncate">묶음: <b className="font-medium">{group.title}</b> 외 같은 유형</span>
              <Button size="sm" variant="ghost" className="ml-auto h-6 px-2" onClick={() => { setGroup(null); resetPage(); }} aria-label="묶음 필터 해제"><X />해제</Button>
            </div>
          )}
          <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-center">
            <div className="relative sm:col-span-3 lg:w-72">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => { setQ(e.target.value); resetPage(); }} placeholder="제목·내용 검색" className="pl-8" aria-label="리포트 검색" />
            </div>
            <NativeSelect value={source} onChange={(e) => { setSource(e.target.value); resetPage(); }} aria-label="출처" className="lg:w-44">
              <option value="">모든 출처</option>
              {(sources.data ?? []).map((s) => <option key={s.source} value={s.source}>{s.source} ({s.count})</option>)}
            </NativeSelect>
            <NativeSelect value={severity} onChange={(e) => { setSeverity(e.target.value); resetPage(); }} aria-label="중요도" className="lg:w-32">
              <option value="">모든 중요도</option>
              {SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}
            </NativeSelect>
            <NativeSelect value={status} onChange={(e) => { setStatus(e.target.value); resetPage(); }} aria-label="처리 상태" className="lg:w-32">
              <option value="">모든 상태</option>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
            </NativeSelect>
            {filtered && <Button variant="ghost" size="sm" onClick={() => { setSource(''); setSeverity(''); setStatus(''); setQ(''); setGroup(null); setQuick('all'); resetPage(); }}>필터 초기화</Button>}
          </div>

          {manage && selected.length > 0 && !grouped && (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" role="region" aria-label="선택한 리포트 처리">
              <span className="font-medium">{selected.length}건 선택</span>
              <NativeSelect
                aria-label="선택한 리포트 상태 변경"
                value=""
                disabled={bulk.isPending}
                onChange={(e) => e.target.value && bulkStatus(e.target.value as ReportStatus)}
                className="w-40"
              >
                <option value="">상태 바꾸기…</option>
                {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
              </NativeSelect>
              <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => bulkStatus('RESOLVED')}><CheckCheck />해결</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected([])}>선택 해제</Button>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <section aria-label="리포트 목록" className="min-w-0">
              {grouped ? (
                <GroupList
                  manage={manage}
                  onPick={(g) => { setGroup(g); setGrouped(false); setQuick('all'); setStatus(''); resetPage(); }}
                />
              ) : list.isLoading ? <LoadingRows /> : list.isError ? <ErrorState error={list.error} /> : !list.data || list.data.items.length === 0 ? (
                <EmptyState
                  icon={Inbox}
                  title={filtered ? '조건에 맞는 리포트가 없습니다' : '아직 받은 리포트가 없습니다'}
                  description={filtered ? undefined : can('integrations.manage') ? '설정 › 외부 연동에서 토큰을 만들어 Claude 루틴에 등록하세요.' : undefined}
                />
              ) : (
                <>
                  {manage && (
                    <label className="mb-1 flex w-fit items-center gap-2 px-3 text-xs text-muted-foreground">
                      <Checkbox
                        checked={allChecked}
                        onCheckedChange={(v) => setSelected(v ? [...new Set([...selected, ...pageIds])] : selected.filter((id) => !pageIds.includes(id)))}
                        aria-label="이 페이지 모두 선택"
                      />
                      이 페이지 모두 선택
                    </label>
                  )}
                  <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {list.data.items.map((r) => (
                      <li key={r.id} className="flex items-stretch">
                        {manage && (
                          <span className="flex items-start pl-3 pt-3">
                            <Checkbox
                              checked={selected.includes(r.id)}
                              onCheckedChange={(v) => setSelected(v ? [...selected, r.id] : selected.filter((x) => x !== r.id))}
                              aria-label={`선택: ${r.title}`}
                            />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setOpen(r.id)}
                          aria-current={openId === r.id ? 'true' : undefined}
                          className={cn(
                            'flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:bg-muted/60',
                            (r.status === 'RESOLVED' || r.status === 'IGNORED') && 'opacity-70',
                            openId === r.id && 'bg-muted',
                            r.severity === 'ERROR' && 'border-l-2 border-l-red-500',
                            r.severity === 'WARNING' && 'border-l-2 border-l-amber-500',
                          )}
                        >
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <SeverityBadge severity={r.severity} />
                            <StatusBadge status={r.status} />
                            <span className="truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">{r.source}</span>
                            {r.kind && <span className="truncate">{r.kind}</span>}
                            {r.assignee && <span className="truncate">· {r.assignee.name}</span>}
                            <time className="ml-auto shrink-0 tabular-nums" dateTime={r.createdAt} title={formatDateTime(r.createdAt)}>{timeAgo(r.createdAt)}</time>
                          </div>
                          <span className="line-clamp-2 text-sm font-medium">{r.title}</span>
                          {r.body && <span className="line-clamp-1 text-xs text-muted-foreground">{r.body.replace(/[#*_`>|-]/g, ' ').replace(/\s+/g, ' ').trim()}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <Pagination page={list.data.page} totalPages={list.data.totalPages} onChange={setPage} />
                </>
              )}
            </section>

            {isDesktop ? (
              <section aria-label="리포트 상세" className="min-w-0">
                {openId ? (
                  <div className="sticky top-4 rounded-lg border border-border p-5">
                    <ReportDetailPanel id={openId} onDeleted={() => setOpen(null)} />
                  </div>
                ) : (
                  <div className="hidden h-full min-h-48 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground lg:flex">
                    목록에서 리포트를 선택하세요.
                  </div>
                )}
              </section>
            ) : (
              <Dialog open={!!openId} onOpenChange={(o) => !o && setOpen(null)}>
                <DialogContent wide className="h-[100dvh] max-h-[100dvh] w-full max-w-none rounded-none sm:h-auto sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:max-w-3xl sm:rounded-xl">
                  {openId && <ReportDetailPanel id={openId} onDeleted={() => setOpen(null)} inDialog />}
                </DialogContent>
              </Dialog>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}

/** 묶어 보기: 출처·종류·제목 유형이 같은 반복 리포트를 한 줄로 */
function GroupList({ manage, onPick }: { manage: boolean; onPick: (g: ReportGroup) => void }) {
  const [days, setDays] = useState(7);
  const groups = useReportGroups(days);
  const bulk = useBulkUpdateReports();

  const resolveAll = (g: ReportGroup) =>
    bulk.mutate({ groupKey: g.key, status: 'RESOLVED' }, {
      onSuccess: (r) => toast.success(`같은 묶음 ${r.statusChanged}건을 해결 처리했습니다.`),
      onError: (e) => toast.error((e as Error).message),
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <NativeSelect value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="묶음 기간" className="w-32">
          <option value={1}>최근 1일</option>
          <option value={7}>최근 7일</option>
          <option value={30}>최근 30일</option>
        </NativeSelect>
        <span className="text-xs text-muted-foreground">반복 알림은 숫자·시각을 빼고 같은 제목끼리 묶습니다.</span>
      </div>
      {groups.isLoading ? <LoadingRows /> : groups.isError ? <ErrorState error={groups.error} /> : !groups.data?.groups.length ? (
        <EmptyState icon={Layers} title="이 기간에 받은 리포트가 없습니다" />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border" aria-label="리포트 묶음">
          {groups.data.groups.map((g) => (
            <li key={g.key} className="flex items-stretch">
              <button type="button" onClick={() => onPick(g)} className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5 text-left hover:bg-muted/60">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <SeverityBadge severity={g.maxSeverity} />
                  <span className="truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">{g.source}</span>
                  {g.kind && <span className="truncate">{g.kind}</span>}
                  <time className="ml-auto shrink-0 tabular-nums" dateTime={g.lastAt} title={formatDateTime(g.lastAt)}>{timeAgo(g.lastAt)}</time>
                </div>
                <span className="line-clamp-1 text-sm font-medium">{g.title}</span>
                <span className="text-xs text-muted-foreground">
                  <b className="font-semibold text-foreground tabular-nums">{g.count}건</b>
                  {g.openCount > 0 ? <> · 열림 <span className="tabular-nums">{g.openCount}</span></> : ' · 모두 처리됨'}
                  {g.count > 1 && <> · 처음 {formatDateTime(g.firstAt)}</>}
                </span>
              </button>
              {manage && g.openCount > 0 && (
                <span className="flex items-center pr-3">
                  <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => resolveAll(g)} aria-label={`같은 묶음 모두 해결: ${g.title}`}>
                    <CheckCheck />모두 해결
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportDetailPanel({ id, onDeleted, inDialog }: { id: string; onDeleted: () => void; inDialog?: boolean }) {
  const can = useCan();
  const detail = useReport(id);
  const del = useDeleteReport();
  const [confirm, setConfirm] = useState(false);

  if (detail.isLoading) return <LoadingRows rows={4} />;
  if (detail.isError || !detail.data) {
    return (
      <>
        {inDialog && <DialogTitle className="sr-only">리포트</DialogTitle>}
        <ErrorState error={detail.error ?? new Error('리포트를 찾을 수 없습니다.')} />
      </>
    );
  }
  const r: ReportDetail = detail.data;
  const link = safeHref(r.link);
  const Title = inDialog ? DialogTitle : 'h2';

  return (
    <article className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5 pr-6 text-xs text-muted-foreground">
        <SeverityBadge severity={r.severity} />
        <StatusBadge status={r.status} />
        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">{r.source}</span>
        {r.kind && <span>{r.kind}</span>}
      </div>
      <Title className="text-lg font-semibold leading-snug tracking-tight">{r.title}</Title>
      {inDialog ? (
        <DialogDescription className="text-xs">
          받은 시각 {formatDateTime(r.createdAt)}{r.occurredAt !== r.createdAt ? ` · 발생 ${formatDateTime(r.occurredAt)}` : ''}
        </DialogDescription>
      ) : (
        <p className="text-xs text-muted-foreground">
          받은 시각 {formatDateTime(r.createdAt)}{r.occurredAt !== r.createdAt ? ` · 발생 ${formatDateTime(r.occurredAt)}` : ''}
        </p>
      )}
      <ReportControls report={r} />
      <div className="flex flex-wrap gap-2">
        {link && (
          <Button asChild variant="outline" size="sm">
            <a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink />원문 열기</a>
          </Button>
        )}
        {can('integrations.manage') && (
          <Button variant="ghost" size="sm" className="text-danger" onClick={() => setConfirm(true)}><Trash2 />삭제</Button>
        )}
      </div>
      <div className="border-t border-border pt-3">
        {r.body ? <Markdown source={r.body} /> : <p className="text-sm text-muted-foreground">본문이 없습니다.</p>}
      </div>
      {r.token && <p className="text-[11px] text-muted-foreground">보낸 연동: {r.token.name} ({r.token.prefix}…)</p>}
      <ReportNotes id={r.id} />

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="이 리포트를 삭제할까요?"
        description="삭제한 리포트는 되돌릴 수 없습니다."
        confirmLabel="삭제"
        onConfirm={() =>
          del.mutateAsync(r.id).then(
            () => { toast.success('리포트를 삭제했습니다.'); onDeleted(); },
            (e: unknown) => { toast.error((e as Error).message); throw e; },
          )
        }
      />
    </article>
  );
}
