'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { apiGet, apiPatch } from '@/lib/api';
import { shares } from './review-utils';
import type { CalibrationData, DistributionRow } from './types';
import { RatingPill, StageBadge } from './ui';

function DistributionTable({ title, rows, overall, labels }: { title: string; rows: DistributionRow[]; overall: DistributionRow; labels: string[] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3">부서</th>
              {labels.map((l, i) => <th key={i} className="px-2 py-1 text-center">{i + 1}<span className="block font-normal">{l}</span></th>)}
              <th className="px-2 py-1 text-right">인원</th><th className="px-2 py-1 text-right">평균</th>
            </tr>
          </thead>
          <tbody>
            {[...rows, overall].map((r) => {
              const pct = shares(r.counts);
              return (
                <tr key={r.department} className={r === overall ? 'border-t-2 border-border font-medium' : 'border-t border-border'}>
                  <td className="py-1.5 pr-3">{r.department}</td>
                  {r.counts.map((n, i) => (
                    <td key={i} className="px-2 py-1.5 text-center tabular-nums">
                      <span title={`${pct[i]}%`}>{n || '·'}</span>
                      <div className="mx-auto mt-0.5 h-1 max-w-12 rounded bg-muted"><div className="h-1 rounded bg-foreground/70" style={{ width: `${pct[i]}%` }} /></div>
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.total}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.average?.toFixed(2) ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** 보정 화면: 부서별 등급 분포 + 최종 등급 조정(사유 필수, 감사 로그) */
export function CalibrationView({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['reviews', 'calibration', id], queryFn: () => apiGet<CalibrationData>(`/reviews/cycles/${id}/calibration`) });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  const d = q.data;
  return (
    <div className="space-y-5">
      <PageHeader title={`보정 — ${d.cycle.name}`} description="매니저 종합 등급을 바탕으로 부서 간 기준을 맞춥니다. 조정한 등급과 사유는 감사 로그에 남고, 사유는 피평가자에게 보이지 않습니다." actions={<StageBadge status={d.cycle.status} />} />
      {!d.editable && <p className="text-sm text-muted-foreground">보정 단계에서만 등급을 조정할 수 있습니다 (현재는 조회만 가능).</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <DistributionTable title="최종 등급 분포 (보정 반영)" rows={d.distribution.departments} overall={d.distribution.overall} labels={d.ratingLabels} />
        <DistributionTable title="매니저 등급 분포 (원래 값)" rows={d.managerDistribution.departments} overall={d.managerDistribution.overall} labels={d.ratingLabels} />
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr><th className="px-3 py-2">대상자</th><th className="px-3 py-2">부서</th><th className="px-3 py-2">매니저</th><th className="px-3 py-2">매니저 등급</th><th className="px-3 py-2">최종 등급</th><th className="px-3 py-2">보정</th></tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="px-3 py-2 font-medium">{r.reviewee.name}</td>
                <td className="px-3 py-2 text-muted-foreground">{r.department ?? '—'}</td>
                <td className="px-3 py-2">{r.reviewer ?? '—'}</td>
                <td className="px-3 py-2"><RatingPill value={r.managerRating} labels={d.ratingLabels} /></td>
                <td className="px-3 py-2"><RatingPill value={r.effectiveRating} labels={d.ratingLabels} />{r.calibratedBy && <p className="mt-1 text-xs text-muted-foreground">{r.calibratedBy}: {r.calibrationReason}</p>}</td>
                <td className="px-3 py-2">{d.editable && !r.self ? <CalibrateForm row={r} labels={d.ratingLabels} cycleId={id} /> : r.self ? <span className="text-xs text-muted-foreground">본인 등급은 보정할 수 없습니다</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CalibrateForm({ row, labels, cycleId }: { row: CalibrationData['rows'][number]; labels: string[]; cycleId: string }) {
  const qc = useQueryClient();
  const [rating, setRating] = useState(String(row.effectiveRating ?? ''));
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => apiPatch(`/reviews/participants/${row.id}/calibrate`, { finalRating: Number(rating), reason }),
    onSuccess: () => { toast.success('최종 등급을 조정했습니다.'); setReason(''); qc.invalidateQueries({ queryKey: ['reviews', 'calibration', cycleId] }); },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <NativeSelect aria-label={`${row.reviewee.name} 최종 등급`} className="w-auto" value={rating} onChange={(e) => setRating(e.target.value)}>
        <option value="" disabled>등급</option>
        {labels.map((l, i) => <option key={i} value={i + 1}>{i + 1} · {l}</option>)}
      </NativeSelect>
      <Input aria-label={`${row.reviewee.name} 보정 사유`} className="w-56" placeholder="사유 (필수)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
      <Button size="sm" type="submit" disabled={!rating || reason.trim().length < 2} loading={m.isPending}>적용</Button>
    </form>
  );
}
