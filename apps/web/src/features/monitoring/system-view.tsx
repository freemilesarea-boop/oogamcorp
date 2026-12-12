'use client';
import { Activity, AlarmClock, AlertOctagon, CheckCircle2, ChevronDown, Database, EyeOff, Gauge, RotateCcw, Search, ServerCrash, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/lib/auth';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';
import {
  CRON_LABELS, CRON_VARIANT, PERIOD_LABELS, SOURCE_LABELS, STATUS_LABELS, STATUS_VARIANT, formatMs, useCrons, useErrorGroup, useErrorGroups, useSetErrorStatus, useSlowRoutes, useSummary,
  type ErrorFilter, type ErrorSource, type ErrorStatus, type Period,
} from './api';

function Kpi({ icon: Icon, label, value, sub, tone }: { icon: typeof Activity; label: string; value: string; sub?: string; tone?: 'danger' | 'warning' | 'ok' }) {
  return (
    <Card data-testid="system-card">
      <CardContent className="p-4">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className={cn('size-3.5', tone === 'danger' && 'text-red-600', tone === 'warning' && 'text-amber-600', tone === 'ok' && 'text-green-600')} aria-hidden />
          {label}
        </p>
        <p className="mt-1 truncate text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        {sub && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={sub}>{sub}</p>}
      </CardContent>
    </Card>
  );
}

function SummaryCards() {
  const s = useSummary();
  if (s.isLoading) return <LoadingRows rows={2} />;
  if (s.error || !s.data) return <ErrorState error={s.error ?? new Error('요약을 불러오지 못했습니다.')} />;
  const d = s.data;
  const slow = d.slowRoutes[0];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi icon={ServerCrash} label="24시간 오류" value={d.errors24h.toLocaleString('ko-KR')} sub={`새 오류 종류 ${d.newGroups24h}개`} tone={d.errors24h ? 'danger' : 'ok'} />
      <Kpi icon={AlertOctagon} label="열린 오류 그룹" value={d.openGroups.toLocaleString('ko-KR')} sub="해결·무시 처리 전" tone={d.openGroups ? 'warning' : 'ok'} />
      <Kpi
        icon={Gauge}
        label="가장 느린 요청 (24시간)"
        value={slow ? formatMs(slow.maxMs) : '없음'}
        sub={slow ? `${slow.method} ${slow.route}` : `${formatMs(d.slowRequestMs)} 이상 걸린 요청 없음`}
        tone={slow ? 'warning' : 'ok'}
      />
      <Kpi
        icon={AlarmClock}
        label="예약 작업"
        value={d.cron.total ? `${d.cron.ok}/${d.cron.total} 정상` : '비활성'}
        sub={d.cron.problems ? `문제 ${d.cron.problems}건 · DB 응답 ${formatMs(d.dbLatencyMs)}` : `DB 응답 ${formatMs(d.dbLatencyMs)}`}
        tone={d.cron.problems ? 'danger' : 'ok'}
      />
    </div>
  );
}

