'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { kstTodayYmd } from '@oogam/shared';
import { AlertTriangle, CheckCircle2, CircleSlash, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiGet, apiPost, type Paginated } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { krw, Money } from './common';

interface Agg { gross: string; refunds: string; net: string; count: number }
interface SourceRow extends Agg {
  key: string; label: string; configured: boolean; mode?: 'pull' | 'push';
  lastRunAt: string | null; lastSuccessAt: string | null; lastError: string | null;
}
export interface RevenueSummary {
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  granularity: 'day' | 'month';
  totals: Agg;
  previous: Agg;
  sources: SourceRow[];
  categories: (Agg & { source: string; sourceLabel: string; category: string })[];
  series: { period: string; values: Record<string, string>; total: string }[];
  products: (Agg & { source: string; sourceLabel: string; category: string; product: string | null })[];
}
interface RevenueEntry {
  id: string; source: string; sourceLabel: string; category: string; product: string | null;
  amount: string; refundAmount: string; status: 'PAID' | 'CANCELED' | 'REFUNDED'; paidAt: string; canceledAt: string | null; payappMulNo: string | null;
}

type Preset = 'this_month' | 'last_month' | 'last_30' | 'this_year' | 'custom';
const PRESET_LABELS: Record<Preset, string> = { this_month: '이번 달', last_month: '지난 달', last_30: '최근 30일', this_year: '올해', custom: '사용자 지정' };

function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 기간 버튼 → 한국 날짜 범위 */
export function presetRange(p: Exclude<Preset, 'custom'>, today = kstTodayYmd()): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  if (p === 'this_month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (p === 'last_month') {
    const firstThis = `${today.slice(0, 7)}-01`;
    const lastPrev = addDays(firstThis, -1);
    return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
  }
  if (p === 'last_30') return { from: addDays(today, -29), to: today };
  return { from: `${y}-01-01`, to: today };
}

/** 그래프 색: 서비스 순서대로 (진한 → 연한) */
const SERIES_COLORS = ['var(--fg)', 'color-mix(in oklab, var(--fg) 55%, transparent)', 'color-mix(in oklab, var(--fg) 25%, transparent)', 'var(--muted-fg)'];
const MUTED = 'var(--muted-fg)';

function shortKRW(v: number) {
  const a = Math.abs(v);
  if (a >= 1e8) return `${(v / 1e8).toFixed(1).replace(/\.0$/, '')}억`;
  if (a >= 1e4) return `${Math.round(v / 1e4).toLocaleString('ko-KR')}만`;
  return v.toLocaleString('ko-KR');
}

function changeRate(cur: string, prev: string): number | null {
  const c = Number(cur);
  const p = Number(prev);
  if (!p) return null;
  return Math.round(((c - p) / Math.abs(p)) * 1000) / 10;
}

