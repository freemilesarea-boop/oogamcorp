'use client';
import { ExternalLink, Inbox, Search, Trash2 } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { useCan } from '@/lib/auth';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';
import {
  SEVERITIES, SEVERITY_LABELS, SEVERITY_VARIANT, useDeleteReport, useReport, useReports, useReportSources, type ReportDetail, type ReportSeverity,
} from './api';
import { Markdown, safeHref } from './markdown';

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
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const list = useReports({ source, severity, q: q.trim(), page }, allowed);
  const sources = useReportSources(allowed);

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

  const filtered = !!(source || severity || q);

  return (
    <>
      <PageHeader title="받은 리포트" description="Claude 루틴 등 외부 연동에서 보낸 점검 결과와 정기 보고를 모아 봅니다." />
      <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-center">
        <div className="relative sm:col-span-3 lg:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="제목·내용 검색" className="pl-8" aria-label="리포트 검색" />
        </div>
        <NativeSelect value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} aria-label="출처" className="lg:w-44">
          <option value="">모든 출처</option>
          {(sources.data ?? []).map((s) => <option key={s.source} value={s.source}>{s.source} ({s.count})</option>)}
        </NativeSelect>
        <NativeSelect value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }} aria-label="중요도" className="lg:w-32">
          <option value="">모든 중요도</option>
          {SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}
        </NativeSelect>
        {filtered && <Button variant="ghost" size="sm" onClick={() => { setSource(''); setSeverity(''); setQ(''); setPage(1); }}>필터 초기화</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label="리포트 목록" className="min-w-0">
          {list.isLoading ? <LoadingRows /> : list.isError ? <ErrorState error={list.error} /> : !list.data || list.data.items.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title={filtered ? '조건에 맞는 리포트가 없습니다' : '아직 받은 리포트가 없습니다'}
              description={filtered ? undefined : can('integrations.manage') ? '설정 › 외부 연동에서 토큰을 만들어 Claude 루틴에 등록하세요.' : undefined}
            />
          ) : (
            <>
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                {list.data.items.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(r.id)}
                      aria-current={openId === r.id ? 'true' : undefined}
                      className={cn(
                        'flex w-full flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:bg-muted/60',
                        openId === r.id && 'bg-muted',
                        r.severity === 'ERROR' && 'border-l-2 border-l-red-500',
                        r.severity === 'WARNING' && 'border-l-2 border-l-amber-500',
                      )}
                    >
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <SeverityBadge severity={r.severity} />
                        <span className="truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">{r.source}</span>
                        {r.kind && <span className="truncate">{r.kind}</span>}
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
    </>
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
