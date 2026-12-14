'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, History } from 'lucide-react';
import { Fragment, useState } from 'react';
import { actionDef, AUTOMATION_RUN_STATUS_LABELS, type AutomationRunStatus } from '@oogam/shared';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { NativeSelect } from '@/components/ui/input';
import { apiGet, type Paginated } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { RUN_STATUS_VARIANT, runStatusLabel } from './automation-utils';
import type { AutomationRunRow } from './types';

const RESULT_VARIANT = { SUCCESS: 'success', FAILED: 'danger', RETRY: 'warning', SKIPPED: 'muted' } as const;
const RESULT_LABEL = { SUCCESS: '성공', FAILED: '실패', RETRY: '재시도 예정', SKIPPED: '건너뜀' } as const;

/** 규칙별 실행 기록 (상태·사건 요약·작업별 결과·오류) */
export function RunHistory({ ruleId }: { ruleId: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<AutomationRunStatus | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['automations', 'runs', ruleId, page, status],
    queryFn: () => apiGet<Paginated<AutomationRunRow>>(`/automations/rules/${ruleId}/runs`, { page, pageSize: 20, status: status || undefined }),
    placeholderData: (prev) => prev,
    refetchInterval: 15_000,
  });
  return (
    <div className="space-y-3">
      <NativeSelect className="w-40" value={status} onChange={(e) => { setStatus(e.target.value as AutomationRunStatus | ''); setPage(1); }} aria-label="실행 상태">
        <option value="">모든 상태</option>
        {Object.entries(AUTOMATION_RUN_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </NativeSelect>
      {q.isLoading ? <LoadingRows rows={4} /> : q.error ? <ErrorState error={q.error} /> : !q.data?.items.length ? (
        <EmptyState icon={History} title="아직 실행 기록이 없습니다" description="조건에 맞는 사건이 생기면 여기에 기록됩니다." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm" data-testid="run-history">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="w-8 px-2 py-2" /><th className="px-2 py-2">시각</th><th className="px-2 py-2">상태</th><th className="px-2 py-2">사건</th><th className="px-2 py-2">일으킨 사람</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {q.data.items.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer hover:bg-muted/30" onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <td className="px-2 py-2">{open === r.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                      <td className="whitespace-nowrap px-2 py-2">{formatDateTime(r.createdAt)}</td>
                      <td className="px-2 py-2"><Badge variant={RUN_STATUS_VARIANT[r.status]}>{runStatusLabel(r.status)}</Badge>{r.attempts > 0 && <span className="ml-1 text-xs text-muted-foreground">시도 {r.attempts}</span>}</td>
                      <td className="max-w-xs truncate px-2 py-2">{r.inputSummary || '-'}</td>
                      <td className="whitespace-nowrap px-2 py-2">{r.viaAutomation ? `자동화 (연쇄 ${r.depth})` : r.actor?.name ?? '시스템'}</td>
                    </tr>
                    {open === r.id && (
                      <tr>
                        <td />
                        <td colSpan={4} className="space-y-2 px-2 pb-3 text-xs">
                          {r.error && <p className="text-red-700 dark:text-red-300">오류: {r.error}</p>}
                          {r.nextAttemptAt && r.status === 'PENDING' && <p className="text-muted-foreground">다음 시도: {formatDateTime(r.nextAttemptAt)}</p>}
                          <ul className="space-y-1">
                            {r.actionResults.map((a) => (
                              <li key={a.index} className="flex flex-wrap items-center gap-1.5">
                                <Badge variant={RESULT_VARIANT[a.status]}>{RESULT_LABEL[a.status]}</Badge>
                                <span>{a.index + 1}. {actionDef(a.type)?.label ?? a.type}</span>
                                {a.message && <span className="text-muted-foreground">— {a.message}</span>}
                              </li>
                            ))}
                          </ul>
                          {r.input && (
                            <details><summary className="cursor-pointer text-muted-foreground">사건 내용</summary><pre className="mt-1 overflow-x-auto rounded bg-muted p-2">{JSON.stringify(r.input, null, 2)}</pre></details>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={q.data.totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