function ago(iso: string | null) {
  if (!iso) return null;
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 1440)}일 전`;
}

const STATUS_LABEL = { PAID: '결제', CANCELED: '취소', REFUNDED: '환불' } as const;

function Kpi({ label, value, sub, testId }: { label: string; value: React.ReactNode; sub?: React.ReactNode; testId?: string }) {
  return (
    <Card>
      <CardContent className="p-5">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1.5 text-2xl font-semibold tracking-tight" data-testid={testId}>{value}</p>
        {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function SyncState({ s }: { s: SourceRow }) {
  if (!s.configured) return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CircleSlash className="size-3" aria-hidden />{s.mode === 'push' ? '받은 매출 없음' : '연결 전'}</span>;
  if (s.lastError) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-danger" title={s.lastError}>
        <AlertTriangle className="size-3" aria-hidden />읽기 실패{s.lastSuccessAt ? ` · 마지막 성공 ${ago(s.lastSuccessAt)}` : ''}
      </span>
    );
  }
  if (!s.lastSuccessAt) return <span className="text-xs text-muted-foreground">아직 읽지 않음</span>;
  return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="size-3" aria-hidden />{ago(s.lastSuccessAt)} {s.mode === 'push' ? '받음' : '읽음'}</span>;
}

export function RevenueView() {
  const can = useCan();
  const qc = useQueryClient();
  const [preset, setPreset] = useState<Preset>('this_month');
  const [range, setRange] = useState(() => presetRange('this_month'));
  const [source, setSource] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);

  const summary = useQuery({
    queryKey: ['finance', 'revenue', range],
    queryFn: () => apiGet<RevenueSummary>('/finance/revenue', range),
    retry: false,
  });
  const entries = useQuery({
    queryKey: ['finance', 'revenue-entries', range, source, category, page],
    queryFn: () => apiGet<Paginated<RevenueEntry>>('/finance/revenue/entries', { ...range, source: source || undefined, category: category || undefined, page, pageSize: 20 }),
    retry: false,
  });
  const sync = useMutation({
    mutationFn: () => apiPost<{ synced: { source: string; ok: boolean; rows?: number; error?: string }[] }>('/finance/revenue/sync'),
    onSuccess: (r) => {
      const failed = r.synced.filter((s) => !s.ok).length;
      if (!r.synced.length) toast.info('연결된 서비스가 없습니다.');
      else if (failed) toast.error(`${r.synced.length}개 중 ${failed}개 서비스를 읽지 못했습니다.`);
      else toast.success(`${r.synced.length}개 서비스에서 결제 ${r.synced.reduce((a, s) => a + (s.rows ?? 0), 0).toLocaleString('ko-KR')}건을 다시 읽었습니다.`);
      void qc.invalidateQueries({ queryKey: ['finance', 'revenue'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'revenue-entries'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const choose = (p: Preset) => {
    setPreset(p);
    setPage(1);
    if (p !== 'custom') setRange(presetRange(p));
  };

  const data = summary.data;
  const sourceKeys = data?.sources.map((s) => s.key) ?? [];
  const chart = data?.series.map((s) => {
    const row: Record<string, string | number> = { label: data.granularity === 'month' ? `${Number(s.period.slice(5, 7))}월` : `${Number(s.period.slice(5, 7))}/${Number(s.period.slice(8, 10))}` };
    for (const k of sourceKeys) row[k] = Number(s.values[k] ?? 0);
    return row;
  }) ?? [];
  const hasChart = !!data && data.series.some((s) => Number(s.total) !== 0);
  const rate = data ? changeRate(data.totals.net, data.previous.net) : null;
  const categoryOptions = [...new Set((data?.categories ?? []).filter((c) => !source || c.source === source).map((c) => c.category))];

  return (
    <div className="space-y-6">
      {/* 기간 */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="기간">
          {(Object.keys(PRESET_LABELS) as Preset[]).map((p) => (
            <Button key={p} size="sm" variant={preset === p ? 'default' : 'outline'} onClick={() => choose(p)} aria-pressed={preset === p}>{PRESET_LABELS[p]}</Button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-end gap-2">
            <label className="text-xs text-muted-foreground">시작일
              <Input type="date" aria-label="시작일" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className="mt-1 h-9 w-40" />
            </label>
            <label className="text-xs text-muted-foreground">종료일
              <Input type="date" aria-label="종료일" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className="mt-1 h-9 w-40" />
            </label>
          </div>
        )}
        <p className="ml-auto text-xs text-muted-foreground tabular-nums" data-testid="revenue-range">{range.from} ~ {range.to}</p>
        {can('finance.write') && (
          <Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>
            <RefreshCw className={cn('size-3.5', sync.isPending && 'animate-spin')} aria-hidden />지금 다시 읽기
          </Button>
        )}
      </div>

      {summary.isLoading && <LoadingRows rows={6} />}
      {summary.error && <ErrorState error={summary.error} />}

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              label="총 매출 (환불 뺀 금액)"
              testId="revenue-net"
              value={<Money value={data.totals.net} />}
              sub={<>직전 같은 기간 {krw(data.previous.net)}{rate != null && <> · <span className={cn('font-medium tabular-nums', rate > 0 ? 'text-green-700 dark:text-green-400' : rate < 0 ? 'text-danger' : '')}>{rate > 0 ? '+' : ''}{rate}%</span></>}</>}
            />
            <Kpi label="결제 금액" value={<Money value={data.totals.gross} />} />
            <Kpi label="환불·취소" value={<Money value={data.totals.refunds} />} />
            <Kpi label="결제 건수" value={<span className="tabular-nums">{data.totals.count.toLocaleString('ko-KR')}건</span>} />
          </div>

          {/* 서비스별 */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {data.sources.map((s) => {
              const share = Number(data.totals.net) ? Math.round((Number(s.net) / Number(data.totals.net)) * 1000) / 10 : 0;
              return (
                <Card key={s.key} data-testid={`revenue-source-${s.key}`}>
                  <CardContent className="space-y-1.5 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium">{s.label}</p>
                      <SyncState s={s} />
                    </div>
                    <p className="text-xl font-semibold tracking-tight"><Money value={s.net} /></p>
                    <p className="text-xs text-muted-foreground tabular-nums">결제 {s.count.toLocaleString('ko-KR')}건 · 비중 {share}%{Number(s.refunds) ? ` · 환불 ${krw(s.refunds)}` : ''}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{data.granularity === 'month' ? '월별' : '일별'} 매출</CardTitle>
              <CardDescription>서비스별 환불 뺀 금액 · 한국 시간 기준</CardDescription>
            </CardHeader>
            <CardContent>
              {hasChart ? (
                <div className="h-72" role="img" aria-label="서비스별 매출 누적 막대 차트">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--border)" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} stroke={MUTED} minTickGap={8} />
                      <YAxis tickLine={false} axisLine={false} fontSize={11} stroke={MUTED} tickFormatter={shortKRW} width={56} />
                      <Tooltip
                        cursor={{ fill: 'var(--muted)' }}
                        formatter={(v, name) => [`₩${Number(v ?? 0).toLocaleString("ko-KR")}`, data.sources.find((s) => s.key === String(name))?.label ?? String(name)]}
                        contentStyle={{ fontSize: 12, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                      />
                      <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => data.sources.find((s) => s.key === k)?.label ?? k} />
                      {sourceKeys.map((k, i) => (
                        <Bar key={k} dataKey={k} stackId="net" fill={SERIES_COLORS[i % SERIES_COLORS.length]} maxBarSize={28} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="이 기간에 매출이 없습니다" description="다른 기간을 골라 보세요." />}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>분류별</CardTitle>
                <CardDescription>강의·멤버십·구독 등 서비스 안의 매출 종류</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {data.categories.length ? (
                  <Table>
                    <THead><TR><TH>서비스</TH><TH>분류</TH><TH className="text-right">건수</TH><TH className="text-right">매출</TH></TR></THead>
                    <TBody>
                      {data.categories.map((c) => (
                        <TR key={`${c.source}-${c.category}`}>
                          <TD className="text-muted-foreground">{c.sourceLabel}</TD>
                          <TD>{c.category}</TD>
                          <TD className="text-right tabular-nums">{c.count.toLocaleString('ko-KR')}</TD>
                          <TD className="text-right"><Money value={c.net} /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                ) : <div className="p-6"><EmptyState title="매출이 없습니다" /></div>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>상품별 상위</CardTitle>
                <CardDescription>강의별·요금제별 매출 상위 30개</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {data.products.length ? (
                  <Table>
                    <THead><TR><TH>상품</TH><TH>분류</TH><TH className="text-right">건수</TH><TH className="text-right">매출</TH></TR></THead>
                    <TBody>
                      {data.products.map((p, i) => (
                        <TR key={`${p.source}-${p.category}-${p.product ?? i}`}>
                          <TD className="max-w-[16rem] truncate" title={p.product ?? ''}>{p.product ?? '(이름 없음)'}</TD>
                          <TD className="text-muted-foreground">{p.sourceLabel} · {p.category}</TD>
                          <TD className="text-right tabular-nums">{p.count.toLocaleString('ko-KR')}</TD>
                          <TD className="text-right"><Money value={p.net} /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                ) : <div className="p-6"><EmptyState title="매출이 없습니다" /></div>}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* 결제 내역 */}
      <Card data-testid="revenue-entries">
        <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3">
          <div>
            <CardTitle>결제 내역</CardTitle>
            <CardDescription>서비스에서 읽어 온 결제 한 건씩 (고객 개인정보는 가져오지 않습니다)</CardDescription>
          </div>
          <div className="flex gap-2">
            <NativeSelect aria-label="서비스" value={source} onChange={(e) => { setSource(e.target.value); setCategory(''); setPage(1); }} className="h-9 w-36">
              <option value="">전체 서비스</option>
              {data?.sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="분류" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="h-9 w-36">
              <option value="">전체 분류</option>
              {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {entries.isLoading && <div className="p-6"><LoadingRows rows={4} /></div>}
          {entries.error && <div className="p-6"><ErrorState error={entries.error} /></div>}
          {entries.data && (entries.data.items.length ? (
            <>
              <Table>
                <THead><TR><TH>결제 시각</TH><TH>서비스</TH><TH>분류</TH><TH>상품</TH><TH>상태</TH><TH className="text-right">금액</TH></TR></THead>
                <TBody>
                  {entries.data.items.map((e) => (
                    <TR key={e.id}>
                      <TD className="whitespace-nowrap tabular-nums text-muted-foreground">{new Date(e.paidAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })}</TD>
                      <TD>{e.sourceLabel}</TD>
                      <TD>{e.category}</TD>
                      <TD className="max-w-[16rem] truncate" title={e.product ?? ''}>{e.product ?? '-'}</TD>
                      <TD><Badge variant={e.status === 'PAID' ? 'success' : 'muted'}>{STATUS_LABEL[e.status] ?? e.status}</Badge></TD>
                      <TD className={cn('text-right', e.status !== 'PAID' && 'text-muted-foreground line-through')}><Money value={e.amount} /></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <div className="p-4"><Pagination page={entries.data.page} totalPages={entries.data.totalPages} onChange={setPage} /></div>
            </>
          ) : <div className="p-6"><EmptyState title="결제 내역이 없습니다" /></div>)}
        </CardContent>
      </Card>
    </div>
  );
}