function ErrorsTab() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const openId = params.get('group');
  const [f, setF] = useState<ErrorFilter>({ status: 'OPEN', source: '', period: '7d', q: '', page: 1 });
  const set = (patch: Partial<ErrorFilter>) => setF({ ...f, ...patch, page: patch.page ?? 1 });
  const list = useErrorGroups(f);
  const open = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set('group', id);
    else sp.delete('group');
    const q = sp.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };
  const filtered = !!(f.status !== 'OPEN' || f.source || f.period !== '7d' || f.q);

  return (
    <>
      <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
        <NativeSelect value={f.status} onChange={(e) => set({ status: e.target.value as ErrorStatus | '' })} className="lg:w-32" aria-label="상태">
          <option value="">모든 상태</option>
          {(Object.keys(STATUS_LABELS) as ErrorStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
        </NativeSelect>
        <NativeSelect value={f.source} onChange={(e) => set({ source: e.target.value as ErrorSource | '' })} className="lg:w-40" aria-label="발생 위치">
          <option value="">모든 위치</option>
          {(Object.keys(SOURCE_LABELS) as ErrorSource[]).map((k) => <option key={k} value={k}>{SOURCE_LABELS[k]}</option>)}
        </NativeSelect>
        <NativeSelect value={f.period} onChange={(e) => set({ period: e.target.value as Period })} className="lg:w-36" aria-label="기간 (마지막 발생 기준)">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((k) => <option key={k} value={k}>{PERIOD_LABELS[k]}</option>)}
        </NativeSelect>
        <div className="relative lg:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="메시지·경로 검색" className="pl-8" aria-label="메시지·경로 검색" />
        </div>
        {filtered && <Button variant="ghost" size="sm" onClick={() => setF({ status: 'OPEN', source: '', period: '7d', q: '', page: 1 })}><X />초기화</Button>}
      </div>
      {list.isLoading ? <LoadingRows rows={6} /> : list.error ? <ErrorState error={list.error} /> : !list.data?.items.length ? (
        <EmptyState icon={CheckCircle2} title={filtered ? '조건에 맞는 오류가 없습니다' : '열린 오류가 없습니다'} description="새 오류가 생기면 대표·경영진에게 알림이 갑니다." />
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>오류</TH>
                <TH className="hidden md:table-cell">위치</TH>
                <TH className="w-20 text-right">횟수</TH>
                <TH className="hidden w-32 sm:table-cell">마지막 발생</TH>
                <TH className="w-20">상태</TH>
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((g) => (
                <TR key={g.id} className="cursor-pointer hover:bg-muted/40" onClick={() => open(g.id)}>
                  <TD className="max-w-0">
                    <button type="button" className="block w-full truncate text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); open(g.id); }} title={g.message}>
                      {g.message}
                    </button>
                    <span className="block truncate font-mono text-xs text-muted-foreground">{g.method ? `${g.method} ` : ''}{g.route ?? '-'}</span>
                  </TD>
                  <TD className="hidden md:table-cell"><Badge variant="outline">{SOURCE_LABELS[g.source]}</Badge></TD>
                  <TD className="text-right tabular-nums">{g.occurrences.toLocaleString('ko-KR')}</TD>
                  <TD className="hidden whitespace-nowrap text-muted-foreground sm:table-cell" title={formatDateTime(g.lastSeenAt)}>{timeAgo(g.lastSeenAt)}</TD>
                  <TD><Badge variant={STATUS_VARIANT[g.status]}>{STATUS_LABELS[g.status]}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <div className="mt-2 flex items-center justify-between text-sm text-muted-foreground">
            <span className="tabular-nums">총 {list.data.total.toLocaleString('ko-KR')}종류</span>
            <Pagination page={f.page} totalPages={list.data.totalPages} onChange={(p) => set({ page: p })} />
          </div>
        </>
      )}
      <Dialog open={!!openId} onOpenChange={(o) => !o && open(null)}>
        <DialogContent className="left-auto right-0 top-0 h-[100dvh] max-h-[100dvh] w-full max-w-2xl translate-x-0 translate-y-0 content-start rounded-none sm:rounded-l-xl">
          {openId && <ErrorDetail id={openId} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ErrorDetail({ id }: { id: string }) {
  const q = useErrorGroup(id);
  const setStatus = useSetErrorStatus();
  const [expanded, setExpanded] = useState<string | null>(null);
  if (q.isLoading) return <><DialogTitle className="sr-only">오류 상세</DialogTitle><LoadingRows rows={6} /></>;
  if (q.error || !q.data) return <><DialogTitle className="sr-only">오류 상세</DialogTitle><ErrorState error={q.error ?? new Error('오류를 찾을 수 없습니다.')} /></>;
  const g = q.data;
  const change = (status: ErrorStatus, msg: string) =>
    setStatus.mutate({ id: g.id, status }, { onSuccess: () => toast.success(msg), onError: (e) => toast.error((e as Error).message) });
  const first = g.events.find((e) => e.stack) ?? g.events[0];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="pr-8">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Badge variant={STATUS_VARIANT[g.status]}>{STATUS_LABELS[g.status]}</Badge>
          <Badge variant="outline">{SOURCE_LABELS[g.source]}</Badge>
          {g.statusCode && <Badge variant="muted">{g.statusCode}</Badge>}
        </div>
        <DialogTitle className="break-words text-base">{g.message}</DialogTitle>
        <DialogDescription className="mt-1 font-mono text-xs">{g.method ? `${g.method} ` : ''}{g.route ?? '경로 정보 없음'}</DialogDescription>
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted-foreground">총 발생</dt><dd className="font-semibold tabular-nums">{g.occurrences.toLocaleString('ko-KR')}회</dd></div>
        <div><dt className="text-xs text-muted-foreground">처음</dt><dd className="tabular-nums">{formatDateTime(g.firstSeenAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">마지막</dt><dd className="tabular-nums">{formatDateTime(g.lastSeenAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">상태 변경</dt><dd>{g.statusChangedBy?.name ?? (g.statusChangedAt ? '자동(재발)' : '-')}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2">
        {g.status !== 'RESOLVED' && <Button size="sm" disabled={setStatus.isPending} onClick={() => change('RESOLVED', '해결 처리했습니다. 다시 발생하면 자동으로 열립니다.')}><CheckCircle2 />해결</Button>}
        {g.status !== 'IGNORED' && <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => change('IGNORED', '무시 처리했습니다. 발생 횟수만 집계합니다.')}><EyeOff />무시</Button>}
        {g.status !== 'OPEN' && <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => change('OPEN', '다시 열었습니다.')}><RotateCcw />다시 열기</Button>}
      </div>
      {first?.stack && (
        <section>
          <h3 className="mb-1.5 text-sm font-semibold">스택</h3>
          <pre className="max-h-72 overflow-auto rounded-md bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">{first.stack}</pre>
        </section>
      )}
      <section>
        <h3 className="mb-1.5 text-sm font-semibold">최근 발생 <span className="font-normal text-muted-foreground">(같은 오류는 1분에 한 건만 기록, 그 사이 발생은 횟수로 표시)</span></h3>
        {!g.events.length ? <p className="text-sm text-muted-foreground">보관 중인 발생 기록이 없습니다 (30일 보관).</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {g.events.map((e) => (
              <li key={e.id} className="p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">{formatDateTime(e.createdAt)}</span>
                  {e.repeats > 0 && <Badge variant="muted">+{e.repeats}회</Badge>}
                  <span className="truncate text-muted-foreground">{e.user?.name ?? '비로그인'}</span>
                  {(e.stack || e.userAgent || e.requestId) && (
                    <Button variant="ghost" size="icon-sm" className="ml-auto" aria-expanded={expanded === e.id} aria-label="발생 상세" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
                      <ChevronDown className={cn('transition-transform', expanded === e.id && 'rotate-180')} />
                    </Button>
                  )}
                </div>
                {e.route && <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{e.method ? `${e.method} ` : ''}{e.route}</p>}
                {expanded === e.id && (
                  <div className="mt-2 space-y-1.5">
                    {e.userAgent && <p className="break-all text-xs text-muted-foreground">User-Agent: {e.userAgent}</p>}
                    {e.requestId && <p className="break-all font-mono text-xs text-muted-foreground">요청 ID: {e.requestId}</p>}
                    {e.stack && <pre className="max-h-60 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[11px]">{e.stack}</pre>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SlowTab() {
  const [period, setPeriod] = useState<Period>('24h');
  const q = useSlowRoutes(period);
  const s = useSummary();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <NativeSelect value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="w-36" aria-label="기간">
          {(['24h', '7d', '30d', '90d'] as Period[]).map((k) => <option key={k} value={k}>{PERIOD_LABELS[k]}</option>)}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">
          {s.data ? `${formatMs(s.data.slowRequestMs)} 이상 걸린 요청과 서버 오류(5xx) 요청만 시간 단위로 집계합니다.` : '느린 요청·서버 오류 요청만 집계합니다.'}
        </p>
      </div>
      {q.isLoading ? <LoadingRows rows={5} /> : q.error ? <ErrorState error={q.error} /> : !q.data?.length ? (
        <EmptyState icon={Gauge} title="느린 요청이 없습니다" />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>경로</TH>
              <TH className="w-20 text-right">느림</TH>
              <TH className="w-20 text-right">오류</TH>
              <TH className="hidden w-24 text-right sm:table-cell">평균</TH>
              <TH className="w-24 text-right">최대</TH>
            </TR>
          </THead>
          <TBody>
            {q.data.map((r) => (
              <TR key={`${r.method} ${r.route}`}>
                <TD className="max-w-0"><span className="block truncate font-mono text-xs" title={r.route}><span className="text-muted-foreground">{r.method}</span> {r.route}</span></TD>
                <TD className="text-right tabular-nums">{r.slowCount.toLocaleString('ko-KR')}</TD>
                <TD className={cn('text-right tabular-nums', r.errorCount > 0 && 'text-red-600')}>{r.errorCount.toLocaleString('ko-KR')}</TD>
                <TD className="hidden text-right tabular-nums sm:table-cell">{formatMs(r.avgMs)}</TD>
                <TD className="text-right font-medium tabular-nums">{formatMs(r.maxMs)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}

function CronTab() {
  const q = useCrons();
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error ?? new Error('예약 작업 상태를 불러오지 못했습니다.')} />;
  return (
    <>
      <Table>
        <THead>
          <TR>
            <TH>작업</TH>
            <TH className="w-28">상태</TH>
            <TH className="hidden w-40 md:table-cell">마지막 실행</TH>
            <TH className="hidden w-24 text-right sm:table-cell">소요</TH>
            <TH className="hidden w-24 text-right lg:table-cell">24시간 실패</TH>
          </TR>
        </THead>
        <TBody>
          {q.data.map((c) => (
            <TR key={c.key}>
              <TD>
                <span className="font-medium">{c.label}</span>
                <span className="block font-mono text-xs text-muted-foreground">{c.schedule} (UTC) · {c.path}</span>
                {c.lastRun?.status === 'FAILED' && c.lastRun.error && <span className="mt-0.5 block truncate text-xs text-red-600" title={c.lastRun.error}>{c.lastRun.error}</span>}
              </TD>
              <TD><Badge variant={CRON_VARIANT[c.health]}>{CRON_LABELS[c.health]}</Badge></TD>
              <TD className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{c.lastRun ? <span title={formatDateTime(c.lastRun.startedAt)}>{timeAgo(c.lastRun.startedAt)}</span> : '-'}</TD>
              <TD className="hidden text-right tabular-nums sm:table-cell">{c.lastRun ? formatMs(c.lastRun.durationMs) : '-'}</TD>
              <TD className={cn('hidden text-right tabular-nums lg:table-cell', c.failures24h > 0 && 'text-red-600')}>{c.failures24h}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className="mt-2 text-xs text-muted-foreground">정해진 간격보다 오래(하루 작업은 30시간, 15분 작업은 25분) 실행되지 않으면 &lsquo;지연&rsquo;으로 표시합니다. 비활성은 이 배포에서 해당 기능이나 CRON_SECRET 이 꺼져 있다는 뜻입니다.</p>
    </>
  );
}

/** 시스템 상태 (오류·느린 요청·예약 작업) — system.monitor 권한자(대표·경영진) */
export function SystemView() {
  const can = useCan();
  if (!can('system.monitor')) {
    return (
      <>
        <PageHeader title="시스템 상태" />
        <EmptyState icon={Activity} title="시스템 상태를 볼 권한이 없습니다" />
      </>
    );
  }
  return (
    <>
      <PageHeader title="시스템 상태" description="운영 사이트에서 발생한 오류, 느린 요청, 예약 작업 실행 상태입니다. 1분마다 새로 고칩니다." />
      <SummaryCards />
      <Tabs defaultValue="errors" className="mt-6">
        <TabsList>
          <TabsTrigger value="errors"><ServerCrash />오류</TabsTrigger>
          <TabsTrigger value="slow"><Gauge />느린 요청</TabsTrigger>
          <TabsTrigger value="cron"><AlarmClock />예약 작업</TabsTrigger>
        </TabsList>
        <TabsContent value="errors"><ErrorsTab /></TabsContent>
        <TabsContent value="slow"><SlowTab /></TabsContent>
        <TabsContent value="cron"><CronTab /></TabsContent>
      </Tabs>
      <p className="mt-6 flex items-center gap-1.5 text-xs text-muted-foreground"><Database className="size-3.5" aria-hidden />오류 기록은 30일, 요청 지표·예약 작업 기록은 90일 보관 후 매일 자동 삭제됩니다. 요청 본문·쿠키·비밀번호는 저장하지 않습니다.</p>
    </>
  );
}
