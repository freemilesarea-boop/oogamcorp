'use client';
import { BarChart3 } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { SEVERITY_LABELS, useReportStats, type ReportSeverity } from './api';

/** 상태(중요도) 색 — 범례·툴팁에 이름이 함께 나오므로 색만으로 구분하지 않는다 */
const SEVERITY_COLOR: Record<ReportSeverity, string> = { ERROR: '#dc3c3d', WARNING: '#fbb315', INFO: '#9ca3af', SUCCESS: '#0aac23' };
/** 아래에서 위로 쌓는 순서 */
const STACK: ReportSeverity[] = ['ERROR', 'WARNING', 'INFO', 'SUCCESS'];

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function DayTooltip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((a, p) => a + (p.value || 0), 0);
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{label} · {total}건</p>
      {[...payload].reverse().map((p) => (
        <p key={p.name} className="flex items-center gap-2 tabular-nums">
          <span className="inline-block size-2 rounded-sm" style={{ background: p.color }} aria-hidden />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="ml-auto font-medium">{p.value}</span>
        </p>
      ))}
    </div>
  );
}

function hours(h: number | null): string {
  if (h === null) return '—';
  if (h < 1) return `${Math.round(h * 60)}분`;
  if (h < 48) return `${h.toFixed(1).replace(/\.0$/, '')}시간`;
  return `${(h / 24).toFixed(1).replace(/\.0$/, '')}일`;
}

/** 받은 리포트 통계: 일별 중요도 막대, 종류별 합계, 열린 건수, 평균 해결 시간 */
export function ReportStatsView() {
  const [days, setDays] = useState(30);
  const stats = useReportStats(days);

  if (stats.isLoading) return <LoadingRows rows={4} />;
  if (stats.isError || !stats.data) return <ErrorState error={stats.error ?? new Error('통계를 불러오지 못했습니다.')} />;
  const s = stats.data;
  const daily = s.daily.map((d) => ({ label: d.date.slice(5).replace('-', '/'), ...Object.fromEntries(STACK.map((k) => [SEVERITY_LABELS[k], d[k]])) }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <NativeSelect value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="통계 기간" className="w-36">
          <option value={7}>최근 7일</option>
          <option value={30}>최근 30일</option>
          <option value={90}>최근 90일</option>
        </NativeSelect>
        <span className="text-xs text-muted-foreground">{s.from} ~ {s.to}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="받은 리포트" value={`${s.total.toLocaleString('ko-KR')}건`} sub={`오류 ${s.bySeverity.ERROR} · 주의 ${s.bySeverity.WARNING}`} />
        <Kpi label="열린 리포트 (전체 기간)" value={`${s.open.toLocaleString('ko-KR')}건`} />
        <Kpi label="해결" value={`${s.resolvedCount.toLocaleString('ko-KR')}건`} />
        <Kpi label="평균 해결 시간" value={hours(s.mttrHours)} sub="받은 시각부터 해결까지" />
      </div>
      {s.total === 0 ? (
        <EmptyState icon={BarChart3} title="이 기간에 받은 리포트가 없습니다" />
      ) : (
        <>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">일별 리포트 (중요도별)</CardTitle></CardHeader>
            <CardContent>
              <div className="h-64" role="img" aria-label={`최근 ${days}일 일별 리포트 건수 막대 그래프`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={daily} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--border)' }} tick={{ fontSize: 11, fill: 'var(--muted-fg)' }} interval="preserveStartEnd" minTickGap={16} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-fg)' }} />
                    <Tooltip content={<DayTooltip />} cursor={{ fill: 'var(--muted)' }} />
                    <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                    {STACK.map((k, i) => (
                      <Bar
                        key={k}
                        dataKey={SEVERITY_LABELS[k]}
                        stackId="sev"
                        fill={SEVERITY_COLOR[k]}
                        stroke="var(--card, #fff)"
                        strokeWidth={1}
                        maxBarSize={18}
                        radius={i === STACK.length - 1 ? [4, 4, 0, 0] : 0}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-muted-foreground">표로 보기</summary>
                <Table className="mt-2">
                  <THead><TR><TH>날짜</TH>{STACK.map((k) => <TH key={k} className="text-right">{SEVERITY_LABELS[k]}</TH>)}<TH className="text-right">합계</TH></TR></THead>
                  <TBody>
                    {s.daily.filter((d) => d.total > 0).map((d) => (
                      <TR key={d.date}><TD>{d.date}</TD>{STACK.map((k) => <TD key={k} className="text-right tabular-nums">{d[k]}</TD>)}<TD className="text-right font-medium tabular-nums">{d.total}</TD></TR>
                    ))}
                  </TBody>
                </Table>
              </details>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">종류별</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <THead><TR><TH>종류</TH><TH className="text-right">건수</TH><TH className="text-right">열림</TH><TH className="w-1/3"><span className="sr-only">비율</span></TH></TR></THead>
                <TBody>
                  {s.byKind.map((k) => (
                    <TR key={k.kind ?? '(없음)'}>
                      <TD>{k.kind ?? '(종류 없음)'}</TD>
                      <TD className="text-right tabular-nums">{k.count}</TD>
                      <TD className="text-right tabular-nums">{k.open}</TD>
                      <TD>
                        <div className="h-2 rounded-full bg-muted" aria-hidden>
                          <div className="h-2 rounded-full bg-foreground/70" style={{ width: `${Math.max(2, Math.round((k.count / s.total) * 100))}%` }} />
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
