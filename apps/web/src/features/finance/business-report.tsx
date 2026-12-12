'use client';
import { useQuery } from '@tanstack/react-query';
import { COMPARE_MODE_LABELS, REPORT_PRESET_LABELS, REPORT_PRESETS, type CompareMode, type ReportPreset } from '@oogam/shared';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiGet, qs } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useBusinessUnits } from './api';
import { krw, Money } from './common';
import { compareLabel, filterRange, formatChange, reportParams, type ReportFilter } from './report-period';

interface Pnl { revenue: string; expense: string; net: string }
interface ClientRow {
  id: string; name: string; kind: string | null; revenue: string; expense: string; net: string;
  transactionCount: number; contractCount: number; activeContractCount: number; activeContractAmount?: string | null;
}
export interface BusinessReport {
  period: { preset: ReportPreset; from: string; to: string; label: string };
  compare: { mode: CompareMode; from: string; to: string; label: string } | null;
  businessUnit: { id: string; name: string; code: string } | null;
  basis: string;
  permissions: { payroll: boolean; contractAmount: boolean };
  summary: Pnl & { transactionCount: number; previous: Pnl | null; change: { revenue: number | null; expense: number | null; net: number | null } | null };
  monthly: (Pnl & { month: string; previous: (Pnl & { month: string }) | null })[];
  byBusinessUnit: (Pnl & { id: string | null; name: string; code: string | null })[];
  budget: {
    lines: {
      budgetId: string; budgetName: string; fiscalYear: number; period: string; quarter: number | null; businessUnit: string | null; department: string | null;
      category: string; approved: string; periodBudget: string; actual: string; variance: string; varianceRate: number | null; overBudget: boolean;
    }[];
    totals: { approved: string; periodBudget: string; actual: string; variance: string; varianceRate: number | null; overBudgetCount: number };
  };
  clients: { top: ClientRow[]; rows: ClientRow[]; unassigned: { revenue: string; expense: string }; truncated: boolean };
  payroll?: {
    months: { month: string; published: boolean; payDate: string | null; headcount: number; gross: string; deduction: string; net: string }[];
    totals: { gross: string; deduction: string; net: string; publishedMonths: number };
    previous: { gross: string; deduction: string; net: string; publishedMonths: number } | null;
    change: { gross: number | null } | null;
  };
}

const FG = 'var(--fg)';
const MUTED = 'var(--muted-fg)';

function shortKRW(v: number) {
  const a = Math.abs(v);
  if (a >= 1e8) return `${(v / 1e8).toFixed(1).replace(/\.0$/, '')}억`;
  if (a >= 1e4) return `${Math.round(v / 1e4).toLocaleString('ko-KR')}만`;
  return v.toLocaleString('ko-KR');
}

function ChangeBadge({ value, inverse }: { value: number | null | undefined; inverse?: boolean }) {
  if (value == null) return <span className="text-muted-foreground">-</span>;
  const good = inverse ? value < 0 : value > 0;
  return <span className={cn('tabular-nums font-medium', value === 0 ? 'text-muted-foreground' : good ? 'text-green-700 dark:text-green-400' : 'text-danger')}>{formatChange(value)}</span>;
}

function Kpi({ label, value, previous, change, inverse, signed, plain }: { label: string; value: string; previous?: string | null; change?: number | null; inverse?: boolean; signed?: boolean; plain?: boolean }) {
  return (
    <Card>
      <CardContent className="p-5">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1.5 text-2xl font-semibold tracking-tight">{plain ? <span className="tabular-nums">{value}</span> : <Money value={value} signed={signed} />}</p>
        {previous != null && (
          <p className="mt-1 text-xs text-muted-foreground">비교 {krw(previous)} · <ChangeBadge value={change} inverse={inverse} /></p>
        )}
      </CardContent>
    </Card>
  );
}

