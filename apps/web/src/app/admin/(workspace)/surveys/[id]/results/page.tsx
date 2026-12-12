'use client';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiGet } from '@/lib/api';
import { ResultsSummary, ResultsView } from '@/features/surveys/results-view';
import { StatusBadge } from '@/features/surveys/status-badge';
import { formatRate } from '@/features/surveys/survey-utils';
import { ANONYMITY_LABELS, type SurveyDetail, type SurveyResults } from '@/features/surveys/types';

export default function SurveyResultsPage() {
  const { id } = useParams<{ id: string }>();
  const detail = useQuery({ queryKey: ['surveys', 'detail', id], queryFn: () => apiGet<SurveyDetail>(`/surveys/${id}`) });
  const results = useQuery({ queryKey: ['surveys', 'results', id], queryFn: () => apiGet<SurveyResults>(`/surveys/${id}/results`) });
  if (detail.isLoading || results.isLoading) return <LoadingRows rows={8} />;
  if (detail.error || !detail.data) return <ErrorState error={detail.error} />;
  if (results.error || !results.data) return <ErrorState error={results.error} />;
  const s = detail.data;
  const r = results.data;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <Link href={`/admin/surveys/${s.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />설문으로</Link>
        <div className="mt-2 flex flex-wrap items-center gap-1.5"><StatusBadge status={s.effectiveStatus} /><Badge variant="muted">{ANONYMITY_LABELS[s.anonymity]}</Badge></div>
        <h1 className="mt-2 text-xl font-semibold sm:text-2xl">{s.title} · 결과</h1>
      </div>
      <ResultsSummary r={r} />
      {s.canManage && !r.locked && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild><a href={`/api/v1/surveys/${s.id}/export?format=xlsx`}><Download />엑셀(XLSX)</a></Button>
          <Button size="sm" variant="outline" asChild><a href={`/api/v1/surveys/${s.id}/export?format=csv`}><Download />CSV</a></Button>
          <p className="self-center text-xs text-muted-foreground">{s.anonymity === 'ANONYMOUS' ? '익명 설문은 답변만, 순서를 섞어 내보냅니다(응답자·시각 없음).' : '응답자별 한 줄로 내보냅니다.'}</p>
        </div>
      )}
      {r.departments && r.departments.length > 0 && !r.locked && (
        <Card>
          <CardHeader><CardTitle className="text-[15px]">부서별 응답률</CardTitle>{s.anonymity === 'ANONYMOUS' && <p className="text-xs text-muted-foreground">익명 설문은 응답 3명 이상인 부서만 숫자를 보여줍니다.</p>}</CardHeader>
          <CardContent>
            <Table>
              <THead><TR><TH>부서</TH><TH className="text-right">대상</TH><TH className="text-right">응답</TH><TH className="text-right">응답률</TH></TR></THead>
              <TBody>
                {r.departments.map((d) => (
                  <TR key={d.departmentId ?? d.name}>
                    <TD>{d.name}</TD><TD className="text-right tabular-nums">{d.audience}</TD>
                    <TD className="text-right tabular-nums">{d.hidden ? '3명 미만' : d.responded}</TD><TD className="text-right tabular-nums">{d.hidden ? '-' : formatRate(d.rate)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <ResultsView questions={s.questions} results={r} />
    </div>
  );
}