function PnlTooltip({ active, payload, label }: { active?: boolean; payload?: { name: string; color: string; payload: Record<string, string> }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const raw: Record<string, string> = { 수입: 'revenueRaw', 지출: 'expenseRaw', 손익: 'netRaw' };
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 tabular-nums">
          <span className="inline-block size-2 rounded-sm" style={{ background: p.color }} aria-hidden />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="ml-auto font-medium">{krw(p.payload[raw[p.name]])}</span>
        </p>
      ))}
    </div>
  );
}

const PRESETS: ReportPreset[] = [...REPORT_PRESETS];

export function BusinessReportView({ initial }: { initial: ReportFilter }) {
  const [filter, setFilter] = useState<ReportFilter>(initial);
  const [showAllClients, setShowAllClients] = useState(false);
  const units = useBusinessUnits(true);
  const params = reportParams(filter);
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['finance', 'business-report', params],
    queryFn: () => apiGet<BusinessReport>('/finance/reports/business', { ...params!, top: 10 }),
    enabled: !!params,
    retry: false,
  });
  const set = (patch: Partial<ReportFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const range = filterRange(filter);
  const cmp = compareLabel(filter);

  const monthly = (data?.monthly ?? []).map((m) => ({
    label: m.month.slice(2).replace('-', '.'),
    수입: Number(m.revenue),
    지출: Number(m.expense),
    손익: Number(m.net),
    revenueRaw: m.revenue,
    expenseRaw: m.expense,
    netRaw: m.net,
  }));
  const hasMonthly = monthly.some((m) => m.수입 !== 0 || m.지출 !== 0);
  const clientRows = data ? (showAllClients ? data.clients.rows : data.clients.top) : [];

  return (
    <div className="space-y-6">
      {/* 조건 */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="기간">
            {PRESETS.map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={filter.preset === p ? 'default' : 'outline'}
                aria-pressed={filter.preset === p}
                onClick={() => set(p === 'custom' && range ? { preset: p, from: filter.from || range.from, to: filter.to || range.to } : { preset: p })}
              >
                {REPORT_PRESET_LABELS[p]}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {filter.preset === 'custom' ? (
              <>
                <Input type="date" aria-label="시작일" value={filter.from} onChange={(e) => set({ from: e.target.value })} className="w-40" />
                <span className="text-muted-foreground">~</span>
                <Input type="date" aria-label="종료일" value={filter.to} onChange={(e) => set({ to: e.target.value })} className="w-40" />
              </>
            ) : (
              <span className="tabular-nums text-muted-foreground" data-testid="report-range">{range ? `${range.from} ~ ${range.to}` : ''}</span>
            )}
            <NativeSelect aria-label="비교 기간" value={filter.compare} onChange={(e) => set({ compare: e.target.value as CompareMode })} className="w-40">
              {(Object.keys(COMPARE_MODE_LABELS) as CompareMode[]).map((c) => <option key={c} value={c}>{COMPARE_MODE_LABELS[c]}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="사업부" value={filter.businessUnitId} onChange={(e) => set({ businessUnitId: e.target.value })} className="w-44">
              <option value="">전체 사업부</option>
              {(units.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </NativeSelect>
            {cmp && <span className="text-xs text-muted-foreground">비교: {cmp}</span>}
            <div className="ml-auto">
              {params ? (
                <Button variant="outline" asChild>
                  <a href={`/api/v1/finance/reports/business/export${qs({ ...params, top: 10 })}`} download data-testid="report-export">
                    <FileSpreadsheet /> 엑셀 다운로드
                  </a>
                </Button>
              ) : (
                <Button variant="outline" disabled><FileSpreadsheet /> 엑셀 다운로드</Button>
              )}
            </div>
          </div>
          {!params && <p className="text-xs text-danger">시작일과 종료일을 올바르게 입력하세요.</p>}
        </CardContent>
      </Card>

      {error ? <ErrorState error={error} /> : isLoading || !data ? (params ? <LoadingRows rows={6} /> : null) : (
        <div className={cn('space-y-6', isFetching && 'opacity-70')}>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground" data-testid="report-period-label">{data.period.label}</span>
            {data.businessUnit ? ` · ${data.businessUnit.name}` : ' · 전체 사업부'} · {data.basis} · 승인 거래 {data.summary.transactionCount}건
          </p>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="수입" value={data.summary.revenue} previous={data.summary.previous?.revenue} change={data.summary.change?.revenue} />
            <Kpi label="지출" value={data.summary.expense} previous={data.summary.previous?.expense} change={data.summary.change?.expense} inverse />
            <Kpi label="손익" value={data.summary.net} previous={data.summary.previous?.net} change={data.summary.change?.net} signed />
            {data.payroll ? (
              <Kpi label="인건비 (지급 총액)" value={data.payroll.totals.gross} previous={data.payroll.previous?.gross} change={data.payroll.change?.gross} inverse />
            ) : (
              <Kpi label="예산 초과 항목" value={`${data.budget.totals.overBudgetCount}건`} plain />
            )}
          </div>

          {/* 월별 손익 */}
          <Card>
            <CardHeader>
              <CardTitle>월별 손익</CardTitle>
              <CardDescription>{data.period.label} · 수입·지출 막대, 손익 선{data.compare ? ` · 비교 ${data.compare.label}` : ''}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {hasMonthly ? (
                <div className="h-72" role="img" aria-label="월별 수입·지출·손익 차트">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={monthly} barGap={2} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--border)" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} stroke={MUTED} />
                      <YAxis tickLine={false} axisLine={false} fontSize={11} stroke={MUTED} tickFormatter={shortKRW} width={56} />
                      <Tooltip content={<PnlTooltip />} cursor={{ fill: 'var(--muted)' }} />
                      <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="수입" fill={FG} radius={[4, 4, 0, 0]} maxBarSize={16} />
                      <Bar dataKey="지출" fill={MUTED} radius={[4, 4, 0, 0]} maxBarSize={16} />
                      <Line dataKey="손익" stroke="#2563eb" strokeWidth={2} dot={{ r: 2 }} type="monotone" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="기간 내 승인된 거래가 없습니다" />}
              <div className="overflow-x-auto">
                <Table>
                  <THead>
                    <TR>
                      <TH>월</TH><TH className="text-right">수입</TH><TH className="text-right">지출</TH><TH className="text-right">손익</TH>
                      {data.compare && <><TH className="text-right">비교 수입</TH><TH className="text-right">비교 손익</TH><TH className="text-right">수입 증감</TH></>}
                    </TR>
                  </THead>
                  <TBody>
                    {data.monthly.map((m) => {
                      const ch = m.previous && Number(m.previous.revenue) !== 0 ? Math.round(((Number(m.revenue) - Number(m.previous.revenue)) / Math.abs(Number(m.previous.revenue))) * 1000) / 10 : null;
                      return (
                        <TR key={m.month}>
                          <TD className="tabular-nums">{m.month}</TD>
                          <TD className="text-right"><Money value={m.revenue} /></TD>
                          <TD className="text-right"><Money value={m.expense} /></TD>
                          <TD className="text-right font-medium"><Money value={m.net} signed /></TD>
                          {data.compare && (
                            <>
                              <TD className="text-right text-muted-foreground">{m.previous ? <Money value={m.previous.revenue} /> : '-'}</TD>
                              <TD className="text-right text-muted-foreground">{m.previous ? <Money value={m.previous.net} signed /> : '-'}</TD>
                              <TD className="text-right"><ChangeBadge value={ch} /></TD>
                            </>
                          )}
                        </TR>
                      );
                    })}
                    <TR className="font-semibold">
                      <TD>합계</TD>
                      <TD className="text-right"><Money value={data.summary.revenue} /></TD>
                      <TD className="text-right"><Money value={data.summary.expense} /></TD>
                      <TD className="text-right"><Money value={data.summary.net} signed /></TD>
                      {data.compare && (
                        <>
                          <TD className="text-right">{data.summary.previous ? <Money value={data.summary.previous.revenue} /> : '-'}</TD>
                          <TD className="text-right">{data.summary.previous ? <Money value={data.summary.previous.net} signed /> : '-'}</TD>
                          <TD className="text-right"><ChangeBadge value={data.summary.change?.revenue} /></TD>
                        </>
                      )}
                    </TR>
                  </TBody>
                </Table>
              </div>
              {!data.businessUnit && data.byBusinessUnit.length > 0 && (
                <div>
                  <p className="mb-2 text-sm font-medium">사업부별</p>
                  <Table>
                    <THead><TR><TH>사업부</TH><TH className="text-right">수입</TH><TH className="text-right">지출</TH><TH className="text-right">손익</TH></TR></THead>
                    <TBody>
                      {data.byBusinessUnit.map((u) => (
                        <TR key={u.id ?? 'none'}>
                          <TD>{u.name}</TD>
                          <TD className="text-right"><Money value={u.revenue} /></TD>
                          <TD className="text-right"><Money value={u.expense} /></TD>
                          <TD className="text-right font-medium"><Money value={u.net} signed /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 예산 대비 실적 */}
          <Card>
            <CardHeader>
              <CardTitle>예산 대비 실적</CardTitle>
              <CardDescription>승인·마감 예산 · 기간 예산 = 승인액을 조회 기간 일수만큼 안분 · 실적 = 기간 내 승인된 지출의 예산 배분액</CardDescription>
            </CardHeader>
            <CardContent>
              {data.budget.lines.length === 0 ? <EmptyState title="기간에 해당하는 승인 예산이 없습니다" /> : (
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR>
                        <TH>예산</TH><TH>항목</TH><TH className="text-right">승인액(전체)</TH><TH className="text-right">기간 예산</TH>
                        <TH className="text-right">실적</TH><TH className="text-right">차이</TH><TH className="text-right">차이율</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {data.budget.lines.map((l, i) => (
                        <TR key={`${l.budgetId}-${l.category}-${i}`} className={cn(l.overBudget && 'bg-red-50 dark:bg-red-950/30')} data-over={l.overBudget ? 'true' : undefined}>
                          <TD>
                            <span className="font-medium">{l.budgetName}</span>
                            <span className="ml-1.5 text-xs text-muted-foreground">{l.period === 'QUARTERLY' && l.quarter ? `${l.fiscalYear} ${l.quarter}분기` : `${l.fiscalYear}`}{l.businessUnit ? ` · ${l.businessUnit}` : ''}</span>
                          </TD>
                          <TD>{l.category}</TD>
                          <TD className="text-right text-muted-foreground"><Money value={l.approved} /></TD>
                          <TD className="text-right"><Money value={l.periodBudget} /></TD>
                          <TD className="text-right font-medium"><Money value={l.actual} /></TD>
                          <TD className={cn('text-right', l.overBudget && 'font-medium text-danger')}><Money value={l.variance} /></TD>
                          <TD className="text-right">
                            {l.overBudget && <Badge variant="danger" className="mr-1.5"><AlertTriangle className="size-3" />초과</Badge>}
                            <span className={cn('tabular-nums', l.overBudget && 'text-danger')}>{formatChange(l.varianceRate)}</span>
                          </TD>
                        </TR>
                      ))}
                      <TR className="font-semibold">
                        <TD colSpan={2}>합계{data.budget.totals.overBudgetCount ? ` · 초과 ${data.budget.totals.overBudgetCount}건` : ''}</TD>
                        <TD className="text-right"><Money value={data.budget.totals.approved} /></TD>
                        <TD className="text-right"><Money value={data.budget.totals.periodBudget} /></TD>
                        <TD className="text-right"><Money value={data.budget.totals.actual} /></TD>
                        <TD className="text-right"><Money value={data.budget.totals.variance} /></TD>
                        <TD className="text-right tabular-nums">{formatChange(data.budget.totals.varianceRate)}</TD>
                      </TR>
                    </TBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 거래처별 실적 */}
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>거래처별 실적</CardTitle>
                <CardDescription>
                  {showAllClients ? `전체 ${data.clients.rows.length}곳` : `수입 상위 ${data.clients.top.length}곳`} · 계약 건수와 진행 중 계약
                  {!data.permissions.contractAmount && ' (계약 금액은 열람 권한자에게만 표시)'}
                </CardDescription>
              </div>
              {data.clients.rows.length > data.clients.top.length && (
                <Button size="sm" variant="outline" onClick={() => setShowAllClients((v) => !v)}>{showAllClients ? '상위만 보기' : '전체 보기'}</Button>
              )}
            </CardHeader>
            <CardContent>
              {clientRows.length === 0 ? <EmptyState title="거래처가 연결된 거래나 진행 중 계약이 없습니다" /> : (
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR>
                        <TH>거래처</TH><TH className="text-right">수입</TH><TH className="text-right">지출</TH><TH className="text-right">손익</TH>
                        <TH className="text-right">거래</TH><TH className="text-right">계약</TH><TH className="text-right">진행 중</TH>
                        {data.permissions.contractAmount && <TH className="text-right">진행 중 계약 금액</TH>}
                      </TR>
                    </THead>
                    <TBody>
                      {clientRows.map((c) => (
                        <TR key={c.id}>
                          <TD className="font-medium">{c.name}</TD>
                          <TD className="text-right"><Money value={c.revenue} /></TD>
                          <TD className="text-right"><Money value={c.expense} /></TD>
                          <TD className="text-right"><Money value={c.net} signed /></TD>
                          <TD className="text-right tabular-nums">{c.transactionCount}</TD>
                          <TD className="text-right tabular-nums">{c.contractCount}</TD>
                          <TD className="text-right tabular-nums">{c.activeContractCount}</TD>
                          {data.permissions.contractAmount && <TD className="text-right"><Money value={c.activeContractAmount ?? '0'} /></TD>}
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                  <p className="mt-2 text-xs text-muted-foreground">
                    거래처 미지정 거래: 수입 {krw(data.clients.unassigned.revenue)} · 지출 {krw(data.clients.unassigned.expense)}
                    {data.clients.truncated && ' · 거래처가 많아 상위 1,000곳만 표시합니다 (엑셀도 동일)'}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 인건비 (payroll.manage 전용 — 권한이 없으면 응답에 없음) */}
          {data.payroll && (
            <Card data-testid="report-payroll">
              <CardHeader>
                <CardTitle>인건비 요약</CardTitle>
                <CardDescription>발행된 급여명세서 기준 (귀속 월) · 사업부 구분 없음</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <THead>
                    <TR><TH>귀속 월</TH><TH>지급일</TH><TH className="text-right">인원</TH><TH className="text-right">지급 총액</TH><TH className="text-right">공제 총액</TH><TH className="text-right">실지급액</TH></TR>
                  </THead>
                  <TBody>
                    {data.payroll.months.map((p) => (
                      <TR key={p.month} className={cn(!p.published && 'text-muted-foreground')}>
                        <TD className="tabular-nums">{p.month}{!p.published && <span className="ml-1.5 text-xs">(미발행)</span>}</TD>
                        <TD className="tabular-nums">{p.payDate ?? '-'}</TD>
                        <TD className="text-right tabular-nums">{p.headcount}</TD>
                        <TD className="text-right"><Money value={p.gross} /></TD>
                        <TD className="text-right"><Money value={p.deduction} /></TD>
                        <TD className="text-right"><Money value={p.net} /></TD>
                      </TR>
                    ))}
                    <TR className="font-semibold">
                      <TD colSpan={3}>합계 ({data.payroll.totals.publishedMonths}개월 발행)</TD>
                      <TD className="text-right"><Money value={data.payroll.totals.gross} /></TD>
                      <TD className="text-right"><Money value={data.payroll.totals.deduction} /></TD>
                      <TD className="text-right"><Money value={data.payroll.totals.net} /></TD>
                    </TR>
                  </TBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
